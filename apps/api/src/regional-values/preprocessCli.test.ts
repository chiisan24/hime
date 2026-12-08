import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runRealCommand } from "./realCli.js";

const CSV = ["表題,,", ",人口,世帯", ",人,世帯", "38201 松山市,500,-", "38202 今治市,…,120", ""].join("\n");

const SPEC = {
  procedureId: "table-flatten-v1",
  input: { file: "data/real/open-data/test/table.csv", format: "CSV" },
  output: { csvFile: "data/real/open-data/test/converted/table-flat.csv", recordFile: "data/real/open-data/test/converted/table-flat.preprocess.json" },
  header: { rows: [2, 3] },
  columns: [{ source: 1, name: "地域" }, { source: 2 }, { source: 3 }],
  data: { fromRow: 4 },
};

let root = "";
let lines: string[] = [];

async function run(...argv: string[]): Promise<number> {
  lines = [];
  return runRealCommand(["real", ...argv], {
    workspaceRoot: root,
    io: {
      write: (line: string) => {
        lines.push(line);
      },
      confirm: () => Promise.resolve(false),
    },
  });
}

async function writeSpec(spec: unknown): Promise<void> {
  await writeFile(join(root, "spec.json"), JSON.stringify(spec), "utf8");
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "rv-preprocess-"));
  await mkdir(join(root, "data/real/open-data/test"), { recursive: true });
  await writeFile(join(root, SPEC.input.file), CSV, "utf8");
  await writeSpec(SPEC);
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("real preprocess", () => {
  it("writes the CSV and the record, says UNCHANGED the second time, and verifies them", async () => {
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(0);
    expect(lines).toEqual([expect.stringMatching(/^code=PREPROCESS_OK status=CREATED inputSha256=[0-9a-f]{64} .* rows=2 excludedRows=3 columns=3 .*originalRowCount=3 .*cellMismatches=0/u)]);
    expect(await readFile(join(root, SPEC.output.csvFile), "utf8")).toBe("地域,人口／人,世帯／世帯\n38201 松山市,500,-\n38202 今治市,…,120\n");
    const record = JSON.parse(await readFile(join(root, SPEC.output.recordFile), "utf8")) as { procedureId: string; intake: { originalRowCount: number } };
    expect(record.procedureId).toBe("table-flatten-v1");
    expect(record.intake.originalRowCount).toBe(3);

    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(0);
    expect(lines[0]).toMatch(/^code=PREPROCESS_OK status=UNCHANGED /u);
    expect(await run("preprocess", "verify", "--spec", "spec.json")).toBe(0);
    expect(lines[0]).toMatch(/^code=PREPROCESS_VERIFIED csv=SAME record=SAME /u);
  });

  it("makes a v2 record next to the v1 one from the same CSV, and prints the rows of the original apart", async () => {
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(0);
    const recordFile = "data/real/open-data/test/converted/table-flat.v2.preprocess.json";
    await writeSpec({ ...SPEC, procedureId: "table-flatten-v2", output: { ...SPEC.output, recordFile } });
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(0);
    // The CSV is the one that v1 wrote (it is not written again); only the record is new.
    expect(lines).toEqual([
      expect.stringMatching(
        /^code=PREPROCESS_OK status=CREATED .* procedureId=table-flatten-v2 totalRows=5 dataRows=2 excludedByReason=HEADER:2,TITLE:1 fewerDecimalsThanDisplay=0 finerThanDisplay=0$/u,
      ),
    ]);
    const record = JSON.parse(await readFile(join(root, recordFile), "utf8")) as { intake: Record<string, unknown> };
    expect(record.intake).toMatchObject({ originalRowCount: 3, originalTotalRowCount: 5, originalDataRowCount: 2, excludedRowCounts: { TITLE: 1, HEADER: 2 } });
    expect(await run("preprocess", "verify", "--spec", "spec.json")).toBe(0);
    expect(lines[0]).toMatch(/^code=PREPROCESS_VERIFIED csv=SAME record=SAME .* procedureId=table-flatten-v2 /u);
  });

  it("finds a CSV that was changed after it was written, and never overwrites it", async () => {
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(0);
    await writeFile(join(root, SPEC.output.csvFile), "地域,人口／人,世帯／世帯\n38201 松山市,0,0\n", "utf8");
    expect(await run("preprocess", "verify", "--spec", "spec.json")).toBe(1);
    expect(lines[0]).toMatch(/^code=PREPROCESS_MISMATCH csv=DIFFERENT record=SAME /u);
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(1);
    expect(lines).toEqual(["code=OUTPUT_DIFFERS csv=DIFFERENT record=SAME"]);
    expect(await readFile(join(root, SPEC.output.csvFile), "utf8")).toBe("地域,人口／人,世帯／世帯\n38201 松山市,0,0\n");
  });

  it("refuses files outside data/real, a missing specification, and a specification that is not one", async () => {
    await writeSpec({ ...SPEC, output: { ...SPEC.output, csvFile: "apps/table-flat.csv" } });
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(1);
    expect(lines).toEqual(["code=REQUEST_INVALID fields=output.csvFile cause=PATH_NOT_UNDER_DATA_REAL_OR_SAME"]);
    await writeSpec({ ...SPEC, input: { ...SPEC.input, file: "data/real/../secret.csv" } });
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(1);
    expect(lines).toEqual(["code=REQUEST_INVALID fields=input.file cause=PATH_NOT_UNDER_DATA_REAL_OR_SAME"]);
    await writeSpec({ ...SPEC, extra: true });
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(1);
    expect(lines).toEqual(["code=REQUEST_INVALID fields=spec"]);
    expect(await run("preprocess", "table", "--spec", "missing.json")).toBe(1);
    expect(lines).toEqual(["code=REQUEST_UNREADABLE"]);
    expect(await run("preprocess", "table")).toBe(1);
    expect(lines).toEqual(["code=ARGUMENT_INVALID"]);
  });

  it("says why a table cannot be made, with codes and numbers only", async () => {
    await writeSpec({ ...SPEC, columns: [{ source: 1 }, { source: 2 }] });
    expect(await run("preprocess", "table", "--spec", "spec.json")).toBe(1);
    expect(lines).toEqual(["code=PREPROCESS_FAILED reason=HEADER_NAME_MISSING columns=1"]);
  });
});
