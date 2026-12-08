import { inspectCsvTable } from "@ehime-vote-navigator/domain";
import { describe, expect, it } from "vitest";

import { displayOf, numberText, preprocessTable } from "./preprocessTable.js";
import type { PreprocessSpec } from "./preprocessTable.js";
import { si, stylesOf, xlsxOf } from "./xlsxTestFile.js";

// A table like the ones that are published: two title rows, a header of three rows, a blank row, the data, a blank row and a note.
const CSV = [
  "令和７年,医療施設調査,,",
  "第１表 病院数,,,",
  ",施設数,,病床数",
  ",総　数,一般,総　数",
  ",,病院,",
  ",,,",
  "38201 松山市　,37,\"1,234\",-",
  "38202 今治市　,…,x,",
  ",,,",
  "注）資料：厚生労働省,,,",
  "",
].join("\r\n");

function csvSpec(overrides: Partial<PreprocessSpec> = {}): PreprocessSpec {
  return {
    procedureId: "table-flatten-v1",
    input: { file: "data/real/in/table.csv", format: "CSV" },
    output: { csvFile: "data/real/out/table-flat.csv", recordFile: "data/real/out/table-flat.preprocess.json" },
    header: { rows: [3, 4, 5], levels: [[3], [4, 5]], fillRightRows: [3] },
    columns: [{ source: 1, name: "地域" }, { source: 2 }, { source: 3 }, { source: 4 }],
    data: { fromRow: 7, exclude: [{ column: 1, pattern: "^注", reason: "NOTE" }] },
    ...overrides,
  };
}

const INPUT = { fileName: "table.csv", bytes: new TextEncoder().encode(CSV) };

describe("preprocessTable (CSV)", () => {
  it("makes one header row from the header rows and copies every kept cell as it is", () => {
    const result = preprocessTable(csvSpec(), INPUT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The number with a comma, the mark of a missing value, the name of the place with its spaces and the blank cell are as they were.
    expect(result.value.csvText).toBe(["地域,施設数／総　数,施設数／一般病院,病床数／総　数", '38201 松山市　,37,"1,234",-', "38202 今治市　,…,x,", ""].join("\n"));
    const table = inspectCsvTable(result.value.csvText);
    expect(table.ok && table.value.recordCount).toBe(3);
  });

  it("records the rows that were left out and why, the header cells of each column, and what the cells hold", () => {
    const result = preprocessTable(csvSpec(), INPUT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { record } = result.value;
    expect(record.input).toMatchObject({ fileName: "table.csv", format: "CSV", encoding: "UTF-8", rowCount: 10, columnCount: 4 });
    expect(record.rows.kept).toEqual([{ firstCsvLine: 2, fromRow: 7, toRow: 8 }]);
    expect(record.rows.excluded).toEqual([
      { fromRow: 1, toRow: 2, reason: "BEFORE_HEADER" },
      { fromRow: 3, toRow: 5, reason: "HEADER" },
      { fromRow: 6, toRow: 6, reason: "BEFORE_DATA" },
      { fromRow: 9, toRow: 9, reason: "BLANK" },
      { fromRow: 10, toRow: 10, reason: "NOTE" },
    ]);
    // v1 lists a row left out before the data even when it holds nothing (as the records of the three e-Stat tables have it).
    expect(record.rows.excludedText).toEqual([
      { row: 1, reason: "BEFORE_HEADER", cells: ["令和７年", "医療施設調査"] },
      { row: 2, reason: "BEFORE_HEADER", cells: ["第１表 病院数"] },
      { row: 6, reason: "BEFORE_DATA", cells: [] },
      { row: 10, reason: "NOTE", cells: ["注）資料：厚生労働省"] },
    ]);
    expect(record.columns.map((column) => [column.name, column.nameSource])).toEqual([
      ["地域", "SPEC"],
      ["施設数／総　数", "HEADER"],
      ["施設数／一般病院", "HEADER"],
      ["病床数／総　数", "HEADER"],
    ]);
    expect(record.columns[2]?.headerCells).toEqual([
      { row: 3, text: "" },
      { row: 4, text: "一般" },
      { row: 5, text: "病院" },
    ]);
    // The heading over two columns belongs to the blank cell on its right (fillRightRows).
    expect(record.columns[2]?.fragments[0]).toEqual({ row: 3, column: 2, text: "施設数" });
    expect(record.columns.map((column) => column.stats)).toEqual([
      expect.objectContaining({ blankCells: 0, otherTextCells: 0, numberCells: 2 }),
      expect.objectContaining({ numberCells: 1, missingMarkerCells: { "…": 1 }, blankCells: 0 }),
      expect.objectContaining({ numberCells: 1, missingMarkerCells: { x: 1 } }),
      expect.objectContaining({ numberCells: 0, missingMarkerCells: { "-": 1 }, blankCells: 1 }),
    ]);
    expect(record.intake.originalRowCount).toBe(3);
    expect(record.checks).toMatchObject({ cellMismatches: 0, cellsCompared: 12, csvTable: { recordCount: 3, columnCount: 4, blankCellCount: 1 } });
    expect(record.droppedColumns).toEqual([]);
  });

  it("gives the same bytes for the same original and specification", () => {
    const first = preprocessTable(csvSpec(), INPUT);
    const second = preprocessTable(csvSpec(), { ...INPUT, bytes: new TextEncoder().encode(CSV) });
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(Buffer.from(second.value.csvBytes).equals(Buffer.from(first.value.csvBytes))).toBe(true);
    expect(Buffer.from(second.value.recordBytes).equals(Buffer.from(first.value.recordBytes))).toBe(true);
  });

  it("records the columns that are not taken, with the cells that they had", () => {
    const result = preprocessTable(csvSpec({ columns: [{ source: 1, name: "地域" }, { source: 2 }] }), INPUT);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.csvText.split("\n")[1]).toBe("38201 松山市　,37");
    expect(result.value.record.droppedColumns.map((column) => [column.sourceLetter, column.nonBlankDataCells])).toEqual([
      ["C", 2],
      ["D", 1],
    ]);
  });

  it.each([
    ["the data starts in the header", { data: { fromRow: 5 } }, ["data.fromRow"]],
    ["a level that is not in the order of the header", { header: { rows: [3, 4, 5], levels: [[4], [3]] } }, ["header.levels"]],
    ["a column taken twice", { columns: [{ source: 1, name: "地域" }, { source: 1, name: "地域2" }] }, ["columns"]],
    ["a pattern that is not a regular expression", { data: { fromRow: 7, exclude: [{ column: 1, pattern: "(", reason: "NOTE" }] } }, ["data.exclude"]],
    ["a sheet for a CSV", { input: { file: "data/real/in/table.csv", format: "CSV" as const, sheet: "x" } }, ["input.sheet"]],
  ])("refuses a specification with %s", (_label, overrides, fields) => {
    expect(preprocessTable(csvSpec(overrides as Partial<PreprocessSpec>), INPUT)).toEqual({ ok: false, error: { code: "SPEC_INVALID", fields } });
  });

  it("refuses a column whose header is blank and has no name, and two columns with the same name", () => {
    expect(preprocessTable(csvSpec({ columns: [{ source: 1 }, { source: 2 }] }), INPUT)).toEqual({ ok: false, error: { code: "HEADER_NAME_MISSING", columns: [1] } });
    expect(preprocessTable(csvSpec({ columns: [{ source: 1, name: "施設数／総 数" }, { source: 2 }] }), INPUT)).toEqual({
      ok: false,
      error: { code: "HEADER_DUPLICATE", columns: [1, 2] },
    });
  });

  it("refuses a table with no data row, and a file that is not the format it is said to be", () => {
    expect(preprocessTable(csvSpec({ data: { fromRow: 9, toRow: 9 } }), INPUT)).toEqual({ ok: false, error: { code: "NO_DATA_ROWS" } });
    expect(preprocessTable(csvSpec({ input: { file: "data/real/in/table.xlsx", format: "XLSX" } }), INPUT)).toEqual({
      ok: false,
      error: { code: "INPUT_UNREADABLE", cause: "XLSX_NOT_ZIP" },
    });
  });
});

describe("preprocessTable (xlsx)", () => {
  // A merged heading over two columns, a merged name over two header rows, a unit row, and a number that the writer stored long.
  const strings = [si("地域"), si("施設数"), si("総数"), si("一般"), si("人"), si("松山市"), si("－"), si("表題")];
  const body = [
    "<sheetData>",
    '<row r="1"><c r="A1" t="s"><v>7</v></c></row>',
    '<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c></row>',
    '<row r="4"><c r="B4" t="s"><v>2</v></c><c r="C4" t="s"><v>3</v></c></row>',
    '<row r="5"><c r="B5" t="s"><v>4</v></c><c r="C5" t="s"><v>4</v></c></row>',
    '<row r="6"><c r="A6" t="s"><v>5</v></c><c r="B6"><v>65.599999999999994</v></c><c r="C6" t="s"><v>6</v></c></row>',
    "</sheetData>",
    '<mergeCells count="2"><mergeCell ref="A3:A5"/><mergeCell ref="B3:C3"/></mergeCells>',
  ].join("");
  const spec: PreprocessSpec = {
    procedureId: "table-flatten-v1",
    input: { file: "data/real/in/t.xlsx", format: "XLSX", sheet: "t" },
    output: { csvFile: "data/real/out/t.csv", recordFile: "data/real/out/t.json" },
    header: { rows: [3, 4, 5] },
    columns: [{ source: 1 }, { source: 2 }, { source: 3 }],
    data: { fromRow: 6 },
  };

  it("names the columns from the merged header cells, once each, and writes a stored number the shortest way", () => {
    const result = preprocessTable(spec, { fileName: "t.xlsx", bytes: xlsxOf([{ name: "t", body }], strings) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.csvText).toBe("地域,施設数／総数／人,施設数／一般／人\n松山市,65.6,－\n");
    const { record } = result.value;
    expect(record.header.merges).toEqual(["A3:A5", "B3:C3"]);
    expect(record.input).toMatchObject({ format: "XLSX", sheet: "t", sheetNames: ["t"], encoding: null });
    expect(record.columns[1]?.stats).toMatchObject({ numberCells: 1, numberTextShortened: 1, storedKinds: { number: 1 } });
    expect(record.columns[2]?.stats).toMatchObject({ missingMarkerCells: { "－": 1 }, numberTextShortened: 0, storedKinds: { string: 1 } });
    // Row 2 is not in the file at all: v1 still lists it, with nothing in it.
    expect(record.rows.excludedText).toEqual([
      { row: 1, reason: "BEFORE_HEADER", cells: ["表題"] },
      { row: 2, reason: "BEFORE_HEADER", cells: [] },
    ]);
    expect(record.checks.cellMismatches).toBe(0);
  });
});

describe("preprocessTable v2 (table-flatten-v2)", () => {
  // The same table, with a note and a blank row above the header, so that every reason is there.
  const CSV_V2 = [
    "令和７年,医療施設調査,,",
    "第１表 病院数,,,",
    "1) 病院は20床以上,,,",
    ",,,",
    ",施設数,,病床数",
    ",総　数,一般,総　数",
    ",,病院,",
    ",,,",
    "38201 松山市　,37,\"1,234\",-",
    "38202 今治市　,…,x,",
    ",,,",
    "注）資料：厚生労働省,,,",
    "",
  ].join("\r\n");
  const v2Spec = (overrides: Partial<PreprocessSpec> = {}): PreprocessSpec =>
    csvSpec({
      procedureId: "table-flatten-v2",
      header: { rows: [5, 6, 7], levels: [[5], [6, 7]], fillRightRows: [5] },
      data: { fromRow: 9, toRow: 10 },
      ...overrides,
    });
  const v2Input = { fileName: "table.csv", bytes: new TextEncoder().encode(CSV_V2) };

  it("tells the rows that are left out apart (title, header, note, blank) and counts all the rows of the original", () => {
    const result = preprocessTable(v2Spec(), v2Input);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { record } = result.value;
    expect(record.procedureId).toBe("table-flatten-v2");
    expect(record.rows.excluded).toEqual([
      { fromRow: 1, toRow: 2, reason: "TITLE" },
      { fromRow: 3, toRow: 3, reason: "NOTE" },
      { fromRow: 4, toRow: 4, reason: "BLANK" },
      { fromRow: 5, toRow: 7, reason: "HEADER" },
      { fromRow: 8, toRow: 8, reason: "BLANK" },
      { fromRow: 11, toRow: 11, reason: "BLANK" },
      { fromRow: 12, toRow: 12, reason: "NOTE" },
    ]);
    expect(record.rows.excludedText).toEqual([
      { row: 1, reason: "TITLE", cells: ["令和７年", "医療施設調査"] },
      { row: 2, reason: "TITLE", cells: ["第１表 病院数"] },
      { row: 3, reason: "NOTE", cells: ["1) 病院は20床以上"] },
      { row: 12, reason: "NOTE", cells: ["注）資料：厚生労働省"] },
    ]);
    expect(record.rows.counts).toEqual({ total: 12, data: 2, excluded: { TITLE: 2, NOTE: 2, BLANK: 3, HEADER: 3 } });
    expect(record.intake).toMatchObject({ originalRowCount: 3, originalTotalRowCount: 12, originalDataRowCount: 2, excludedRowCounts: { TITLE: 2, NOTE: 2, BLANK: 3, HEADER: 3 } });
    // A CSV original is copied as it is written: it has no format of display.
    expect(record.columns.map((column) => column.stats.display)).toEqual([null, null, null, null]);
    expect(record.rules.some((rule) => rule.includes("表題（TITLE）"))).toBe(true);
  });

  it("writes the same CSV as v1, and v1 still writes the record that it wrote", () => {
    const v1Spec = v2Spec({ procedureId: "table-flatten-v1" });
    const v1 = preprocessTable(v1Spec, v2Input);
    const v2 = preprocessTable(v2Spec(), v2Input);
    expect(v1.ok && v2.ok).toBe(true);
    if (!v1.ok || !v2.ok) return;
    expect(Buffer.from(v2.value.csvBytes).equals(Buffer.from(v1.value.csvBytes))).toBe(true);
    expect(v1.value.record.rows.excluded.map((range) => range.reason)).toEqual(["BEFORE_HEADER", "HEADER", "BEFORE_DATA", "AFTER_DATA"]);
    expect(v1.value.record.rows).not.toHaveProperty("counts");
    expect(v1.value.record.intake).toEqual({ originalRowCount: 3, countingRule: expect.stringContaining("originalRowCount") as unknown });
    expect(v1.value.record.columns[1]?.stats).not.toHaveProperty("display");
  });

  // Three formats: one decimal (the writer of the file stored 16 for 16.0, and 65.599999999999994 for 65.6), an integer, and General.
  const strings = [si("地域"), si("密度"), si("人数"), si("値"), si("松山市"), si("今治市"), si("表題"), si("1) 面積は推計")];
  const body = [
    "<sheetData>",
    '<row r="1"><c r="A1" t="s"><v>6</v></c></row>',
    '<row r="2"><c r="A2" t="s"><v>7</v></c></row>',
    '<row r="3"><c r="A3" t="s"><v>0</v></c><c r="B3" t="s"><v>1</v></c><c r="C3" t="s"><v>2</v></c><c r="D3" t="s"><v>3</v></c></row>',
    '<row r="4"><c r="A4" t="s"><v>4</v></c><c r="B4" s="1"><v>16</v></c><c r="C4" s="2"><v>123456</v></c><c r="D4"><v>0.5</v></c></row>',
    '<row r="5"><c r="A5" t="s"><v>5</v></c><c r="B5" s="1"><v>65.599999999999994</v></c><c r="C5" s="2"><v>1200</v></c><c r="D5" s="3"><v>3.14159</v></c></row>',
    "</sheetData>",
  ].join("");
  const styles = stylesOf(
    [
      { id: 164, code: "#,##0.0;\\-#,##0.0" },
      { id: 165, code: "0.0" },
    ],
    [0, 164, 37, 165],
  );
  const xlsxSpec: PreprocessSpec = {
    procedureId: "table-flatten-v2",
    input: { file: "data/real/in/t.xlsx", format: "XLSX", sheet: "t" },
    output: { csvFile: "data/real/out/t.csv", recordFile: "data/real/out/t.json" },
    header: { rows: [3] },
    columns: [{ source: 1 }, { source: 2 }, { source: 3 }, { source: 4 }],
    data: { fromRow: 4 },
  };

  it("records the format and the decimals of display of each number column, and keeps the shortest text in the CSV", () => {
    const result = preprocessTable(xlsxSpec, { fileName: "t.xlsx", bytes: xlsxOf([{ name: "t", body }], strings, styles) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The CSV is what v1 writes: 16, not 16.0, and 3.14159 although one decimal is shown.
    expect(result.value.csvText).toBe("地域,密度,人数,値\n松山市,16,123456,0.5\n今治市,65.6,1200,3.14159\n");
    const display = result.value.record.columns.map((column) => column.stats.display);
    expect(display[0]).toEqual({
      formats: [],
      fixedDecimals: { cells: 0, sameAsDisplay: 0, fewerDecimalsThanDisplay: 0, finerThanDisplay: 0, examples: { fewerDecimalsThanDisplay: [], finerThanDisplay: [] } },
    });
    expect(display[1]).toEqual({
      formats: [{ code: "#,##0.0;\\-#,##0.0", kind: "FIXED", decimals: 1, cells: 2 }],
      fixedDecimals: {
        cells: 2,
        sameAsDisplay: 1,
        fewerDecimalsThanDisplay: 1,
        finerThanDisplay: 0,
        examples: { fewerDecimalsThanDisplay: [{ row: 4, csvText: "16", displayed: "16.0" }], finerThanDisplay: [] },
      },
    });
    expect(display[2]).toMatchObject({ formats: [{ code: "#,##0 ;(#,##0)", kind: "FIXED", decimals: 0, cells: 2 }], fixedDecimals: { cells: 2, sameAsDisplay: 2 } });
    expect(display[3]).toEqual({
      formats: [
        { code: "0.0", kind: "FIXED", decimals: 1, cells: 1 },
        { code: "General", kind: "GENERAL", decimals: null, cells: 1 },
      ],
      fixedDecimals: {
        cells: 1,
        sameAsDisplay: 0,
        fewerDecimalsThanDisplay: 0,
        finerThanDisplay: 1,
        examples: { fewerDecimalsThanDisplay: [], finerThanDisplay: [{ row: 5, csvText: "3.14159", displayed: "3.1" }] },
      },
    });
    expect(result.value.record.rows.counts).toEqual({ total: 5, data: 2, excluded: { TITLE: 1, NOTE: 1, HEADER: 1 } });
  });

  it("records no format for an xlsx without styles", () => {
    const result = preprocessTable(xlsxSpec, { fileName: "t.xlsx", bytes: xlsxOf([{ name: "t", body }], strings) });
    expect(result.ok && result.value.record.columns.map((column) => column.stats.display)).toEqual([null, null, null, null]);
  });
});

describe("displayOf", () => {
  it.each([
    ["General", "GENERAL", null],
    ["0", "FIXED", 0],
    ["#,##0 ;(#,##0)", "FIXED", 0],
    ["#,##0.0;\\-#,##0.0", "FIXED", 1],
    ['0.00"人"', "FIXED", 2],
    ["0.0#", "VARIABLE", null],
    ["0.00%", "PERCENT", 2],
    ["0.00E+00", "SCIENTIFIC", null],
    ["yyyy/m/d", "DATE_TIME", null],
    ["[Red]0.0", "FIXED", 1],
    ["@", "TEXT", null],
  ])("reads %s as %s with %s decimals", (code, kind, decimals) => {
    expect(displayOf(code)).toEqual({ kind, decimals });
  });
});

describe("numberText", () => {
  it.each([
    ["65.599999999999994", "65.6"],
    ["16", "16"],
    ["0.30000000000000004", "0.30000000000000004"],
    ["1e21", "1e21"],
    ["abc", "abc"],
    ["", ""],
  ])("writes %s as %s", (stored, text) => {
    expect(numberText(stored)).toBe(text);
  });
});
