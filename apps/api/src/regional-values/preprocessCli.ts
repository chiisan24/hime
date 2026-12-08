import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, resolve } from "node:path";

import { sha256Hex } from "@ehime-vote-navigator/domain";

import type { RegionalValuesCliIo } from "./cli.js";
import { parseArgs } from "./draftCli.js";
import { PreprocessSpecSchema, preprocessTable } from "./intake/preprocessTable.js";
import type { PreprocessRefusal, PreprocessResult, PreprocessSpec } from "./intake/preprocessTable.js";

/**
 * `real preprocess table --spec <spec.json>` and `real preprocess verify --spec <spec.json>`: the preprocessing of a published table
 * (`preprocessTable`) into the CSV that `real intake csv` takes in, and the check that the CSV and the record that are on the disk are
 * what the original and the specification give again. The original, the CSV and the record have to be under `data/real/` (which git
 * does not track), so that real data is never written where it would be committed. A file that is already there is never overwritten.
 * Like the other `real` commands, it prints codes, SHA-256 and numbers, never a path or a value of a file.
 */

export type PreprocessCommandOptions = Readonly<{ io: RegionalValuesCliIo; workspaceRoot: string }>;

export const PREPROCESS_USAGE_LINES: readonly string[] = [
  "       npm run regional-values -- real preprocess table --spec <spec.json>",
  "       npm run regional-values -- real preprocess verify --spec <spec.json>",
  "  preprocess makes the CSV for intake csv from a table whose header has several rows (xlsx or CSV); the files have to be under data/real/",
];

const MAX_READ_BYTES = 64 * 1024 * 1024;
const MAX_SPEC_BYTES = 1024 * 1024;
const REAL_DATA_PREFIX = "data/real/";

async function readBytes(path: string, limit: number): Promise<Uint8Array | null> {
  try {
    const info = await stat(path);
    if (!info.isFile() || info.size > limit) {
      return null;
    }
    return new Uint8Array(await readFile(path));
  } catch {
    return null;
  }
}

/** The absolute path of a path of the specification, when it is a relative path under `data/real/` with no `..`; `null` otherwise. */
export function realDataPath(workspaceRoot: string, path: string): string | null {
  const posix = path.replaceAll("\\", "/");
  if (isAbsolute(path) || !posix.startsWith(REAL_DATA_PREFIX) || posix.split("/").some((part) => part === ".." || part === "." || part === "")) {
    return null;
  }
  return resolve(workspaceRoot, posix);
}

type Loaded = Readonly<{ spec: PreprocessSpec; inputPath: string; csvPath: string; recordPath: string; result: PreprocessResult }>;

function refused(io: RegionalValuesCliIo, error: PreprocessRefusal): number {
  const parts = [`code=PREPROCESS_FAILED reason=${error.code}`];
  if (error.fields !== undefined && error.fields.length > 0) {
    parts.push(`fields=${error.fields.join(",")}`);
  }
  if (error.cause !== undefined) {
    parts.push(`cause=${error.cause}`);
  }
  if (error.columns !== undefined && error.columns.length > 0) {
    parts.push(`columns=${error.columns.join(",")}`);
  }
  if (error.row !== undefined) {
    parts.push(`row=${String(error.row)}`);
  }
  io.write(parts.join(" "));
  return 1;
}

/** Reads the specification and the original and makes the CSV and the record in memory. A number (the exit code) when it cannot. */
async function load(args: readonly string[], options: PreprocessCommandOptions): Promise<Loaded | number> {
  const { io } = options;
  const parsed = parseArgs(args, ["--spec"], []);
  const specPath = parsed?.values.get("--spec");
  if (parsed === null || parsed.positionals.length > 0 || specPath === undefined) {
    io.write("code=ARGUMENT_INVALID");
    return 1;
  }
  const specBytes = await readBytes(resolve(options.workspaceRoot, specPath), MAX_SPEC_BYTES);
  let raw: unknown = null;
  try {
    raw = specBytes === null ? null : (JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(specBytes)) as unknown);
  } catch {
    raw = null;
  }
  if (raw === null) {
    io.write("code=REQUEST_UNREADABLE");
    return 1;
  }
  const spec = PreprocessSpecSchema.safeParse(raw);
  if (!spec.success) {
    const fields = [...new Set(spec.error.issues.map((issue) => issue.path.slice(0, 2).map(String).join(".") || "spec"))];
    io.write(`code=REQUEST_INVALID fields=${fields.join(",")}`);
    return 1;
  }
  const inputPath = realDataPath(options.workspaceRoot, spec.data.input.file);
  const csvPath = realDataPath(options.workspaceRoot, spec.data.output.csvFile);
  const recordPath = realDataPath(options.workspaceRoot, spec.data.output.recordFile);
  if (inputPath === null || csvPath === null || recordPath === null || csvPath === recordPath || csvPath === inputPath || recordPath === inputPath) {
    const wrong = [
      ...(inputPath === null ? ["input.file"] : []),
      ...(csvPath === null || csvPath === recordPath || csvPath === inputPath ? ["output.csvFile"] : []),
      ...(recordPath === null || recordPath === inputPath ? ["output.recordFile"] : []),
    ];
    io.write(`code=REQUEST_INVALID fields=${[...new Set(wrong)].join(",")} cause=PATH_NOT_UNDER_DATA_REAL_OR_SAME`);
    return 1;
  }
  const bytes = await readBytes(inputPath, MAX_READ_BYTES);
  if (bytes === null) {
    io.write("code=FILE_UNREADABLE field=input.file");
    return 1;
  }
  const result = preprocessTable(spec.data, { fileName: basename(inputPath), bytes });
  if (!result.ok) {
    return refused(io, result.error);
  }
  return { spec: spec.data, inputPath, csvPath, recordPath, result: result.value };
}

type OnDisk = "MISSING" | "SAME" | "DIFFERENT";

async function compareOnDisk(path: string, expected: Uint8Array): Promise<OnDisk> {
  const present = await readBytes(path, MAX_READ_BYTES);
  if (present === null) {
    return "MISSING";
  }
  return sha256Hex(present) === sha256Hex(expected) ? "SAME" : "DIFFERENT";
}

function summary(loaded: Loaded): string {
  const { record } = loaded.result;
  return [
    `inputSha256=${record.input.sha256}`,
    `inputBytes=${String(record.input.byteLength)}`,
    `csvSha256=${record.output.sha256}`,
    `csvBytes=${String(record.output.byteLength)}`,
    `recordSha256=${sha256Hex(loaded.result.recordBytes)}`,
    `rows=${String(record.rows.keptCount)}`,
    `excludedRows=${String(record.rows.excludedCount)}`,
    `columns=${String(record.output.columnCount)}`,
    `droppedColumns=${String(record.droppedColumns.length)}`,
    `originalRowCount=${String(record.intake.originalRowCount)}`,
    `cellsCompared=${String(record.checks.cellsCompared)}`,
    `cellMismatches=${String(record.checks.cellMismatches)}`,
    `blankCells=${String(record.checks.csvTable.blankCellCount)}`,
    `duplicateRows=${String(record.checks.csvTable.duplicateRowCount)}`,
    `procedureId=${record.procedureId}`,
    ...v2Summary(record),
  ].join(" ");
}

/** v2: the rows of the original apart, and the number cells whose CSV text has fewer decimals than the display, or that the display rounds. */
function v2Summary(record: PreprocessResult["record"]): readonly string[] {
  const counts = record.rows.counts;
  if (counts === undefined) {
    return [];
  }
  let fewer = 0;
  let finer = 0;
  for (const column of record.columns) {
    fewer += column.stats.display?.fixedDecimals.fewerDecimalsThanDisplay ?? 0;
    finer += column.stats.display?.fixedDecimals.finerThanDisplay ?? 0;
  }
  const reasons = Object.entries(counts.excluded)
    .sort(([first], [second]) => (first < second ? -1 : 1))
    .map(([reason, count]) => `${reason}:${String(count)}`)
    .join(",");
  return [
    `totalRows=${String(counts.total)}`,
    `dataRows=${String(counts.data)}`,
    `excludedByReason=${reasons === "" ? "none" : reasons}`,
    `fewerDecimalsThanDisplay=${String(fewer)}`,
    `finerThanDisplay=${String(finer)}`,
  ];
}

async function preprocessCommand(args: readonly string[], options: PreprocessCommandOptions): Promise<number> {
  const loaded = await load(args, options);
  if (typeof loaded === "number") {
    return loaded;
  }
  const { io } = options;
  const csv = await compareOnDisk(loaded.csvPath, loaded.result.csvBytes);
  const record = await compareOnDisk(loaded.recordPath, loaded.result.recordBytes);
  if (csv === "DIFFERENT" || record === "DIFFERENT") {
    // Never overwrite: the person moves the old file away, or names a new one in the specification.
    io.write(`code=OUTPUT_DIFFERS csv=${csv} record=${record}`);
    return 1;
  }
  for (const [path, bytes, state] of [
    [loaded.csvPath, loaded.result.csvBytes, csv],
    [loaded.recordPath, loaded.result.recordBytes, record],
  ] as const) {
    if (state === "MISSING") {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes, { flag: "wx" });
    }
  }
  const status = csv === "SAME" && record === "SAME" ? "UNCHANGED" : "CREATED";
  io.write(`code=PREPROCESS_OK status=${status} ${summary(loaded)}`);
  return 0;
}

async function verifyCommand(args: readonly string[], options: PreprocessCommandOptions): Promise<number> {
  const loaded = await load(args, options);
  if (typeof loaded === "number") {
    return loaded;
  }
  const csv = await compareOnDisk(loaded.csvPath, loaded.result.csvBytes);
  const record = await compareOnDisk(loaded.recordPath, loaded.result.recordBytes);
  const same = csv === "SAME" && record === "SAME";
  options.io.write(`code=${same ? "PREPROCESS_VERIFIED" : "PREPROCESS_MISMATCH"} csv=${csv} record=${record} ${summary(loaded)}`);
  return same ? 0 : 1;
}

/** Runs `real preprocess <action>`. */
export async function runPreprocessCommand(action: string | undefined, args: readonly string[], options: PreprocessCommandOptions): Promise<number> {
  if (action === "table") {
    return preprocessCommand(args, options);
  }
  if (action === "verify") {
    return verifyCommand(args, options);
  }
  options.io.write("code=ARGUMENT_INVALID");
  return 1;
}
