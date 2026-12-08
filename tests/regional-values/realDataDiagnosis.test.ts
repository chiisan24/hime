import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { THEME_IDS } from "@ehime-vote-navigator/contracts";
import type { RealFact } from "@ehime-vote-navigator/contracts";
import { afterEach, describe, expect, it } from "vitest";

import { runRegionalValuesCli } from "../../apps/api/src/regional-values/cli.js";
import { DraftRequestSchema } from "../../apps/api/src/regional-values/draft/request.js";
import { readRealFacts } from "../../apps/api/src/regional-values/intake/factValue.js";
import type { RegionalEvidence } from "../../apps/api/src/regional-values/intake/regionalEvidence.js";
import { recordSourceReview } from "../../apps/api/src/regional-values/intake/sourceReview.js";
import type { SourceReviewUpdate } from "../../apps/api/src/regional-values/intake/sourceReview.js";
import { createBuildWorkspace } from "../harness/regional-values/buildWorkspace.js";
import type { BuildWorkspace } from "../harness/regional-values/buildWorkspace.js";
import { TEST_MODELS, TEST_THEMES, TEST_WORDS, createClock, createFakeClient, passingCandidate } from "../harness/regional-values/draftSupport.js";
import type { FakeClient } from "../harness/regional-values/draftSupport.js";
import { COUNT_ROWS, FACT_TABLE } from "../harness/regional-values/factSupport.js";
import { FAST_OPERATIONS, FICTIONAL_CATALOG, FICTIONAL_LICENSE, createIntakeWorld, expectedOf } from "../harness/regional-values/intakeSupport.js";
import type { IntakeWorld } from "../harness/regional-values/intakeSupport.js";
import { encodeUtf8 } from "../harness/regional-values/shiftJis.js";

/**
 * The local prototype of the regional values diagnosis with real data (the policy for the contest of 2026-12-08): from the records to
 * the request of `draft run`, through the gate and a fake of the model, to the file that the local screen of the diagnosis reads. A
 * fictional data set, fictional files and a fake of the model stand for the real ones: nothing here reaches a network, and nothing is
 * read from or written to the repository (the files are made in a temporary workspace).
 *
 * What it shows: `real draft input` makes the request from the records and tells what the gate would refuse, and the gate of `draft run`
 * still decides; `real evidence export` writes the fact items with whether a person verified them and the candidates with what a person
 * decided, and leaves out a candidate that a person rejected. Every decision in it stays a person's.
 */

const FIXED_NOW = new Date("2026-12-08T01:00:00.000Z");
const ORIGINAL = encodeUtf8("fictional bytes of an xlsx file (not a real file)");
const PROCEDURE = encodeUtf8("手順書(架空): 1. 開く 2. UTF-8のCSVで保存 3. 行数を確かめる");

const SETTINGS = {
  maxEvidenceUnits: 10,
  evidenceMaxChars: 400,
  sentenceMaxChars: 60,
  causalWords: [...TEST_WORDS.causalWords],
  hedgeEndings: [...TEST_WORDS.hedgeEndings],
  comparisonWords: [...TEST_WORDS.comparisonWords],
  themes: TEST_THEMES,
};

const USAGE_CONFIRMED: SourceReviewUpdate = {
  usage: { status: "CONFIRMED", checkedAt: "2026-11-03", checkedTarget: "架空の利用規約", evidence: "架空の規約に、利用できると書かれている" },
};
const SENDING_ALLOWED: SourceReviewUpdate = {
  transmission: { status: "ALLOWED", checkedBy: "reviewer-1", checkedAt: "2026-11-03T00:00:00Z", evidence: "架空の規約に、外部の処理を制限する条項がない" },
};

const INPUT_FILE = "data/real/work/regional-values/draft-input-DISASTER_PREVENTION.json";
const EVIDENCE_FILE = "data/real/work/regional-values/regional-evidence.json";
const DRAFT_INPUT = ["real", "draft", "input", "--theme", "DISASTER_PREVENTION"] as const;
const EVIDENCE_EXPORT = ["real", "evidence", "export"] as const;
const DRAFT_RUN = ["draft", "run", "--task", "ISSUE_CANDIDATE", "--input", INPUT_FILE, "--draft-settings", "inbox/draft-settings.json"] as const;

type World = Readonly<{ workspace: BuildWorkspace; world: IntakeWorld; fake: FakeClient }>;

let current: World | undefined;
let modelAnswer = "{}";

afterEach(async () => {
  await current?.world.remove();
  await current?.workspace.remove();
  current = undefined;
  modelAnswer = "{}";
});

function ctx(): World {
  if (current === undefined) {
    throw new Error("prepare the workspace first");
  }
  return current;
}

async function put(path: string, content: unknown): Promise<void> {
  const absolute = join(ctx().workspace.root, ...path.split("/"));
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content instanceof Uint8Array || typeof content === "string" ? content : JSON.stringify(content));
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(join(ctx().workspace.root, ...path.split("/")), "utf8")) as T;
}

type Run = Readonly<{ exitCode: number; lines: string[] }>;

async function cli(argv: readonly string[], answers: readonly boolean[] = []): Promise<Run> {
  const { workspace, fake } = ctx();
  const lines: string[] = [];
  let asked = 0;
  const exitCode = await runRegionalValuesCli(argv, {
    workspaceRoot: workspace.root,
    io: {
      write: (line) => lines.push(line),
      confirm: () => {
        asked += 1;
        return Promise.resolve(answers[asked - 1] === true);
      },
    },
    now: createClock(FIXED_NOW.toISOString(), 1_000),
    logWriter: () => undefined,
    real: { operations: FAST_OPERATIONS },
    verifyFact: { operations: FAST_OPERATIONS },
    draft: {
      client: fake.client,
      pacer: { wait: () => Promise.resolve() },
      models: TEST_MODELS,
      isElectionBulletin: () => Promise.resolve(false),
    },
  });
  return { exitCode, lines };
}

/** A fictional data set of the disaster prevention theme, taken in and made into one fact item (PROVISIONAL), as the procedure does. */
async function prepare(): Promise<RealFact> {
  const workspace = await createBuildWorkspace();
  const world = await createIntakeWorld({ base: workspace.root });
  current = { workspace, world, fake: createFakeClient(() => modelAnswer) };
  await put("inbox/draft-settings.json", SETTINGS);
  await put("inbox/shelters.xlsx", ORIGINAL);
  await put("inbox/shelters.csv", encodeUtf8(FACT_TABLE));
  await put("inbox/procedure.md", PROCEDURE);
  await put("inbox/intake.json", {
    sourceId: "fictional-shelters",
    file: "inbox/shelters.csv",
    reference: { kind: "url", url: "https://example.org/dataset/shelters" },
    publisher: "架空県",
    publishedOn: "2026-07-27",
    retrievedAt: "2026-11-01T00:00:00Z",
    license: FICTIONAL_LICENSE,
    catalog: FICTIONAL_CATALOG,
    expectedOriginal: expectedOf(ORIGINAL),
    conversion: {
      originalFile: "inbox/shelters.xlsx",
      procedureId: "xlsx-to-csv-by-hand-v1",
      procedureFile: "inbox/procedure.md",
      convertedBy: "analyst-1",
      convertedAt: "2026-11-02T09:00:00Z",
      correspondence: "ROWS_PRESERVED",
      originalRowCount: 5,
    },
    dataset: {
      title: "架空の避難所一覧",
      sourceUrl: "https://example.org/dataset/shelters",
      surveyDate: "2026-07-27",
      updatedOn: "2026-07-27",
      coverageArea: "架空県",
      themeIds: ["DISASTER_PREVENTION"],
    },
  });
  const taken = await cli(["real", "intake", "csv", "--request", "inbox/intake.json"]);
  expect(taken.exitCode, taken.lines.join(" | ")).toBe(0);
  await put("inbox/fact.json", {
    kind: "COMPUTED",
    factId: "fact-rows",
    sourceId: "fictional-shelters",
    method: COUNT_ROWS,
    surveyDate: "2026-07-27",
    area: "架空県",
    subject: "避難所の記録の数",
    unit: "件",
  });
  const made = await cli(["real", "fact", "create", "--request", "inbox/fact.json"]);
  expect(made.exitCode, made.lines.join(" | ")).toBe(0);
  const facts = await readRealFacts(world.store);
  const fact = facts.ok ? facts.value[0] : undefined;
  if (fact === undefined) {
    throw new Error("the fact item was expected to be made");
  }
  return fact;
}

/** What the fake of the model writes for the fact item: a hypothesis that the checks of the test-only lists accept. */
function candidateFor(fact: RealFact): string {
  return JSON.stringify(
    passingCandidate({
      themeId: "DISASTER_PREVENTION",
      title: "避難所の記録の数",
      statement: "避難所の記録の数を確かめたい仮説語尾",
      basisFactIds: [fact.factId],
      factSummary: [{ text: fact.sentence, groundFactIds: [fact.factId] }],
      responseDirections: [],
    }),
  );
}

/** Everything that a person decides before anything is sent: the fact item (two yes), the terms of use and the sending. */
async function personDecides(): Promise<void> {
  const verified = await cli(["verify-fact", "fact-rows", "--verifier", "verifier-1"], [true, true]);
  expect(verified.lines.at(-1)).toBe("code=VERIFY_OK factId=fact-rows");
  for (const update of [USAGE_CONFIRMED, SENDING_ALLOWED]) {
    const written = await recordSourceReview(ctx().world.store, { sourceId: "fictional-shelters", revision: "r1" }, update);
    expect(written.ok).toBe(true);
  }
}

function draftIdOf(run: Run): string {
  const match = /^code=DRAFT_OK draftId=([0-9a-f]{64}) task=ISSUE_CANDIDATE cached=false$/u.exec(run.lines[0] ?? "");
  if (match?.[1] === undefined) {
    throw new Error(`the run was expected to save a draft: ${run.lines.join(" | ")}`);
  }
  return match[1];
}

function themeOf(evidence: RegionalEvidence, themeId: string): RegionalEvidence["themes"][number] {
  const theme = evidence.themes.find((item) => item.themeId === themeId);
  if (theme === undefined) {
    throw new Error(`the theme ${themeId} was expected`);
  }
  return theme;
}

describe("the real data of a theme, from the records to the screen of the diagnosis", () => {
  it("makes the request from the records, lets the gate decide, and exports what a person decided", async () => {
    const fact = await prepare();
    modelAnswer = candidateFor(fact);

    // 1. Nothing is decided yet. The request is written and every gap is listed; the gate refuses it with the same reasons, and nothing is sent.
    const notReady = await cli(DRAFT_INPUT);
    expect(notReady).toEqual({
      exitCode: 1,
      lines: [
        "fact factId=fact-rows verified=false",
        "gap kind=FACT_NOT_VERIFIED factId=fact-rows",
        "gap kind=USAGE_NOT_CONFIRMED sourceId=fictional-shelters",
        "gap kind=TRANSMISSION_NOT_ALLOWED sourceId=fictional-shelters",
        `code=DRAFT_INPUT_NOT_READY themeId=DISASTER_PREVENTION facts=1 sources=1 gaps=3 out=${INPUT_FILE}`,
      ],
    });
    const request = DraftRequestSchema.parse({ ...(await readJson<object>(INPUT_FILE)), task: "ISSUE_CANDIDATE" });
    expect(request).toMatchObject({ dataKind: "REAL_AI", evidence: [], facts: [{ factId: "fact-rows" }], sources: [{ sourceId: "fictional-shelters", revision: "r1" }] });
    expect(await cli(DRAFT_RUN)).toEqual({
      exitCode: 1,
      lines: ["code=DRAFT_FAILED reason=INPUT_REFUSED", "reasons=FACT_NOT_VERIFIED,USAGE_NOT_CONFIRMED,TRANSMISSION_NOT_ALLOWED"],
    });
    expect(ctx().fake.calls).toHaveLength(0);

    // The screen can be made before that: the fact item is shown as not verified, and there is no candidate.
    const before = await cli(EVIDENCE_EXPORT);
    expect(before.exitCode, before.lines.join(" | ")).toBe(0);
    expect(before.lines.at(-1)).toBe(`code=EVIDENCE_EXPORTED themes=6 themesWithFacts=1 out=${EVIDENCE_FILE}`);
    expect(themeOf(await readJson<RegionalEvidence>(EVIDENCE_FILE), "DISASTER_PREVENTION")).toMatchObject({ facts: [{ factId: "fact-rows", verified: false }], issues: [] });

    // 2. A person decides. Only then is the request ready, and the gate lets it through to the model (a fake), once.
    await personDecides();
    const ready = await cli(DRAFT_INPUT);
    expect(ready).toEqual({
      exitCode: 0,
      lines: ["fact factId=fact-rows verified=true", `code=DRAFT_INPUT_READY themeId=DISASTER_PREVENTION facts=1 sources=1 gaps=0 out=${INPUT_FILE}`],
    });
    const drafted = await cli(DRAFT_RUN);
    const draftId = draftIdOf(drafted);
    expect(ctx().fake.calls).toHaveLength(1);
    expect(ctx().fake.calls[0]?.text).toContain("factId: fact-rows");

    // 3. The screen shows the verified fact item, and the candidate as a proposal that waits for a person.
    const exported = await cli(EVIDENCE_EXPORT);
    expect(exported.lines).toEqual([
      ...THEME_IDS.map((themeId) =>
        themeId === "DISASTER_PREVENTION"
          ? "theme themeId=DISASTER_PREVENTION facts=1 verified=1 issues=1 adopted=0"
          : `theme themeId=${themeId} facts=0 verified=0 issues=0 adopted=0`,
      ),
      `code=EVIDENCE_EXPORTED themes=6 themesWithFacts=1 out=${EVIDENCE_FILE}`,
    ]);
    const evidence = await readJson<RegionalEvidence>(EVIDENCE_FILE);
    expect(evidence).toMatchObject({ schemaVersion: 1, dataKind: "REAL_AI", generatedAt: expect.stringMatching(/^2026-12-08T/u) });
    expect(evidence.themes.map((theme) => theme.themeId)).toEqual([...THEME_IDS]);
    expect(themeOf(evidence, "DISASTER_PREVENTION")).toEqual({
      themeId: "DISASTER_PREVENTION",
      facts: [
        {
          factId: "fact-rows",
          sentence: fact.sentence,
          amount: 4,
          unit: "件",
          area: "架空県",
          surveyDate: "2026-07-27",
          verified: true,
          source: { title: "架空の避難所一覧", publisher: "架空県", url: "https://example.org/dataset/shelters" },
        },
      ],
      issues: [
        expect.objectContaining({
          draftId,
          status: "PENDING",
          humanEdited: false,
          title: "避難所の記録の数",
          statement: "避難所の記録の数を確かめたい仮説語尾",
          factSummary: [fact.sentence],
          basisFactIds: ["fact-rows"],
          modelId: TEST_MODELS.generation,
        }),
      ],
    });
    // The directions of a response are for reference only, and the screen shows none.
    expect(JSON.stringify(evidence)).not.toContain("responseDirections");
    // The keys are the ones that the local screen reads (apps/web/src/features/values-v2/regionalEvidence.ts reads every one of them and
    // refuses a file without one). The feature does not take in a module of the screens (preservation.test.ts), so the keys are pinned here.
    const theme = themeOf(evidence, "DISASTER_PREVENTION");
    expect(Object.keys(evidence).sort()).toEqual(["dataKind", "generatedAt", "schemaVersion", "themes"]);
    expect(Object.keys(theme).sort()).toEqual(["facts", "issues", "themeId"]);
    expect(Object.keys(theme.facts[0] ?? {}).sort()).toEqual(["amount", "area", "factId", "sentence", "source", "surveyDate", "unit", "verified"]);
    expect(Object.keys(theme.facts[0]?.source ?? {}).sort()).toEqual(["publisher", "title", "url"]);
    expect(Object.keys(theme.issues[0] ?? {}).sort()).toEqual([
      "additionalChecks",
      "basisFactIds",
      "decisionScenes",
      "draftId",
      "factSummary",
      "generatedAt",
      "humanEdited",
      "modelId",
      "notDeterminable",
      "statement",
      "status",
      "title",
    ]);

    // 4. A person adopts it: the screen shows it as adopted (whether it is published is decided apart).
    const adopted = await cli([
      "draft",
      "review",
      draftId,
      "--task",
      "ISSUE_CANDIDATE",
      "--data-kind",
      "REAL_AI",
      "--reviewer",
      "reviewer-1",
      "--adopt",
      "--target-kind",
      "ISSUE",
      "--target-id",
      "issue-shelters",
    ]);
    expect(adopted.lines).toEqual(["code=REVIEW_OK event=HUMAN_ADOPTED"]);
    await cli(EVIDENCE_EXPORT);
    expect(themeOf(await readJson<RegionalEvidence>(EVIDENCE_FILE), "DISASTER_PREVENTION").issues).toEqual([
      expect.objectContaining({ draftId, status: "ADOPTED", humanEdited: false, title: "避難所の記録の数" }),
    ]);
  });

  it("leaves out a candidate that a person rejected", async () => {
    const fact = await prepare();
    modelAnswer = candidateFor(fact);
    await personDecides();
    await cli(DRAFT_INPUT);
    const draftId = draftIdOf(await cli(DRAFT_RUN));

    const rejected = await cli(["draft", "review", draftId, "--task", "ISSUE_CANDIDATE", "--data-kind", "REAL_AI", "--reviewer", "reviewer-1", "--reject"]);
    expect(rejected.lines).toEqual(["code=REVIEW_OK event=HUMAN_REJECTED"]);
    await cli(EVIDENCE_EXPORT);
    expect(themeOf(await readJson<RegionalEvidence>(EVIDENCE_FILE), "DISASTER_PREVENTION")).toMatchObject({ facts: [{ factId: "fact-rows" }], issues: [] });
  });
});

describe("what the commands refuse", () => {
  it("refuses a theme without fact items, a fact item that is not there, and a place outside data/real/work, and writes nothing", async () => {
    await prepare();

    expect(await cli(["real", "draft", "input", "--theme", "EDUCATION_CHILDCARE"])).toEqual({ exitCode: 1, lines: ["code=DRAFT_INPUT_FAILED reason=NO_FACTS_FOR_THEME"] });
    expect(await cli([...DRAFT_INPUT, "--facts", "fact-rows,no-such-fact"])).toEqual({
      exitCode: 1,
      lines: ["code=DRAFT_INPUT_FAILED reason=FACT_NOT_FOUND factIds=no-such-fact count=1"],
    });
    for (const out of ["inbox/request.json", "data/real/regional-values/request.json", "data/real/work/request.txt", "../request.json"]) {
      expect(await cli([...DRAFT_INPUT, "--out", out]), out).toEqual({ exitCode: 1, lines: ["code=OUT_PATH_INVALID"] });
      expect(await cli([...EVIDENCE_EXPORT, "--out", out]), out).toEqual({ exitCode: 1, lines: ["code=OUT_PATH_INVALID"] });
    }
    await expect(readFile(join(ctx().workspace.root, ...INPUT_FILE.split("/")))).rejects.toThrow();
    await expect(readFile(join(ctx().workspace.root, "inbox", "request.json"))).rejects.toThrow();

    // A theme that is not one of the six, and an option that is not listed, are wrong arguments.
    for (const argv of [
      ["real", "draft", "input"],
      ["real", "draft", "input", "--theme", "NO_SUCH_THEME"],
      [...DRAFT_INPUT, "--facts", "fact-rows,"],
      [...DRAFT_INPUT, "--send"],
      [...EVIDENCE_EXPORT, "extra"],
    ]) {
      expect((await cli(argv)).lines.at(-1), argv.join(" ")).toBe("code=ARGUMENT_INVALID");
    }
  });

  it("writes the request of the chosen fact items to the given place below data/real/work", async () => {
    await prepare();
    const out = "data/real/work/trial/shelters.json";
    const result = await cli([...DRAFT_INPUT, "--facts", "fact-rows", "--topic", "避難所の備え", "--out", out]);
    expect(result.lines.at(-1)).toBe(`code=DRAFT_INPUT_NOT_READY themeId=DISASTER_PREVENTION facts=1 sources=1 gaps=3 out=${out}`);
    expect(await readJson<object>(out)).toMatchObject({ task: "ISSUE_CANDIDATE", dataKind: "REAL_AI", topic: "避難所の備え" });
  });
});
