import { inflateRawSync } from "node:zlib";

import { fail, succeed } from "../draft/types.js";
import type { Outcome } from "../draft/types.js";

/**
 * The cells of one sheet of an xlsx file, read with what Node has (`node:zlib`), for the preprocessing of a
 * published table (`preprocessTable`). No dependency is added for xlsx (task 13.9).
 *
 * What is read is what the file stores, not what a spreadsheet shows: the text of a string cell, and a number
 * as it is written in the file (the format of display, a rounding or a separator of thousands, is not applied).
 * The format code that a number cell is shown with is read too (`XlsxCell.format`), so that the precision of
 * the published table can be recorded next to the stored value.
 * A formula is not computed: the value that the file keeps for it is read. The phonetic guide of a Japanese
 * string (`rPh`, the reading in katakana) is not part of the text. Nothing of the file is changed.
 */

export const XLSX_REFUSAL_CODES = ["XLSX_NOT_ZIP", "XLSX_UNSUPPORTED", "XLSX_MALFORMED", "XLSX_SHEET_NOT_FOUND", "XLSX_TOO_LARGE"] as const;

export type XlsxRefusalCode = (typeof XLSX_REFUSAL_CODES)[number];

/** Why a file is not read. `part` is the name of a part of the package (for example `xl/workbook.xml`), never a value of a cell. */
export type XlsxRefusal = Readonly<{ code: XlsxRefusalCode; part?: string }>;

/** How the file stores a cell: `string` (shared, inline or the string of a formula), `number`, `boolean` (`0` or `1`) or `error` (`#N/A`, ...). */
export type XlsxCellKind = "string" | "number" | "boolean" | "error";

/**
 * A cell. `format` is the number format that a spreadsheet would show a number cell with (the format code of `xl/styles.xml`, for
 * example `#,##0.0`, or `General`), when the file has styles. It is recorded, never applied: `text` is what the file stores.
 */
export type XlsxCell = Readonly<{ text: string; kind: XlsxCellKind; format?: string }>;

/** A range of merged cells, from 1. The value is in the first cell; the file keeps nothing in the others. */
export type XlsxMerge = Readonly<{ firstRow: number; firstColumn: number; lastRow: number; lastColumn: number }>;

export type XlsxSheet = Readonly<{
  name: string;
  /** `rows[r - 1][c - 1]` is the cell of row `r` and column `c`; `null` where the file has no value. */
  rows: readonly (readonly (XlsxCell | null)[])[];
  merges: readonly XlsxMerge[];
}>;

/** The largest part that is inflated. A sheet of a published table is far smaller; a larger one is refused, not read in part. */
const MAX_PART_BYTES = 256 * 1024 * 1024;

type ZipEntry = Readonly<{ name: string; flags: number; method: number; compressedSize: number; size: number; localOffset: number }>;

class XlsxError extends Error {
  readonly refusal: XlsxRefusal;

  constructor(refusal: XlsxRefusal) {
    super(refusal.code);
    this.refusal = refusal;
  }
}

function refuse(code: XlsxRefusalCode, part?: string): never {
  throw new XlsxError(part === undefined ? { code } : { code, part });
}

function zipEntries(bytes: Buffer): Map<string, ZipEntry> {
  const lowest = Math.max(0, bytes.length - 22 - 0xffff);
  let end = -1;
  for (let at = bytes.length - 22; at >= lowest; at -= 1) {
    if (bytes.readUInt32LE(at) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end < 0) {
    refuse("XLSX_NOT_ZIP");
  }
  const count = bytes.readUInt16LE(end + 10);
  const offset = bytes.readUInt32LE(end + 16);
  if (count === 0xffff || offset === 0xffffffff) {
    // ZIP64: a package of this size is not a published table that this reader is for.
    refuse("XLSX_UNSUPPORTED");
  }
  const entries = new Map<string, ZipEntry>();
  let at = offset;
  for (let index = 0; index < count; index += 1) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) {
      refuse("XLSX_MALFORMED");
    }
    const nameLength = bytes.readUInt16LE(at + 28);
    const extraLength = bytes.readUInt16LE(at + 30);
    const commentLength = bytes.readUInt16LE(at + 32);
    const name = bytes.toString("utf8", at + 46, at + 46 + nameLength);
    entries.set(name, {
      name,
      flags: bytes.readUInt16LE(at + 8),
      method: bytes.readUInt16LE(at + 10),
      compressedSize: bytes.readUInt32LE(at + 20),
      size: bytes.readUInt32LE(at + 24),
      localOffset: bytes.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function readPart(bytes: Buffer, entries: ReadonlyMap<string, ZipEntry>, name: string): string | null {
  const entry = entries.get(name);
  if (entry === undefined) {
    return null;
  }
  if ((entry.flags & 0x1) !== 0) {
    refuse("XLSX_UNSUPPORTED", name);
  }
  if (entry.size > MAX_PART_BYTES) {
    refuse("XLSX_TOO_LARGE", name);
  }
  const at = entry.localOffset;
  if (bytes.readUInt32LE(at) !== 0x04034b50) {
    refuse("XLSX_MALFORMED", name);
  }
  const start = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
  const data = bytes.subarray(start, start + entry.compressedSize);
  let inflated: Buffer;
  if (entry.method === 0) {
    inflated = data;
  } else if (entry.method === 8) {
    inflated = inflateRawSync(data, { maxOutputLength: MAX_PART_BYTES });
  } else {
    refuse("XLSX_UNSUPPORTED", name);
  }
  if (inflated.length !== entry.size) {
    refuse("XLSX_MALFORMED", name);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(inflated);
}

const ENTITIES: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** The text of XML character data: the references of characters, then the escapes of OOXML (`_x000D_`; `_x005F_` is `_`). */
function xmlText(raw: string): string {
  const unescaped = raw.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|amp|lt|gt|quot|apos);/gu, (whole, name: string) => {
    if (name.startsWith("#x")) {
      return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    }
    if (name.startsWith("#")) {
      return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    }
    return ENTITIES[name] ?? whole;
  });
  return unescaped.replace(/_x([0-9A-Fa-f]{4})_/gu, (_whole, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)));
}

function attributes(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const match of tag.matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu)) {
    const [, key, doubleQuoted, singleQuoted] = match;
    const value = doubleQuoted ?? singleQuoted;
    if (key !== undefined && value !== undefined) {
      found.set(key, xmlText(value));
    }
  }
  return found;
}

/** The text of a string item (`<si>` or `<is>`): its `<t>` runs, without the phonetic guide (`<rPh>`). */
function stringItemText(inner: string): string {
  const withoutGuide = inner.replace(/<rPh\b[\s\S]*?<\/rPh>/gu, "");
  let text = "";
  for (const match of withoutGuide.matchAll(/<t(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/t>)/gu)) {
    text += xmlText(match[1] ?? "");
  }
  return text;
}

function sharedStrings(xml: string | null): readonly string[] {
  if (xml === null) {
    return [];
  }
  return [...xml.matchAll(/<si(?:\s[^>]*)?(?:\/>|>([\s\S]*?)<\/si>)/gu)].map((match) => stringItemText(match[1] ?? ""));
}

/** The number formats that OOXML defines without writing them in the file (ECMA-376 Part 1, 18.8.30), the ones that do not depend on a locale. */
const BUILT_IN_FORMATS: ReadonlyMap<number, string> = new Map([
  [0, "General"],
  [1, "0"],
  [2, "0.00"],
  [3, "#,##0"],
  [4, "#,##0.00"],
  [9, "0%"],
  [10, "0.00%"],
  [11, "0.00E+00"],
  [12, "# ?/?"],
  [13, "# ??/??"],
  [14, "mm-dd-yy"],
  [15, "d-mmm-yy"],
  [16, "d-mmm"],
  [17, "mmm-yy"],
  [18, "h:mm AM/PM"],
  [19, "h:mm:ss AM/PM"],
  [20, "h:mm"],
  [21, "h:mm:ss"],
  [22, "m/d/yy h:mm"],
  [37, "#,##0 ;(#,##0)"],
  [38, "#,##0 ;[Red](#,##0)"],
  [39, "#,##0.00;(#,##0.00)"],
  [40, "#,##0.00;[Red](#,##0.00)"],
  [45, "mm:ss"],
  [46, "[h]:mm:ss"],
  [47, "mmss.0"],
  [48, "##0.0E+0"],
  [49, "@"],
]);

/**
 * The format code of each cell style (`<cellXfs>`, by index), from `xl/styles.xml`; `null` when the file has no styles. A format that the
 * file names by a number that it does not define, and that is not one of the built-in ones, is `numFmtId:<n>` (a locale's own format).
 */
function cellStyleFormats(xml: string | null): readonly string[] | null {
  if (xml === null) {
    return null;
  }
  const custom = new Map<number, string>();
  for (const match of xml.matchAll(/<numFmt\b([^>]*?)\/?>/gu)) {
    const found = attributes(match[1] ?? "");
    const id = Number(found.get("numFmtId"));
    const code = found.get("formatCode");
    if (Number.isSafeInteger(id) && code !== undefined) {
      custom.set(id, code);
    }
  }
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/u.exec(xml)?.[1] ?? "";
  return [...cellXfs.matchAll(/<xf\b([^>]*?)(?:\/>|>)/gu)].map((match) => {
    const id = Number(attributes(match[1] ?? "").get("numFmtId") ?? "0");
    return custom.get(id) ?? BUILT_IN_FORMATS.get(id) ?? `numFmtId:${String(id)}`;
  });
}

/** `B12` to row 12 and column 2. `null` for a reference that is not one cell. */
function cellPosition(reference: string): Readonly<{ row: number; column: number }> | null {
  const match = /^([A-Z]{1,3})([0-9]{1,7})$/u.exec(reference);
  if (match === null || match[1] === undefined || match[2] === undefined) {
    return null;
  }
  let column = 0;
  for (const letter of match[1]) {
    column = column * 26 + (letter.charCodeAt(0) - 64);
  }
  return { row: Number(match[2]), column };
}

/** The letters of a column, from 1: 1 is `A`, 27 is `AA`. */
export function columnLetters(column: number): string {
  let rest = column;
  let letters = "";
  while (rest > 0) {
    const digit = (rest - 1) % 26;
    letters = String.fromCharCode(65 + digit) + letters;
    rest = Math.floor((rest - 1) / 26);
  }
  return letters;
}

function sheetPartName(entries: ReadonlyMap<string, ZipEntry>, bytes: Buffer, wanted: string | null): Readonly<{ name: string; part: string }> {
  const workbook = readPart(bytes, entries, "xl/workbook.xml");
  const relations = readPart(bytes, entries, "xl/_rels/workbook.xml.rels");
  if (workbook === null || relations === null) {
    refuse("XLSX_MALFORMED", workbook === null ? "xl/workbook.xml" : "xl/_rels/workbook.xml.rels");
  }
  const targets = new Map<string, string>();
  for (const match of relations.matchAll(/<Relationship\b([^>]*?)\/?>/gu)) {
    const found = attributes(match[1] ?? "");
    const id = found.get("Id");
    const target = found.get("Target");
    if (id !== undefined && target !== undefined) {
      targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    }
  }
  for (const match of workbook.matchAll(/<sheet\b([^>]*?)\/?>/gu)) {
    const found = attributes(match[1] ?? "");
    const name = found.get("name");
    const id = found.get("r:id");
    const part = id === undefined ? undefined : targets.get(id);
    if (name !== undefined && part !== undefined && (wanted === null || wanted === name)) {
      return { name, part };
    }
  }
  return refuse("XLSX_SHEET_NOT_FOUND");
}

function sheetNames(entries: ReadonlyMap<string, ZipEntry>, bytes: Buffer): readonly string[] {
  const workbook = readPart(bytes, entries, "xl/workbook.xml");
  if (workbook === null) {
    refuse("XLSX_MALFORMED", "xl/workbook.xml");
  }
  return [...workbook.matchAll(/<sheet\b([^>]*?)\/?>/gu)].flatMap((match) => {
    const name = attributes(match[1] ?? "").get("name");
    return name === undefined ? [] : [name];
  });
}

function readCells(xml: string, strings: readonly string[], part: string, formats: readonly string[] | null): (XlsxCell | null)[][] {
  const rows: (XlsxCell | null)[][] = [];
  let rowNumber = 0;
  for (const rowMatch of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/gu)) {
    const declared = attributes(rowMatch[1] ?? "").get("r");
    rowNumber = declared === undefined ? rowNumber + 1 : Number(declared);
    if (!Number.isSafeInteger(rowNumber) || rowNumber < 1) {
      refuse("XLSX_MALFORMED", part);
    }
    const cells: (XlsxCell | null)[] = [];
    let columnNumber = 0;
    for (const cellMatch of (rowMatch[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/gu)) {
      const found = attributes(cellMatch[1] ?? "");
      const reference = found.get("r");
      if (reference === undefined) {
        columnNumber += 1;
      } else {
        const position = cellPosition(reference);
        if (position === null || position.row !== rowNumber) {
          refuse("XLSX_MALFORMED", part);
        }
        columnNumber = position.column;
      }
      const inner = cellMatch[2] ?? "";
      const type = found.get("t") ?? "n";
      const value = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/u.exec(inner)?.[1];
      let cell: XlsxCell | null = null;
      if (type === "inlineStr") {
        const item = /<is(?:\s[^>]*)?>([\s\S]*?)<\/is>/u.exec(inner)?.[1];
        cell = item === undefined ? null : { text: stringItemText(item), kind: "string" };
      } else if (value !== undefined) {
        if (type === "s") {
          const text = strings[Number(value)];
          if (text === undefined) {
            refuse("XLSX_MALFORMED", part);
          }
          cell = { text, kind: "string" };
        } else if (type === "str") {
          cell = { text: xmlText(value), kind: "string" };
        } else if (type === "b") {
          cell = { text: xmlText(value), kind: "boolean" };
        } else if (type === "e") {
          cell = { text: xmlText(value), kind: "error" };
        } else if (formats === null) {
          cell = { text: xmlText(value), kind: "number" };
        } else {
          // The style of the cell (`s`, an index into `<cellXfs>`; 0 when it is not written) names the format that it is shown with.
          cell = { text: xmlText(value), kind: "number", format: formats[Number(found.get("s") ?? "0")] ?? "General" };
        }
      }
      while (cells.length < columnNumber - 1) {
        cells.push(null);
      }
      cells[columnNumber - 1] = cell;
    }
    while (rows.length < rowNumber - 1) {
      rows.push([]);
    }
    rows[rowNumber - 1] = cells;
  }
  return rows;
}

function readMerges(xml: string): XlsxMerge[] {
  const merges: XlsxMerge[] = [];
  for (const match of xml.matchAll(/<mergeCell\b([^>]*?)\/?>/gu)) {
    const [first, last] = (attributes(match[1] ?? "").get("ref") ?? "").split(":");
    const from = first === undefined ? null : cellPosition(first);
    const to = last === undefined ? from : cellPosition(last);
    if (from !== null && to !== null) {
      merges.push({ firstRow: from.row, firstColumn: from.column, lastRow: to.row, lastColumn: to.column });
    }
  }
  return merges;
}

function attempt<T>(run: () => T): Outcome<T, XlsxRefusal> {
  try {
    return succeed(run());
  } catch (error) {
    if (error instanceof XlsxError) {
      return fail(error.refusal);
    }
    // A read past the end of the bytes, an inflation that fails, a text that is not UTF-8: the file is not a package that can be read.
    return fail({ code: "XLSX_MALFORMED" });
  }
}

/** The names of the sheets, in the order of the workbook. */
export function listXlsxSheets(bytes: Uint8Array): Outcome<readonly string[], XlsxRefusal> {
  return attempt(() => {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return sheetNames(zipEntries(buffer), buffer);
  });
}

/** The cells of the sheet that has the name, or of the first sheet when the name is `null`. */
export function readXlsxSheet(bytes: Uint8Array, sheet: string | null): Outcome<XlsxSheet, XlsxRefusal> {
  return attempt(() => {
    const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buffer.length < 22) {
      refuse("XLSX_NOT_ZIP");
    }
    const entries = zipEntries(buffer);
    const { name, part } = sheetPartName(entries, buffer, sheet);
    const xml = readPart(buffer, entries, part);
    if (xml === null) {
      refuse("XLSX_MALFORMED", part);
    }
    const strings = sharedStrings(readPart(buffer, entries, "xl/sharedStrings.xml"));
    const formats = cellStyleFormats(readPart(buffer, entries, "xl/styles.xml"));
    return { name, rows: readCells(xml, strings, part, formats), merges: readMerges(xml) };
  });
}
