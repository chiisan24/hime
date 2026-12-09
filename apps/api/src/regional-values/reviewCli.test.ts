import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { sha256Hex } from "@ehime-vote-navigator/domain";
import { afterEach, describe, expect, it } from "vitest";

import { createBuildWorkspace } from "../../../../tests/harness/regional-values/buildWorkspace.js";
import type { BuildWorkspace } from "../../../../tests/harness/regional-values/buildWorkspace.js";
import { FAST_OPERATIONS, FICTIONAL_CATALOG, FICTIONAL_LICENSE, FICTIONAL_TABLE, createIntakeWorld, failRenameTo } from "../../../../tests/harness/regional-values/intakeSupport.js";
import type { IntakeWorld } from "../../../../tests/harness/regional-values/intakeSupport.js";
import { encodeUtf8 } from "../../../../tests/harness/regional-values/shiftJis.js";
import { runRegionalValuesCli } from "./cli.js";
import type { RegionalValuesCliOptions } from "./cli.js";
import { datasetKeyOf } from "./intake/datasetLedger.js";
import { REVIEW_QUESTIONS } from "./reviewCli.js";
import { REAL_USAGE_LINES } from "./realCli.js";

// Every file, name and number is fictional (example.org, a fictional prefecture). The records are made in a temporary workspace where the
// command looks for `data/real/...`; nothing of the repository is read or written, and no real record is changed.

const FIXED_NOW = new Date("2026-11-20T01:00:00.000Z");
const KEY = datasetKeyOf(FICTIONAL_CATALOG);
const TABLE = encodeUtf8(FICTIONAL_TABLE);

let workspace: BuildWorkspace | undefined;
let world: IntakeWorld | undefined;

afterEach(async () => {
  await world?.remove();
  await workspace?.remove();
  workspace = undefined;
  world = undefined;
});

type Run = Readonly<{ exitCode: number; lines: string[]; asked: string[] }>;

type RunOptions = Readonly<{ answers?: readonly boolean[] | "none" | "throw"; seams?: RegionalValuesCliOptions["real"] }>;

async function run(argv: readonly string[], options: RunOptions = {}): Promise<Run> {
  if (workspace === undefined) {
    throw new Error("prepare the workspace first");
  }
  const lines: string[] = [];
  const asked: string[] = [];
  const answers = options.answers ?? [];
  const confirm =
    answers === "none"
      ? undefined
      : (question: string): Promise<boolean> => {
          asked.push(question);
          if (answers === "throw") {
            return Promise.reject(new Error("closed"));
          }
          return Promise.resolve(answers[asked.length - 1] === true);
        };
  const exitCode = await runRegionalValuesCli(["real", ...argv], {
    workspaceRoot: workspace.root,
    io: { write: (line) => lines.push(line), ...(confirm === undefined ? {} : { confirm }) },
    now: () => FIXED_NOW,
    logWriter: () => undefined,
    real: options.seams ?? { operations: FAST_OPERATIONS },
  });
  return { exitCode, lines, asked };
}

async function put(path: string, content: unknown): Promise<void> {
  if (workspace === undefined) {
    throw new Error("prepare the workspace first");
  }
  const absolute = join(workspace.root, ...path.split("/"));
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, typeof content === "string" ? content : JSON.stringify(content));
}

/** A workspace with one fictional data set and its source, taken in by the command as a person would. */
async function prepare(): Promise<IntakeWorld> {
  workspace = await createBuildWorkspace();
  world = await createIntakeWorld({ base: workspace.root });
  await put("inbox/shelters.csv", FICTIONAL_TABLE);
  await put("inbox/intake.json", {
    sourceId: "fictional-shelters",
    file: "inbox/shelters.csv",
    reference: { kind: "url", url: "https://example.org/dataset/shelters" },
    publisher: "架空県",
    publishedOn: "2026-07-27",
    retrievedAt: "2026-11-01T00:00:00Z",
    license: FICTIONAL_LICENSE,
    catalog: FICTIONAL_CATALOG,
    expectedOriginal: { sha256: sha256Hex(TABLE), byteLength: TABLE.byteLength },
    dataset: {
      title: "架空の避難所一覧",
      sourceUrl: "https://example.org/dataset/shelters",
      surveyDate: "2026-07-27",
      updatedOn: "2026-07-27",
      coverageArea: "架空県",
      themeIds: ["TRANSPORT"],
    },
  });
  const taken = await run(["intake", "csv", "--request", "inbox/intake.json"]);
  expect(taken.exitCode).toBe(0);
  return world;
}

const DECISIONS = {
  usage: { status: "CONFIRMED", checkedTarget: "https://example.org/license", evidence: "試験用ライセンスの本文で、公開と加工が認められていることを確かめた" },
  datasetNote: { hasSpecificNote: false, basis: "データセットのページと利用上の注意を読んだ" },
  transmission: { status: "UNKNOWN", evidence: "送る予定がまだない" },
  adoption: { status: "ADOPTED", reason: "架空の課題の根拠に使う" },
};

function requestOf(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    datasetKey: KEY,
    sources: [{ sourceId: "fictional-shelters", revision: "r1" }],
    reviewer: "reviewer-1",
    reviewedAt: "2026-11-20T09:30:00+09:00",
    decisions: DECISIONS,
    ...over,
  };
}

async function snapshot(current: IntakeWorld): Promise<Readonly<Record<string, string>>> {
  return { source: await current.readText(current.recordPath("sources/fictional-shelters/r1.json")), dataset: await current.readText(current.recordPath(`datasets/${KEY}.json`)) };
}

async function logFiles(): Promise<readonly string[]> {
  if (workspace === undefined) {
    return [];
  }
  try {
    return await readdir(join(workspace.root, "data", "real", "review-log", "regional-values", KEY));
  } catch {
    return [];
  }
}

function planOf(lines: readonly string[]): string {
  const found = /planSha256=([0-9a-f]{64})/u.exec(lines[lines.length - 1] ?? "");
  if (found?.[1] === undefined) {
    throw new Error(`no plan in ${lines.join(" | ")}`);
  }
  return found[1];
}

describe("real review template", () => {
  it("writes the request to fill in, with the data set, its sources and no decision, under data/real only, never over a file", async () => {
    await prepare();
    const out = "data/real/review-requests/shelters.json";
    expect((await run(["review", "template", "--dataset", KEY, "--out", out])).lines).toEqual([`code=REVIEW_TEMPLATE_WRITTEN datasetKey=${KEY} sources=1`]);
    const written = JSON.parse(await readFile(join(workspace?.root ?? "", ...out.split("/")), "utf8")) as unknown;
    expect(written).toEqual({ schemaVersion: 1, datasetKey: KEY, sources: [{ sourceId: "fictional-shelters", revision: "r1" }], reviewer: "", reviewedAt: "", decisions: {} });
    expect((await run(["review", "template", "--dataset", KEY, "--out", out])).lines).toEqual(["code=OUTPUT_EXISTS"]);
    expect((await run(["review", "template", "--dataset", KEY, "--out", "inbox/request.json"])).lines).toEqual(["code=REQUEST_INVALID fields=out cause=PATH_NOT_UNDER_DATA_REAL"]);
    expect((await run(["review", "template", "--dataset", "no-such-key", "--out", "data/real/review-requests/other.json"])).lines).toEqual(["code=REVIEW_FAILED reason=DATASET_NOT_FOUND"]);
    // The template as it is decides nothing: it is not even a request until a person writes who and when.
    const checked = await run(["review", "check", "--request", out]);
    expect(checked).toMatchObject({ exitCode: 1, lines: ["code=REQUEST_INVALID fields=reviewer,reviewedAt"] });
  });
});

describe("real review check", () => {
  it("shows each record, what changes in it and each decision, with the SHA-256 of the plan, and writes nothing", async () => {
    const current = await prepare();
    const before = await snapshot(current);
    await put("inbox/review.json", requestOf());
    const result = await run(["review", "check", "--request", "inbox/review.json"]);
    expect(result.exitCode).toBe(0);
    expect(result.lines[0]).toBe(`review datasetKey=${KEY} sources=1 reviewer="reviewer-1" reviewedAt=2026-11-20T09:30:00+09:00`);
    expect(result.lines[1]).toMatch(/^target kind=SOURCE id=fictional-shelters\/r1 before=[0-9a-f]{64} after=[0-9a-f]{64} changes=usage,datasetNote$/u);
    expect(result.lines[2]).toMatch(new RegExp(`^target kind=DATASET id=${KEY} before=[0-9a-f]{64} after=[0-9a-f]{64} changes=usage,datasetNote,adoption$`, "u"));
    expect(result.lines).toContain(`decision item=usage status=CONFIRMED checkedAt=2026-11-20 checkedTarget="https://example.org/license" evidence=${JSON.stringify(DECISIONS.usage.evidence)}`);
    expect(result.lines).toContain(`decision item=transmission status=UNKNOWN evidence="送る予定がまだない"`);
    expect(result.lines[result.lines.length - 1]).toMatch(/^code=REVIEW_PLAN_OK planSha256=[0-9a-f]{64} targets=2 permissive=usage,adoption$/u);
    expect(result.asked).toEqual([]);
    expect(await snapshot(current)).toEqual(before);
    expect(await logFiles()).toEqual([]);
  });

  it("gives the same plan for the same request and records, and another one when either changes", async () => {
    await prepare();
    await put("inbox/review.json", requestOf());
    const first = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    expect(planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines)).toBe(first);
    await put("inbox/review.json", requestOf({ reviewer: "reviewer-2" }));
    expect(planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines)).not.toBe(first);
  });

  it.each([
    ["no decision", { decisions: {} }, "code=REVIEW_FAILED reason=REVIEW_EMPTY"],
    ["an adoption without the terms of use confirmed and the note checked", { decisions: { adoption: DECISIONS.adoption } }, `code=REVIEW_FAILED reason=REVIEW_INVALID fields=usage,datasetNote targets=${KEY}`],
    ["a data set that is not in the ledger", { datasetKey: "no-such-key" }, "code=REVIEW_FAILED reason=DATASET_NOT_FOUND"],
    ["a source that is not the data set's", { sources: [{ sourceId: "fictional-shelters", revision: "r1" }, { sourceId: "other", revision: "r1" }] }, "code=REVIEW_FAILED reason=SOURCES_MISMATCH targets=fictional-shelters"],
    ["a revision that is not there", { sources: [{ sourceId: "fictional-shelters", revision: "r2" }] }, "code=REVIEW_FAILED reason=SOURCE_NOT_FOUND targets=fictional-shelters/r2"],
    ["a time of review in the future", { reviewedAt: "2026-11-21T00:00:00Z" }, "code=REVIEW_FAILED reason=REVIEWED_AT_IN_FUTURE"],
    ["a note without its summary", { decisions: { datasetNote: { hasSpecificNote: true, basis: "読んだ" } } }, "code=REVIEW_FAILED reason=REVIEW_INVALID fields=datasetNote targets=fictional-shelters/r1"],
  ])("refuses %s, and writes nothing", async (_label, over, line) => {
    const current = await prepare();
    const before = await snapshot(current);
    await put("inbox/review.json", requestOf(over));
    expect(await run(["review", "check", "--request", "inbox/review.json"])).toMatchObject({ exitCode: 1, lines: [line] });
    expect(await snapshot(current)).toEqual(before);
  });

  it.each([
    ["a decision without its reason", { decisions: { transmission: { status: "ALLOWED" } } }, "code=REQUEST_INVALID fields=decisions.transmission"],
    ["a status that is not one of the contract", { decisions: { usage: { ...DECISIONS.usage, status: "OK" } } }, "code=REQUEST_INVALID fields=decisions.usage"],
    ["a key that is not of the request", { extra: true }, "code=REQUEST_INVALID fields=request"],
    ["a time without its zone", { reviewedAt: "2026-11-20T09:30:00" }, "code=REQUEST_INVALID fields=reviewedAt"],
  ])("refuses a request with %s before reading any record", async (_label, over, line) => {
    await prepare();
    await put("inbox/review.json", requestOf(over));
    expect(await run(["review", "check", "--request", "inbox/review.json"])).toMatchObject({ exitCode: 1, lines: [line] });
  });

  it("leaves the record of the source as it is when only the adoption is decided", async () => {
    await prepare();
    await put("inbox/review.json", requestOf({ decisions: { usage: DECISIONS.usage, datasetNote: DECISIONS.datasetNote } }));
    const first = await run(["review", "check", "--request", "inbox/review.json"]);
    expect((await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", planOf(first.lines), "--registrar", "registrar-1"], { answers: [true, true, true] })).exitCode).toBe(0);
    await put("inbox/adopt.json", requestOf({ decisions: { adoption: DECISIONS.adoption } }));
    const result = await run(["review", "check", "--request", "inbox/adopt.json"]);
    expect(result.exitCode).toBe(0);
    expect(result.lines[1]).toMatch(/^target kind=SOURCE id=fictional-shelters\/r1 .* changes=none$/u);
    expect(result.lines[2]).toMatch(/ changes=adoption$/u);
  });
});

describe("real review record", () => {
  it("writes the same decisions to the source and to the ledger after the person says yes, and keeps the registration", async () => {
    const current = await prepare();
    await put("inbox/review.json", requestOf());
    const plan = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    const result = await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers: [true, true, true] });
    expect(result.exitCode).toBe(0);
    expect(result.asked).toEqual([REVIEW_QUESTIONS.matches, REVIEW_QUESTIONS.permissive(["usage", "adoption"]), REVIEW_QUESTIONS.write]);
    expect(result.lines[result.lines.length - 1]).toMatch(new RegExp(`^code=REVIEW_RECORDED registrationId=20261120T010000Z-${plan.slice(0, 12)} datasetKey=${KEY} targets=2 logSha256=[0-9a-f]{64}$`, "u"));

    const source = (await current.readJson(current.recordPath("sources/fictional-shelters/r1.json"))) as Record<string, unknown>;
    const dataset = (await current.readJson(current.recordPath(`datasets/${KEY}.json`))) as Record<string, unknown>;
    expect(source.usage).toEqual({ status: "CONFIRMED", checkedAt: "2026-11-20", checkedTarget: "https://example.org/license", evidence: DECISIONS.usage.evidence });
    expect(source.datasetNote).toEqual({ hasSpecificNote: false, checkedBy: "reviewer-1", checkedAt: "2026-11-20T09:30:00+09:00" });
    expect(source.transmission).toEqual({ status: "UNKNOWN" });
    expect(dataset.usage).toEqual(source.usage);
    expect(dataset.datasetNote).toEqual(source.datasetNote);
    expect(dataset.transmission).toEqual(source.transmission);
    expect(dataset.adoption).toEqual({ status: "ADOPTED", decidedBy: "reviewer-1", decidedAt: "2026-11-20T09:30:00+09:00", reason: DECISIONS.adoption.reason });

    const logs = await logFiles();
    expect(logs).toEqual([`20261120T010000Z-${plan.slice(0, 12)}.json`]);
    const entry = JSON.parse(await readFile(join(workspace?.root ?? "", "data", "real", "review-log", "regional-values", KEY, logs[0] ?? ""), "utf8")) as Record<string, unknown>;
    expect(entry).toMatchObject({ schemaVersion: 1, registrar: "registrar-1", planSha256: plan, registeredAt: "2026-11-20T01:00:00.000Z", request: requestOf() });
    expect((entry.targets as readonly Record<string, unknown>[]).map((target) => target.relativePath)).toEqual(["sources/fictional-shelters/r1.json", `datasets/${KEY}.json`]);
    expect(entry.confirmations).toEqual(result.asked);

    expect(await run(["review", "status"])).toMatchObject({ exitCode: 0, lines: [expect.stringMatching(/consistent=true registrations=1 last=/u), "source sourceId=fictional-shelters revision=r1 usage=MATCH note=MATCH transmission=MATCH", "code=REVIEW_STATUS_OK datasets=1"] });
    // The same request again changes nothing.
    expect((await run(["review", "check", "--request", "inbox/review.json"])).lines).toEqual(["code=REVIEW_FAILED reason=REVIEW_NO_CHANGE"]);
  });

  it.each([
    ["a no to the first question", [false] as readonly boolean[]],
    ["a no to the question about the decisions that make the data usable", [true, false]],
    ["a no to the last question", [true, true, false]],
  ])("writes nothing on %s", async (_label, answers) => {
    const current = await prepare();
    const before = await snapshot(current);
    await put("inbox/review.json", requestOf());
    const plan = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    const result = await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers });
    expect(result.exitCode).toBe(1);
    expect(result.lines[result.lines.length - 1]).toBe("code=REVIEW_CANCELLED");
    expect(await snapshot(current)).toEqual(before);
    expect(await logFiles()).toEqual([]);
  });

  it.each([["no way to ask", "none" as const], ["an input that fails", "throw" as const]])("writes nothing with %s", async (_label, answers) => {
    const current = await prepare();
    const before = await snapshot(current);
    await put("inbox/review.json", requestOf());
    const plan = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    const result = await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers });
    expect(result.lines[result.lines.length - 1]).toBe("code=REVIEW_CANCELLED");
    expect(await snapshot(current)).toEqual(before);
  });

  it("refuses a plan that is not the one that was checked: a request or a record that changed after the check", async () => {
    const current = await prepare();
    await put("inbox/review.json", requestOf());
    const plan = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    await put("inbox/review.json", requestOf({ decisions: { ...DECISIONS, adoption: { status: "REJECTED", reason: "別の理由" } } }));
    const changedRequest = await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers: [true, true, true] });
    expect(changedRequest.lines).toEqual([expect.stringMatching(/^code=REVIEW_FAILED reason=PLAN_CHANGED planSha256=[0-9a-f]{64}$/u)]);
    expect(changedRequest.asked).toEqual([]);

    await put("inbox/review.json", requestOf());
    const record = (await current.readJson(current.recordPath(`datasets/${KEY}.json`))) as Record<string, unknown>;
    await current.putRecord(`datasets/${KEY}.json`, { ...record, title: "架空の避難所一覧（改）" });
    const changedRecord = await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers: [true, true, true] });
    expect(changedRecord.lines).toEqual([expect.stringMatching(/^code=REVIEW_FAILED reason=PLAN_CHANGED /u)]);
    expect(await logFiles()).toEqual([]);
  });

  it.each([
    ["no plan", ["review", "record", "--request", "inbox/review.json", "--registrar", "registrar-1"]],
    ["a plan that is not a SHA-256", ["review", "record", "--request", "inbox/review.json", "--plan-sha256", "abc", "--registrar", "registrar-1"]],
    ["no registrar", ["review", "record", "--request", "inbox/review.json", "--plan-sha256", "0".repeat(64)]],
  ])("refuses a call with %s", async (_label, argv) => {
    await prepare();
    await put("inbox/review.json", requestOf());
    expect((await run(argv)).lines).toEqual(["code=ARGUMENT_INVALID"]);
  });

  it("puts back the record of the source when the write of the ledger fails, and keeps no registration", async () => {
    const current = await prepare();
    const before = await snapshot(current);
    await put("inbox/review.json", requestOf());
    const plan = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    const seams = { operations: { ...FAST_OPERATIONS, ...failRenameTo((path) => path.includes("datasets")) } };
    const result = await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers: [true, true, true], seams });
    expect(result.exitCode).toBe(1);
    expect(result.lines[result.lines.length - 1]).toBe(`code=REVIEW_FAILED reason=WRITE_FAILED targets=${KEY}`);
    expect(await snapshot(current)).toEqual(before);
    expect(await logFiles()).toEqual([]);
  });

  it("puts back both records when the registration cannot be kept", async () => {
    const current = await prepare();
    const before = await snapshot(current);
    await put("inbox/review.json", requestOf());
    const plan = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    // A file where the directory of the registrations of this data set has to be.
    await put(`data/real/review-log/regional-values/${KEY}`, "not a directory");
    const result = await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers: [true, true, true] });
    expect(result.lines[result.lines.length - 1]).toBe(`code=REVIEW_FAILED reason=LOG_WRITE_FAILED targets=${KEY}`);
    expect(await snapshot(current)).toEqual(before);
  });
});

describe("real review status", () => {
  it("reports a source whose decisions are not the ledger's, and a data set that is not there", async () => {
    const current = await prepare();
    await put("inbox/review.json", requestOf());
    const plan = planOf((await run(["review", "check", "--request", "inbox/review.json"])).lines);
    expect((await run(["review", "record", "--request", "inbox/review.json", "--plan-sha256", plan, "--registrar", "registrar-1"], { answers: [true, true, true] })).exitCode).toBe(0);
    // A person edits the record of the source by hand: the ledger no longer agrees with it.
    const source = (await current.readJson(current.recordPath("sources/fictional-shelters/r1.json"))) as Record<string, unknown>;
    await current.putRecord("sources/fictional-shelters/r1.json", { ...source, transmission: { status: "DENIED", checkedBy: "someone", checkedAt: "2026-11-20T00:00:00Z", evidence: "手で書いた" } });
    const result = await run(["review", "status"]);
    expect(result.exitCode).toBe(1);
    expect(result.lines).toContain("source sourceId=fictional-shelters revision=r1 usage=MATCH note=MATCH transmission=MISMATCH");
    expect(result.lines[result.lines.length - 1]).toBe("code=REVIEW_STATUS_MISMATCH datasets=1 mismatched=1");
    expect((await run(["review", "status", "--dataset", "no-such-key"])).lines).toEqual(["code=REVIEW_FAILED reason=DATASET_NOT_FOUND"]);
  });

  it("is listed in the usage of the real commands", () => {
    expect(REAL_USAGE_LINES.some((line) => line.includes("real review record --request <request.json> --plan-sha256 <hex> --registrar <id>"))).toBe(true);
  });

  it("refuses an action that is not one of review", async () => {
    await prepare();
    const result = await run(["review", "approve"]);
    expect(result.exitCode).toBe(1);
    expect(result.lines[result.lines.length - 1]).toBe("code=ARGUMENT_INVALID");
  });
});
