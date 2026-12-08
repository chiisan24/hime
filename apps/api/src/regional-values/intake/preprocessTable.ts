import { basename } from "node:path";

import { csvCellNumber, inspectCsvTable, sha256Hex } from "@ehime-vote-navigator/domain";
import { z } from "zod";

import { fail, succeed } from "../draft/types.js";
import type { Outcome } from "../draft/types.js";
import { csvToText } from "./csvToText.js";
import type { CsvEncoding } from "./csvToText.js";
import { columnLetters, listXlsxSheets, readXlsxSheet } from "./xlsxSheet.js";
import type { XlsxCellKind, XlsxMerge } from "./xlsxSheet.js";

/**
 * The preprocessing of a published table (an xlsx or a CSV whose header has several rows) into the CSV that
 * the intake takes in (`intakeCsv`, one header row, the same number of columns on every row). It is done by a
 * machine, from a written specification, and the same original and specification give the same bytes, so that
 * anyone can do it again and compare.
 *
 *   - The original is only read. Its SHA-256 and size are in the record; the intake checks them again.
 *   - Every cell of the CSV is the text of one cell of the original, as it is: a number, a unit, a year, the name
 *     of a place and a mark of a missing value (`-`, `…`, `x`, ...) are not changed, rounded, filled or made `0`.
 *     A blank cell stays blank. For an xlsx the stored value is read (`readXlsxSheet`), not the display.
 *   - The names of the columns are made from the cells of the header rows, as they are written (the fragments of a
 *     column, top to bottom), unless the specification names a column (a column whose header is blank).
 *   - Each data row of the CSV is one row of the original. The rows that are not taken (the title, the header rows,
 *     a blank row, a note) and the reason are in the record, and so are the columns that are not taken.
 *   - Before anything is returned, the CSV is read again and every cell is compared with the cell of the original
 *     that it comes from (`checks.cellMismatches` is 0, or nothing is returned), and it is read as the intake reads it.
 *
 * The record (`PreprocessRecord`) is the written procedure of the conversion for the intake (`conversion.procedureFile`):
 * the intake records its SHA-256. A person still decides whether the data is used; this function decides nothing of that.
 */

/**
 * The procedures. A change of what the procedure writes is a new identifier, and the earlier one keeps writing the same bytes, so
 * that a record made with it can still be made again and compared (`real preprocess verify`).
 *
 *   - `table-flatten-v1`: the first one.
 *   - `table-flatten-v2`: the same CSV as v1. The record also has the number format and the decimals that the original shows each
 *     number column with (and the cells whose CSV text has fewer decimals than the display, such as `16` for `16.0`), the rows of the
 *     original apart (all of them, the data rows, and the rows that were left out by reason: `TITLE`, `HEADER`, `NOTE`, `BLANK`, ...),
 *     and those numbers for the intake.
 */
export const PREPROCESS_PROCEDURE_IDS = ["table-flatten-v1", "table-flatten-v2"] as const;

export type PreprocessProcedureId = (typeof PREPROCESS_PROCEDURE_IDS)[number];

/** The procedure for a new specification. */
export const PREPROCESS_PROCEDURE_ID: PreprocessProcedureId = "table-flatten-v2";

const RowNumber = z.number().int().min(1).max(10_000_000);

/** The marks that published tables use for a value that is not given (none, not available, hidden, ...). They are counted, never changed. */
export const DEFAULT_MISSING_MARKERS: readonly string[] = ["-", "－", "‐", "−", "―", "…", "...", "x", "X", "χ", "*", "**", "***"];

export const PreprocessSpecSchema = z
  .object({
    procedureId: z.enum(PREPROCESS_PROCEDURE_IDS),
    input: z.object({ file: z.string().min(1), format: z.enum(["CSV", "XLSX"]), sheet: z.string().min(1).optional() }).strict(),
    output: z.object({ csvFile: z.string().min(1), recordFile: z.string().min(1) }).strict(),
    header: z
      .object({
        /** The rows of the header, from 1, top to bottom. */
        rows: z.array(RowNumber).min(1),
        /** The levels of the header: groups of the header rows. The fragments of a level are joined with nothing, the levels with `levelJoiner`. */
        levels: z.array(z.array(RowNumber).min(1)).optional(),
        /** The rows in which a blank cell belongs to the nearest cell on its left that is not blank (a heading over several columns, in a CSV). */
        fillRightRows: z.array(RowNumber).optional(),
        levelJoiner: z.string().max(3).optional(),
      })
      .strict(),
    columns: z.array(z.object({ source: RowNumber, name: z.string().min(1).max(200).optional() }).strict()).min(1),
    data: z
      .object({
        fromRow: RowNumber,
        toRow: RowNumber.optional(),
        exclude: z
          .array(
            z
              .object({
                column: RowNumber,
                pattern: z.string().min(1).max(200),
                reason: z.string().regex(/^[A-Z][A-Z0-9_]{0,39}$/u),
              })
              .strict(),
          )
          .optional(),
      })
      .strict(),
    missingMarkers: z.array(z.string().min(1).max(10)).optional(),
  })
  .strict();

export type PreprocessSpec = z.infer<typeof PreprocessSpecSchema>;

export const PREPROCESS_REFUSAL_CODES = [
  "SPEC_INVALID",
  "INPUT_UNREADABLE",
  "HEADER_NAME_MISSING",
  "HEADER_DUPLICATE",
  "NO_DATA_ROWS",
  "CSV_NOT_TAKEN_IN",
  "CELL_MISMATCH",
] as const;

export type PreprocessRefusalCode = (typeof PREPROCESS_REFUSAL_CODES)[number];

/** Why nothing is made. Names of items, codes and numbers of rows or columns, never a value of a cell. */
export type PreprocessRefusal = Readonly<{
  code: PreprocessRefusalCode;
  fields?: readonly string[];
  cause?: string;
  columns?: readonly number[];
  row?: number;
}>;

type Grid = Readonly<{
  /** `cells[r - 1][c - 1]`, the text of a cell that goes into the CSV; `""` for a blank one. */
  cells: readonly (readonly string[])[];
  /** For an xlsx, the text that the file stores for each cell (a number cell can differ from `cells` only in how the same number is written). */
  stored: readonly (readonly string[])[] | null;
  kinds: readonly (readonly (XlsxCellKind | null)[])[] | null;
  /** For an xlsx with styles, the format code that each number cell is shown with; `null` for a CSV or a file without styles. */
  formats: readonly (readonly (string | null)[])[] | null;
  merges: readonly XlsxMerge[];
  encoding: CsvEncoding | null;
  sheet: string | null;
  sheetNames: readonly string[] | null;
  columnCount: number;
}>;

type HeaderCell = Readonly<{ row: number; text: string }>;
type Fragment = Readonly<{ row: number; column: number; text: string }>;

/**
 * How a number format shows a number (v2): `FIXED` with a fixed number of decimals (`0`, `#,##0.0`, ...), `VARIABLE` (`0.0#`),
 * `GENERAL`, `PERCENT`, `SCIENTIFIC`, `DATE_TIME` (the stored number is a serial date), `TEXT` (`@`) or `OTHER`.
 */
export type DisplayKind = "FIXED" | "VARIABLE" | "GENERAL" | "PERCENT" | "SCIENTIFIC" | "DATE_TIME" | "TEXT" | "OTHER";

export type DisplayExample = Readonly<{ row: number; csvText: string; displayed: string }>;

/**
 * v2, for an xlsx: the formats that the number cells of a column are shown with, and how the text of the CSV compares with what a
 * format of fixed decimals shows (the digits only: a separator of thousands, a sign in brackets and a padding are not compared).
 */
export type ColumnDisplay = Readonly<{
  formats: readonly Readonly<{ code: string; kind: DisplayKind; decimals: number | null; cells: number }>[];
  fixedDecimals: Readonly<{
    /** The number cells shown with a fixed number of decimals. */
    cells: number;
    /** The CSV text is the digits that the format shows (`65.6` for 65.6 with one decimal). */
    sameAsDisplay: number;
    /** The same number, but the CSV text has fewer decimals than the display (`16` where `16.0` is shown). The value is not changed. */
    fewerDecimalsThanDisplay: number;
    /** The stored number has more digits than the display shows (the display rounds it). The CSV keeps the stored number. */
    finerThanDisplay: number;
    examples: Readonly<{ fewerDecimalsThanDisplay: readonly DisplayExample[]; finerThanDisplay: readonly DisplayExample[] }>;
  }>;
}>;

type ColumnStats = Readonly<{
  numberCells: number;
  blankCells: number;
  missingMarkerCells: Readonly<Record<string, number>>;
  otherTextCells: number;
  storedKinds: Readonly<Record<string, number>> | null;
  /** xlsx: the number cells whose stored text was written the shortest way (the same double). `null` for a CSV. */
  numberTextShortened: number | null;
  /** v2 only. `null` for a CSV, whose cells are copied as they are written, or an xlsx without styles. */
  display?: ColumnDisplay | null;
}>;

/** v2: the rows of the original, apart. `total` is `data` and the rows left out, by reason. */
export type RowCounts = Readonly<{ total: number; data: number; excluded: Readonly<Record<string, number>> }>;

export type PreprocessRecord = Readonly<{
  procedureId: PreprocessProcedureId;
  rules: readonly string[];
  spec: PreprocessSpec;
  input: Readonly<{
    fileName: string;
    sha256: string;
    byteLength: number;
    format: "CSV" | "XLSX";
    encoding: CsvEncoding | null;
    sheet: string | null;
    sheetNames: readonly string[] | null;
    rowCount: number;
    columnCount: number;
  }>;
  output: Readonly<{
    fileName: string;
    sha256: string;
    byteLength: number;
    encoding: "UTF-8";
    lineEnding: "LF";
    recordCount: number;
    dataRowCount: number;
    columnCount: number;
  }>;
  header: Readonly<{ rows: readonly number[]; levels: readonly (readonly number[])[]; fillRightRows: readonly number[]; levelJoiner: string; merges: readonly string[] }>;
  columns: readonly Readonly<{
    position: number;
    source: number;
    sourceLetter: string;
    name: string;
    nameSource: "HEADER" | "SPEC";
    headerCells: readonly HeaderCell[];
    fragments: readonly Fragment[];
    stats: ColumnStats;
  }>[];
  droppedColumns: readonly Readonly<{ source: number; sourceLetter: string; headerCells: readonly HeaderCell[]; nonBlankDataCells: number }>[];
  rows: Readonly<{
    kept: readonly Readonly<{ firstCsvLine: number; fromRow: number; toRow: number }>[];
    excluded: readonly Readonly<{ fromRow: number; toRow: number; reason: string }>[];
    /** The text of the rows that were left out as a title, a note or by a rule of the specification (the cells that are not blank), at most 100. */
    excludedText: readonly Readonly<{ row: number; reason: string; cells: readonly string[] }>[];
    keptCount: number;
    excludedCount: number;
    /** v2 only. */
    counts?: RowCounts;
  }>;
  intake: Readonly<{
    originalRowCount: number;
    countingRule: string;
    /** v2 only: the values of `conversion.rowBreakdown` of the intake. */
    originalTotalRowCount?: number;
    originalDataRowCount?: number;
    excludedRowCounts?: Readonly<Record<string, number>>;
  }>;
  checks: Readonly<{
    cellsCompared: number;
    cellMismatches: number;
    csvTable: Readonly<{ recordCount: number; columnCount: number; blankCellCount: number; duplicateRowCount: number }>;
  }>;
}>;

export type PreprocessResult = Readonly<{ csvText: string; csvBytes: Uint8Array; record: PreprocessRecord; recordBytes: Uint8Array }>;

const RULES: readonly string[] = [
  "原本は読むだけで変更しない。原本のSHA-256とバイト数を記録する。",
  "CSVの各セルは原本の1セルの文字列をそのまま写す（数値・単位・調査年・地域名・欠損の記号・前後の空白を変えない）。",
  "xlsxは表示書式ではなく格納値を写す。数値セルの格納値は、同じ倍精度の値になる最短の10進表記で書く（例: 65.599999999999994 は 65.6）。値が同じことを全セルで照合し、書き方を変えたセルの数を列ごとに記録する。",
  "欠損の記号（-、…、x など）と空欄は0にしない。記号ごとの数を列ごとに記録する。",
  "列名は見出し行のセルの文字列を上から順に連結して作る（levelsの区切りはlevelJoiner）。見出しが空欄の列だけ手順書（spec）で名前を付ける。",
  "CSVの1データ行は原本の1行。取らなかった行（表題・見出し行・空行・注記など）と理由、取らなかった列を記録する。",
  "書き出したCSVを読み直し、全セルを原本のセルと照合する。不一致が1つでもあれば何も出力しない。",
];

const COUNTING_RULE =
  "intakeのoriginalRowCountは、原本の表の見出し（header.rowsの複数行）を1行、表の本体のデータ行（rows.kept）を1行ずつ数えた数。表題・空行・注記など表の行でないもの（rows.excluded）は数えない。";

/** v2: the rules 1, 2, 4, 5 and 7 of v1, and the rules of the display (3, 4) and of the rows (7) that v2 adds or makes more exact. */
const RULES_V2: readonly string[] = [
  "原本は読むだけで変更しない。原本のSHA-256とバイト数を記録する。",
  "CSVの各セルは原本の1セルの文字列をそのまま写す（数値・単位・調査年・地域名・欠損の記号・前後の空白を変えない）。",
  "xlsxは表示書式ではなく格納値を写す。数値セルの格納値は、同じ倍精度の値になる最短の10進表記で書く（例: 65.599999999999994 は 65.6）。値が同じことを全セルで照合し、書き方を変えたセルの数を列ごとに記録する。",
  "xlsxの数値セルが表示に使う書式（styles.xmlの書式コード）と、表示の小数の桁数を、列ごとに記録する。小数の桁が決まった書式では、CSVの文字列と表示の数字を比べ、CSVの小数の桁が表示より少ないセル（例: 表示 16.0、CSV 16）と、格納値が表示より細かいセルの数と例を記録する。CSVの文字列は変えない。",
  "欠損の記号（-、…、x など）と空欄は0にしない。記号ごとの数を列ごとに記録する。",
  "列名は見出し行のセルの文字列を上から順に連結して作る（levelsの区切りはlevelJoiner）。見出しが空欄の列だけ手順書（spec）で名前を付ける。",
  "CSVの1データ行は原本の1行。取らなかった行は、表題（TITLE）、見出し（HEADER）、注記（NOTE）、空行（BLANK）などの理由に分けて記録し、原本全体の行数、データ行の数、理由ごとの行数を記録する。取らなかった列も記録する。",
  "書き出したCSVを読み直し、全セルを原本のセルと照合する。不一致が1つでもあれば何も出力しない。",
];

const COUNTING_RULE_V2 =
  "originalTotalRowCountは原本の行数（xlsxはシートの最後の行まで、CSVは最後の行まで）、originalDataRowCountはCSVのデータ行になった原本の行の数、excludedRowCountsは取らなかった行の理由ごとの数で、originalTotalRowCount ＝ originalDataRowCount ＋ excludedRowCountsの合計。originalRowCountは変換後の表の行数（見出し1行とデータ行）で、convertedRowCountと同じ数になる。";

/**
 * v2: the first cell that is not blank begins like a note (`1)`, `(1)`, `注`, `※`, `*`, `資料`, `出典`, `備考`, `単位`), after the
 * full-width forms are made half-width (NFKC). A row before the header that does not is the title.
 */
const NOTE_START = /^(?:\d+\)|\(\d+\)|\(注|\(単位|注|※|\*|資料|出典|備考|単位)/u;

/** v2: why a row outside the header and the data is left out, from what it holds. */
function outsideRowReason(cells: readonly string[], place: "BEFORE_HEADER" | "BEFORE_DATA" | "AFTER_DATA"): string {
  const first = cells.find((text) => !isBlank(text));
  if (first === undefined) {
    return "BLANK";
  }
  if (NOTE_START.test(normalized(first))) {
    return "NOTE";
  }
  // A row between the header and the data, or after the data, that is not blank holds a note of the table (a unit, a source).
  return place === "BEFORE_HEADER" ? "TITLE" : "NOTE";
}

/** v2: the first section of a number format, without the parts that do not show digits (text in quotes, escapes, brackets, paddings). */
function digitPart(code: string): string {
  const first = code.split(";")[0] ?? "";
  return first
    .replace(/"[^"]*"/gu, "")
    .replace(/\\./gu, "")
    .replace(/[_*]./gu, "")
    .replace(/\[[^\]]*\]/gu, "");
}

/** v2: how a number format shows a number, and its number of decimals when it is fixed. */
export function displayOf(code: string): Readonly<{ kind: DisplayKind; decimals: number | null }> {
  const part = digitPart(code);
  if (/general/iu.test(part)) {
    return { kind: "GENERAL", decimals: null };
  }
  if (part.includes("@")) {
    return { kind: "TEXT", decimals: null };
  }
  if (/[eE][+-]/u.test(part)) {
    return { kind: "SCIENTIFIC", decimals: null };
  }
  if (/[yYmMdDhHsS]/u.test(part)) {
    return { kind: "DATE_TIME", decimals: null };
  }
  const fraction = /\.([0#?]+)/u.exec(part)?.[1];
  const decimals = fraction === undefined ? (/[0#?]/u.test(part) ? 0 : null) : /^0+$/u.test(fraction) ? fraction.length : null;
  if (decimals === null) {
    return { kind: /[0#?]/u.test(part) ? "VARIABLE" : "OTHER", decimals: null };
  }
  return { kind: part.includes("%") ? "PERCENT" : "FIXED", decimals };
}

function isBlank(text: string): boolean {
  return text.replace(/[\s\u3000]/gu, "") === "";
}

function normalized(text: string): string {
  return text.normalize("NFKC").trim();
}

/** A CSV as rows of cells, more leniently than the intake: the rows may differ in length. `null` when a quote is not closed. */
function parseRows(text: string): string[][] | null {
  const source = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let started = false;
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? "";
    started = true;
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"' && cell === "") {
      quoted = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      started = false;
    } else if (char !== "\r") {
      cell += char;
    }
  }
  if (quoted) {
    return null;
  }
  if (started) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function csvField(text: string): string {
  return /[",\r\n]/u.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function readGrid(spec: PreprocessSpec, bytes: Uint8Array): Outcome<Grid, PreprocessRefusal> {
  if (spec.input.format === "CSV") {
    const decoded = csvToText(bytes);
    if (!decoded.ok) {
      return fail({ code: "INPUT_UNREADABLE", cause: decoded.error.code });
    }
    const rows = parseRows(decoded.value.text);
    if (rows === null) {
      return fail({ code: "INPUT_UNREADABLE", cause: "MALFORMED_CSV" });
    }
    return succeed({
      cells: rows,
      stored: null,
      kinds: null,
      formats: null,
      merges: [],
      encoding: decoded.value.encoding,
      sheet: null,
      sheetNames: null,
      columnCount: widest(rows),
    });
  }
  const names = listXlsxSheets(bytes);
  const sheet = readXlsxSheet(bytes, spec.input.sheet ?? null);
  if (!names.ok || !sheet.ok) {
    return fail({ code: "INPUT_UNREADABLE", cause: names.ok ? (sheet.ok ? "XLSX_MALFORMED" : sheet.error.code) : names.error.code });
  }
  return succeed({
    cells: sheet.value.rows.map((row) => row.map((cell) => (cell === null ? "" : cell.kind === "number" ? numberText(cell.text) : cell.text))),
    stored: sheet.value.rows.map((row) => row.map((cell) => cell?.text ?? "")),
    kinds: sheet.value.rows.map((row) => row.map((cell) => cell?.kind ?? null)),
    formats: sheet.value.rows.some((row) => row.some((cell) => cell?.format !== undefined))
      ? sheet.value.rows.map((row) => row.map((cell) => cell?.format ?? null))
      : null,
    merges: sheet.value.merges,
    encoding: null,
    sheet: sheet.value.name,
    sheetNames: names.value,
    columnCount: widest(sheet.value.rows),
  });
}

/**
 * The text of the number that an xlsx cell stores, written the shortest way that gives the same double (`65.599999999999994`, which a
 * writer of the file put for 65.6, is `65.6`). The value does not change: the check compares `Number` of both. A text that is not a
 * finite number, or whose shortest form would be written with an exponent, is kept as it is stored.
 */
export function numberText(stored: string): string {
  const value = Number(stored);
  if (stored.trim() === "" || !Number.isFinite(value)) {
    return stored;
  }
  const text = String(value);
  return /e/iu.test(text) || Number(text) !== value ? stored : text;
}

/** The number of cells of the longest row (without spreading a long list into the arguments of a call). */
function widest(rows: readonly (readonly unknown[])[]): number {
  return rows.reduce((most, row) => Math.max(most, row.length), 0);
}

function specProblems(spec: PreprocessSpec): readonly string[] {
  const wrong: string[] = [];
  const headerRows = spec.header.rows;
  const ascending = headerRows.every((row, index) => index === 0 || row > (headerRows[index - 1] ?? 0));
  if (!ascending) {
    wrong.push("header.rows");
  }
  // The levels use some or all of the header rows, each once, top to bottom. A header row that no level uses (a row of the depth of a
  // heading, or a heading that every column has) does not go into the names; its cells are still in the record (`headerCells`).
  const levelRows = (spec.header.levels ?? []).flat();
  const levelsInOrder = levelRows.every((row, index) => headerRows.includes(row) && (index === 0 || row > (levelRows[index - 1] ?? 0)));
  if (!levelsInOrder) {
    wrong.push("header.levels");
  }
  if ((spec.header.fillRightRows ?? []).some((row) => !headerRows.includes(row))) {
    wrong.push("header.fillRightRows");
  }
  if (spec.data.fromRow <= Math.max(...headerRows)) {
    wrong.push("data.fromRow");
  }
  if (spec.data.toRow !== undefined && spec.data.toRow < spec.data.fromRow) {
    wrong.push("data.toRow");
  }
  const sources = spec.columns.map((column) => column.source);
  if (new Set(sources).size !== sources.length) {
    wrong.push("columns");
  }
  for (const rule of spec.data.exclude ?? []) {
    try {
      new RegExp(rule.pattern, "u");
    } catch {
      wrong.push("data.exclude");
    }
  }
  if (spec.input.format === "CSV" && spec.input.sheet !== undefined) {
    wrong.push("input.sheet");
  }
  return [...new Set(wrong)];
}

/** The cell whose text a header cell shows: the first cell of a merge, the nearest cell on the left in a row of `fillRightRows`, or itself. */
function headerSource(grid: Grid, fillRight: ReadonlySet<number>, row: number, column: number): Readonly<{ row: number; column: number }> {
  const merge = grid.merges.find((range) => row >= range.firstRow && row <= range.lastRow && column >= range.firstColumn && column <= range.lastColumn);
  if (merge !== undefined) {
    return { row: merge.firstRow, column: merge.firstColumn };
  }
  const cellText = (r: number, c: number): string => grid.cells[r - 1]?.[c - 1] ?? "";
  if (fillRight.has(row) && isBlank(cellText(row, column))) {
    for (let left = column - 1; left >= 1; left -= 1) {
      if (!isBlank(cellText(row, left))) {
        return { row, column: left };
      }
    }
  }
  return { row, column };
}

function countRanges<T extends { fromRow: number; toRow: number }>(ranges: T[], row: number, same: (last: T) => boolean, create: () => T): void {
  const last = ranges[ranges.length - 1];
  if (last !== undefined && last.toRow === row - 1 && same(last)) {
    last.toRow = row;
  } else {
    ranges.push(create());
  }
}

/** Makes the CSV and the record from the original and the specification, or says why it cannot. */
export function preprocessTable(spec: PreprocessSpec, input: Readonly<{ fileName: string; bytes: Uint8Array }>): Outcome<PreprocessResult, PreprocessRefusal> {
  const problems = specProblems(spec);
  if (problems.length > 0) {
    return fail({ code: "SPEC_INVALID", fields: problems });
  }
  const read = readGrid(spec, input.bytes);
  if (!read.ok) {
    return read;
  }
  const grid = read.value;
  const cellText = (row: number, column: number): string => grid.cells[row - 1]?.[column - 1] ?? "";
  const headerRows = spec.header.rows;
  const levels = spec.header.levels ?? headerRows.map((row) => [row]);
  const fillRight = new Set(spec.header.fillRightRows ?? []);
  const levelJoiner = spec.header.levelJoiner ?? "／";
  const markers = new Set((spec.missingMarkers ?? DEFAULT_MISSING_MARKERS).map((marker) => normalized(marker)));

  // The names of the columns, from the header cells as they are written.
  const columns = spec.columns.map((column, index) => {
    const headerCells = headerRows.map((row) => ({ row, text: cellText(row, column.source) }));
    const used = new Set<string>();
    const fragments: Fragment[] = [];
    const levelTexts = levels.map((levelRows) => {
      let text = "";
      for (const row of levelRows) {
        const from = headerSource(grid, fillRight, row, column.source);
        const key = `${String(from.row)}:${String(from.column)}`;
        const fragment = cellText(from.row, from.column);
        if (!used.has(key) && !isBlank(fragment)) {
          used.add(key);
          fragments.push({ row: from.row, column: from.column, text: fragment });
          text += fragment;
        }
      }
      return text;
    });
    const made = levelTexts.filter((text) => text !== "").join(levelJoiner);
    return {
      position: index + 1,
      source: column.source,
      sourceLetter: columnLetters(column.source),
      name: column.name ?? made,
      nameSource: column.name === undefined ? ("HEADER" as const) : ("SPEC" as const),
      headerCells,
      fragments,
    };
  });
  const unnamed = columns.filter((column) => isBlank(column.name)).map((column) => column.source);
  if (unnamed.length > 0) {
    return fail({ code: "HEADER_NAME_MISSING", columns: unnamed });
  }
  const byName = new Map<string, number[]>();
  for (const column of columns) {
    const key = normalized(column.name);
    byName.set(key, [...(byName.get(key) ?? []), column.source]);
  }
  const duplicated = [...byName.values()].filter((sources) => sources.length > 1).flat();
  if (duplicated.length > 0) {
    return fail({ code: "HEADER_DUPLICATE", columns: duplicated });
  }

  // The rows: each is taken or left, with the reason.
  const firstHeaderRow = headerRows[0] ?? 1;
  const headerSet = new Set(headerRows);
  const excludeRules = (spec.data.exclude ?? []).map((rule) => ({ ...rule, regex: new RegExp(rule.pattern, "u") }));
  const sources = spec.columns.map((column) => column.source);
  const kept: { firstCsvLine: number; fromRow: number; toRow: number }[] = [];
  const excluded: { fromRow: number; toRow: number; reason: string }[] = [];
  const excludedText: { row: number; reason: string; cells: string[] }[] = [];
  const keptRows: number[] = [];
  const rowCount = grid.cells.length;
  const v2 = spec.procedureId === "table-flatten-v2";
  for (let row = 1; row <= rowCount; row += 1) {
    const cells = grid.cells[row - 1] ?? [];
    let reason: string | null = null;
    if (row < firstHeaderRow) {
      reason = v2 ? outsideRowReason(cells, "BEFORE_HEADER") : "BEFORE_HEADER";
    } else if (headerSet.has(row)) {
      reason = "HEADER";
    } else if (row < spec.data.fromRow) {
      reason = v2 ? outsideRowReason(cells, "BEFORE_DATA") : "BEFORE_DATA";
    } else if (spec.data.toRow !== undefined && row > spec.data.toRow) {
      reason = v2 ? outsideRowReason(cells, "AFTER_DATA") : "AFTER_DATA";
    } else {
      const rule = excludeRules.find((candidate) => candidate.regex.test(cellText(row, candidate.column)));
      if (rule !== undefined) {
        reason = rule.reason;
      } else if (cells.every((text) => isBlank(text))) {
        reason = "BLANK";
      } else if (sources.every((source) => isBlank(cellText(row, source)))) {
        reason = "NO_VALUE_IN_KEPT_COLUMNS";
      }
    }
    if (reason === null) {
      keptRows.push(row);
      const line = keptRows.length + 1;
      countRanges(kept, row, (last) => last.firstCsvLine + (last.toRow - last.fromRow) + 1 === line, () => ({ firstCsvLine: line, fromRow: row, toRow: row }));
    } else {
      const why = reason;
      countRanges(excluded, row, (last) => last.reason === why, () => ({ fromRow: row, toRow: row, reason: why }));
      const written = cells.filter((text) => !isBlank(text));
      // v1 records a row left out before the header or the data even when it holds nothing (the records of 2026-12-06 were made so, and
      // v1 keeps making the same bytes). v2 calls such a row BLANK, and records the text of a title, a note or a rule only.
      if (!["HEADER", "BLANK", "NO_VALUE_IN_KEPT_COLUMNS"].includes(why) && (!v2 || written.length > 0) && excludedText.length < 100) {
        excludedText.push({ row, reason: why, cells: written });
      }
    }
  }
  if (keptRows.length === 0) {
    return fail({ code: "NO_DATA_ROWS" });
  }

  // The CSV: the names, then the cells of the kept rows as they are.
  const lines = [columns.map((column) => csvField(column.name)).join(",")];
  for (const row of keptRows) {
    lines.push(sources.map((source) => csvField(cellText(row, source))).join(","));
  }
  const csvText = `${lines.join("\n")}\n`;
  const csvBytes = new TextEncoder().encode(csvText);

  // Read the CSV again as rows, and compare every cell with the cell of the original that it comes from.
  const reread = parseRows(csvText) ?? [];
  let cellsCompared = 0;
  let cellMismatches = 0;
  let firstMismatchRow: number | undefined;
  const headerBack = reread[0] ?? [];
  columns.forEach((column, index) => {
    cellsCompared += 1;
    if (headerBack[index] !== column.name) {
      cellMismatches += 1;
    }
  });
  keptRows.forEach((row, index) => {
    const back = reread[index + 1] ?? [];
    if (back.length !== sources.length) {
      cellMismatches += 1;
      firstMismatchRow ??= row;
    }
    sources.forEach((source, position) => {
      cellsCompared += 1;
      const stored = grid.stored?.[row - 1]?.[source - 1];
      // The text is the text of the original cell; for an xlsx number written the shortest way, the number is the same double.
      const sameValue = stored === undefined || stored === back[position] || (grid.kinds?.[row - 1]?.[source - 1] === "number" && Number(stored) === Number(back[position]));
      if (back[position] !== cellText(row, source) || !sameValue) {
        cellMismatches += 1;
        firstMismatchRow ??= row;
      }
    });
  });
  if (reread.length !== keptRows.length + 1 || cellMismatches > 0) {
    return fail({ code: "CELL_MISMATCH", ...(firstMismatchRow === undefined ? {} : { row: firstMismatchRow }) });
  }
  const table = inspectCsvTable(csvText);
  if (!table.ok) {
    return fail({ code: "CSV_NOT_TAKEN_IN", cause: table.error.code });
  }
  if (table.value.recordCount !== keptRows.length + 1 || table.value.columnCount !== sources.length) {
    return fail({ code: "CSV_NOT_TAKEN_IN", cause: "ROW_OR_COLUMN_COUNT" });
  }

  // What each column holds: numbers, blanks, marks of missing values, other text (counted; nothing is changed).
  const statsOf = (source: number): ColumnStats => {
    let numberCells = 0;
    let blankCells = 0;
    let otherTextCells = 0;
    let numberTextShortened = 0;
    const missingMarkerCells: Record<string, number> = {};
    const storedKinds: Record<string, number> = {};
    for (const row of keptRows) {
      const text = cellText(row, source);
      const stored = grid.stored?.[row - 1]?.[source - 1];
      if (stored !== undefined && stored !== text) {
        numberTextShortened += 1;
      }
      const kind = grid.kinds?.[row - 1]?.[source - 1] ?? "blank";
      storedKinds[kind] = (storedKinds[kind] ?? 0) + 1;
      if (isBlank(text)) {
        blankCells += 1;
      } else if (markers.has(normalized(text))) {
        // Counted under the text of the cell as it is written (an ASCII `-` and a full-width `－` are counted apart).
        missingMarkerCells[text] = (missingMarkerCells[text] ?? 0) + 1;
      } else if (csvCellNumber(text) !== null) {
        numberCells += 1;
      } else {
        otherTextCells += 1;
      }
    }
    return {
      numberCells,
      blankCells,
      missingMarkerCells,
      otherTextCells,
      storedKinds: grid.kinds === null ? null : storedKinds,
      numberTextShortened: grid.stored === null ? null : numberTextShortened,
      ...(v2 ? { display: displayStatsOf(source) } : {}),
    };
  };

  // v2: the formats that the number cells of a column are shown with, and the CSV text against the digits of a fixed display.
  const displayStatsOf = (source: number): ColumnDisplay | null => {
    if (grid.formats === null) {
      return null;
    }
    const byCode = new Map<string, { code: string; kind: DisplayKind; decimals: number | null; cells: number }>();
    let fixedCells = 0;
    let sameAsDisplay = 0;
    let fewerDecimalsThanDisplay = 0;
    let finerThanDisplay = 0;
    const fewerExamples: DisplayExample[] = [];
    const finerExamples: DisplayExample[] = [];
    for (const row of keptRows) {
      const code = grid.formats[row - 1]?.[source - 1];
      if (code === null || code === undefined || grid.kinds?.[row - 1]?.[source - 1] !== "number") {
        continue;
      }
      const shown = displayOf(code);
      const entry = byCode.get(code) ?? { code, kind: shown.kind, decimals: shown.decimals, cells: 0 };
      entry.cells += 1;
      byCode.set(code, entry);
      const value = Number(grid.stored?.[row - 1]?.[source - 1] ?? "");
      if (shown.kind !== "FIXED" || shown.decimals === null || !Number.isFinite(value)) {
        continue;
      }
      fixedCells += 1;
      const csvText = cellText(row, source);
      const displayed = value.toFixed(shown.decimals);
      if (Number(displayed) !== value) {
        finerThanDisplay += 1;
        if (finerExamples.length < 3) {
          finerExamples.push({ row, csvText, displayed });
        }
      } else if (csvText === displayed) {
        sameAsDisplay += 1;
      } else {
        fewerDecimalsThanDisplay += 1;
        if (fewerExamples.length < 3) {
          fewerExamples.push({ row, csvText, displayed });
        }
      }
    }
    return {
      formats: [...byCode.values()].sort((first, second) => second.cells - first.cells || (first.code < second.code ? -1 : 1)),
      fixedDecimals: {
        cells: fixedCells,
        sameAsDisplay,
        fewerDecimalsThanDisplay,
        finerThanDisplay,
        examples: { fewerDecimalsThanDisplay: fewerExamples, finerThanDisplay: finerExamples },
      },
    };
  };
  const keptSources = new Set(sources);
  const droppedColumns: PreprocessRecord["droppedColumns"][number][] = [];
  for (let source = 1; source <= grid.columnCount; source += 1) {
    if (!keptSources.has(source)) {
      droppedColumns.push({
        source,
        sourceLetter: columnLetters(source),
        headerCells: headerRows.map((row) => ({ row, text: cellText(row, source) })),
        nonBlankDataCells: keptRows.filter((row) => !isBlank(cellText(row, source))).length,
      });
    }
  }

  // v2: the rows of the original apart. Every row of the original is either a data row or a row left out for one reason.
  const excludedByReason: Record<string, number> = {};
  for (const range of excluded) {
    excludedByReason[range.reason] = (excludedByReason[range.reason] ?? 0) + (range.toRow - range.fromRow + 1);
  }
  const rowCounts: RowCounts = { total: rowCount, data: keptRows.length, excluded: excludedByReason };

  const record: PreprocessRecord = {
    procedureId: spec.procedureId,
    rules: v2 ? RULES_V2 : RULES,
    spec,
    input: {
      fileName: input.fileName,
      sha256: sha256Hex(input.bytes),
      byteLength: input.bytes.byteLength,
      format: spec.input.format,
      encoding: grid.encoding,
      sheet: grid.sheet,
      sheetNames: grid.sheetNames,
      rowCount,
      columnCount: grid.columnCount,
    },
    output: {
      fileName: basename(spec.output.csvFile),
      sha256: sha256Hex(csvBytes),
      byteLength: csvBytes.byteLength,
      encoding: "UTF-8",
      lineEnding: "LF",
      recordCount: table.value.recordCount,
      dataRowCount: keptRows.length,
      columnCount: sources.length,
    },
    header: {
      rows: headerRows,
      levels,
      fillRightRows: [...fillRight],
      levelJoiner,
      merges: grid.merges
        .filter((merge) => merge.firstRow <= Math.max(...headerRows) && merge.lastRow >= firstHeaderRow)
        .map((merge) => `${columnLetters(merge.firstColumn)}${String(merge.firstRow)}:${columnLetters(merge.lastColumn)}${String(merge.lastRow)}`),
    },
    columns: columns.map((column) => ({ ...column, stats: statsOf(column.source) })),
    droppedColumns,
    rows: {
      kept,
      excluded,
      excludedText,
      keptCount: keptRows.length,
      excludedCount: rowCount - keptRows.length,
      ...(v2 ? { counts: rowCounts } : {}),
    },
    intake: v2
      ? {
          originalRowCount: keptRows.length + 1,
          countingRule: COUNTING_RULE_V2,
          originalTotalRowCount: rowCounts.total,
          originalDataRowCount: rowCounts.data,
          excludedRowCounts: rowCounts.excluded,
        }
      : { originalRowCount: keptRows.length + 1, countingRule: COUNTING_RULE },
    checks: {
      cellsCompared,
      cellMismatches,
      csvTable: {
        recordCount: table.value.recordCount,
        columnCount: table.value.columnCount,
        blankCellCount: table.value.blankCellCount,
        duplicateRowCount: table.value.duplicateRowCount,
      },
    },
  };
  const recordBytes = new TextEncoder().encode(`${JSON.stringify(record, null, 2)}\n`);
  return succeed({ csvText, csvBytes, record, recordBytes });
}
