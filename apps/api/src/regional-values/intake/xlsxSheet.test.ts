import { describe, expect, it } from "vitest";

import { columnLetters, listXlsxSheets, readXlsxSheet } from "./xlsxSheet.js";
import { si, stylesOf, xlsxOf, zipOf } from "./xlsxTestFile.js";

const STRINGS = [
  si("北海道"),
  // A Japanese string with its reading (rPh): the reading is not part of the text.
  "<si><t>松山市</t><rPh sb=\"0\" eb=\"3\"><t>マツヤマシ</t></rPh><phoneticPr fontId=\"1\"/></si>",
  // Rich text: the runs are one text.
  "<si><r><rPr><b/></rPr><t>病院</t></r><r><t>数</t></r></si>",
  si("A &amp; B &lt;C&gt;_x000D_end"),
  si("－"),
];

const SHEET = [
  "<sheetData>",
  '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>1</v></c></row>',
  '<row r="3" spans="1:4"><c r="A3" t="s"><v>2</v></c><c r="B3"><v>65.599999999999994</v></c><c r="C3" s="1"/><c r="D3" t="s"><v>4</v></c></row>',
  '<row><c t="inlineStr"><is><t>inline</t></is></c><c t="str"><f>A1&amp;"x"</f><v>北海道x</v></c><c t="b"><v>1</v></c><c t="e"><v>#N/A</v></c></row>',
  '<row r="5"><c r="B5" t="s"><v>3</v></c></row>',
  "</sheetData>",
  '<mergeCells count="2"><mergeCell ref="A3:A4"/><mergeCell ref="B1:C1"/></mergeCells>',
].join("");

describe("readXlsxSheet: the number formats", () => {
  const body = '<sheetData><row r="1"><c r="A1" s="1"><v>16</v></c><c r="B1"><v>2</v></c><c r="C1" s="2"><v>3</v></c><c r="D1" s="9"><v>4</v></c><c r="E1" t="s" s="1"><v>0</v></c></row></sheetData>';

  it("gives each number cell the format code of its style, written or built in, and General without a style", () => {
    const styles = stylesOf([{ id: 164, code: '#,##0.0;\\-#,##0.0"人"' }], [0, 164, 37]);
    const result = readXlsxSheet(xlsxOf([{ name: "s", body }], [si("x")], styles), null);
    expect(result.ok && result.value.rows[0]).toEqual([
      { text: "16", kind: "number", format: '#,##0.0;\\-#,##0.0"人"' },
      { text: "2", kind: "number", format: "General" },
      { text: "3", kind: "number", format: "#,##0 ;(#,##0)" },
      // A style that the file does not have.
      { text: "4", kind: "number", format: "General" },
      // A string cell has no format: its text is what is shown.
      { text: "x", kind: "string" },
    ]);
  });

  it("names a format that the file does not define and that is not built in by its number", () => {
    const styles = stylesOf([], [0, 57]);
    const result = readXlsxSheet(xlsxOf([{ name: "s", body }], [si("x")], styles), null);
    expect(result.ok && result.value.rows[0]?.[0]).toEqual({ text: "16", kind: "number", format: "numFmtId:57" });
  });

  it("gives no format when the file has no styles", () => {
    const result = readXlsxSheet(xlsxOf([{ name: "s", body }], [si("x")]), null);
    expect(result.ok && result.value.rows[0]?.[0]).toEqual({ text: "16", kind: "number" });
  });
});

describe("readXlsxSheet", () => {
  it("reads the stored text of each cell, without the reading of a Japanese string, and the merges", () => {
    const result = readXlsxSheet(xlsxOf([{ name: "表1", body: SHEET }], STRINGS), null);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { rows, merges, name } = result.value;
    expect(name).toBe("表1");
    expect(rows[0]).toEqual([{ text: "北海道", kind: "string" }, null, { text: "松山市", kind: "string" }]);
    expect(rows[1]).toEqual([]);
    expect(rows[2]).toEqual([{ text: "病院数", kind: "string" }, { text: "65.599999999999994", kind: "number" }, null, { text: "－", kind: "string" }]);
    // A row and cells without `r` follow the ones before them.
    expect(rows[3]).toEqual([
      { text: "inline", kind: "string" },
      { text: "北海道x", kind: "string" },
      { text: "1", kind: "boolean" },
      { text: "#N/A", kind: "error" },
    ]);
    expect(rows[4]).toEqual([null, { text: "A & B <C>\rend", kind: "string" }]);
    expect(merges).toEqual([
      { firstRow: 3, firstColumn: 1, lastRow: 4, lastColumn: 1 },
      { firstRow: 1, firstColumn: 2, lastRow: 1, lastColumn: 3 },
    ]);
  });

  it("reads parts that are stored, not deflated", () => {
    const deflated = xlsxOf([{ name: "s", body: SHEET }], STRINGS);
    const parts = ["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/sharedStrings.xml", "xl/worksheets/sheet1.xml"];
    const readBack = readXlsxSheet(deflated, "s");
    expect(readBack.ok).toBe(true);
    const stored = zipOf(
      parts.map((name) => ({
        name,
        stored: true,
        text:
          name === "xl/worksheets/sheet1.xml"
            ? `<worksheet>${SHEET}</worksheet>`
            : name === "xl/sharedStrings.xml"
              ? `<sst>${STRINGS.join("")}</sst>`
              : name === "xl/workbook.xml"
                ? '<workbook><sheets><sheet name="s" sheetId="1" r:id="rId1"/></sheets></workbook>'
                : '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/></Relationships>',
      })),
    );
    const result = readXlsxSheet(stored, "s");
    expect(result.ok && readBack.ok && result.value.rows).toEqual(readBack.ok ? readBack.value.rows : null);
  });

  it("chooses a sheet by its name, lists the sheets, and refuses a name that is not there", () => {
    const file = xlsxOf(
      [
        { name: "first", body: '<sheetData><row r="1"><c r="A1"><v>1</v></c></row></sheetData>' },
        { name: "second", body: '<sheetData><row r="1"><c r="A1"><v>2</v></c></row></sheetData>' },
      ],
      [],
    );
    expect(listXlsxSheets(file)).toEqual({ ok: true, value: ["first", "second"] });
    const second = readXlsxSheet(file, "second");
    expect(second.ok && second.value.rows[0]).toEqual([{ text: "2", kind: "number" }]);
    expect(readXlsxSheet(file, "third")).toEqual({ ok: false, error: { code: "XLSX_SHEET_NOT_FOUND" } });
  });

  it("refuses bytes that are not a ZIP, and a ZIP that is not a workbook", () => {
    expect(readXlsxSheet(new TextEncoder().encode("a,b\n1,2\n"), null)).toEqual({ ok: false, error: { code: "XLSX_NOT_ZIP" } });
    expect(readXlsxSheet(new Uint8Array(0), null)).toEqual({ ok: false, error: { code: "XLSX_NOT_ZIP" } });
    expect(readXlsxSheet(zipOf([{ name: "other.txt", text: "x" }]), null)).toEqual({ ok: false, error: { code: "XLSX_MALFORMED", part: "xl/workbook.xml" } });
  });
});

describe("columnLetters", () => {
  it.each([
    [1, "A"],
    [26, "Z"],
    [27, "AA"],
    [52, "AZ"],
    [703, "AAA"],
  ])("writes column %i as %s", (column, letters) => {
    expect(columnLetters(column)).toBe(letters);
  });
});
