import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { sha256Hex, loadRegistry, type ValidatedRegistry } from "@ehime-vote-navigator/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  BULLETIN_PAGES,
  COUNT_PAGE_1,
  COUNT_PAGE_2,
  EARLY_PAGE,
  SCHEDULE_HTML,
  TEST_ELECTION_DATA,
  TURNOUT_PAGE,
} from "../../../../../tests/harness/election-real/documents.js";
import type { PdfTextExtractor } from "../../extract/pdfTextExtractor.js";
import { ApprovalFileSchema } from "./approvals.js";
import { buildElectionRealExport } from "./buildExport.js";
import { runElectionRealCli } from "./cli.js";
import { ElectionRealExportSchema } from "./exportSchema.js";
import { ManualElectionSchema } from "./manualEntries.js";
import { createManifestStore } from "./manifestStore.js";
import { MaterialPlanSchema, type MaterialPlan } from "./plan.js";
import { registerMaterials } from "./register.js";

/*
 * The whole pipeline on made-up documents in a temporary workspace: register, build,
 * and the effect of a human usage review and approval. No real document and no network.
 */

const USAGE_TEXT = {
  checkedAt: "2026-12-08",
  checkedTarget: "テスト用の確認先",
  evidence: "テスト用の根拠",
} as const;

const FILES = {
  "bulletin.pdf": "%PDF-test bulletin",
  "count.pdf": "%PDF-test count",
  "early.pdf": "%PDF-test early",
  "schedule.html": SCHEDULE_HTML,
  "turnout.pdf": "%PDF-test turnout",
} as const;

const PAGES_BY_BODY: Readonly<Record<string, readonly string[]>> = {
  "%PDF-test bulletin": BULLETIN_PAGES,
  "%PDF-test count": [COUNT_PAGE_1, COUNT_PAGE_2],
  "%PDF-test early": [EARLY_PAGE],
  "%PDF-test turnout": [TURNOUT_PAGE],
};

/** Returns the made-up page texts that belong to the file body. */
const fakeExtractor: PdfTextExtractor = {
  extract: async (bytes) => {
    const pages = PAGES_BY_BODY[new TextDecoder().decode(bytes)];
    return pages === undefined ? { ok: false, error: { code: "PDF_CORRUPT" } } : { ok: true, value: [...pages] };
  },
};

function planFor(usage: "UNKNOWN" | "CONFIRMED", adoption: "EXCLUDED" | "ADOPTED"): MaterialPlan {
  const base = {
    adoptionDecision: adoption,
    adoptionReason: "テスト用の理由",
    electionCorrespondenceEvidence: "テスト用の対応根拠",
    issuer: "テスト用の発行者",
    publishedAt: "2026-11-16",
    retrievedAt: "2026-12-07T20:06:57.000Z",
    usage: { ...USAGE_TEXT, status: usage },
  } as const;
  const item = (
    sourceId: string,
    role: string,
    file: keyof typeof FILES,
    format: "pdf" | "html",
    sourceType: string,
  ) => ({
    ...base,
    file,
    format,
    officialUrl: `https://example.go.jp/${sourceId}`,
    role,
    sha256: sha256Hex(new TextEncoder().encode(FILES[file])),
    sourceId,
    sourceType,
    title: `テスト用の書類 ${sourceId}`,
  });
  return MaterialPlanSchema.parse({
    adoptionRuleVersion: "test-rule-v1",
    electionId: "test-election-2026",
    materials: [
      item("test-schedule", "SCHEDULE", "schedule.html", "html", "official-order"),
      item("test-count", "COUNT", "count.pdf", "pdf", "official-result"),
      item("test-turnout", "TURNOUT", "turnout.pdf", "pdf", "official-result"),
      item("test-early", "EARLY_VOTING", "early.pdf", "pdf", "official-result"),
      item("test-bulletin", "BULLETIN", "bulletin.pdf", "pdf", "election-bulletin"),
    ],
    schemaVersion: 1,
  });
}

let workspace: string;
let realDataRoot: string;
let registry: ValidatedRegistry;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "election-real-"));
  realDataRoot = join(workspace, "data", "real");
  await mkdir(join(realDataRoot, "raw"), { recursive: true });
  for (const [name, body] of Object.entries(FILES)) {
    await writeFile(join(realDataRoot, "raw", name), body);
  }
  const loaded = loadRegistry(TEST_ELECTION_DATA);
  if (!loaded.ok) {
    throw new Error("test registry is invalid");
  }
  registry = loaded.value;
});

afterEach(async () => {
  await rm(workspace, { force: true, recursive: true });
});

const NOW = () => new Date("2026-12-08T03:00:00.000Z");

async function register(plan: MaterialPlan) {
  const outcome = await registerMaterials({ plan, realDataRoot, registry });
  if (!outcome.ok) {
    throw new Error(`register failed: ${outcome.error.code}`);
  }
  return outcome.value;
}

async function build(plan: MaterialPlan) {
  const outcome = await buildElectionRealExport({ extractor: fakeExtractor, now: NOW, plan, realDataRoot, registry });
  if (!outcome.ok) {
    throw new Error(`build failed: ${outcome.error.code} ${outcome.error.sourceId ?? ""}`);
  }
  return outcome.value;
}

describe("register", () => {
  it("stores every document, its ingest record and its Source Manifest record", async () => {
    const outcomes = await register(planFor("UNKNOWN", "EXCLUDED"));

    expect(outcomes.map((outcome) => [outcome.sourceId, outcome.revision, outcome.ingest])).toEqual([
      ["test-schedule", "r1", "CREATED"],
      ["test-count", "r1", "CREATED"],
      ["test-turnout", "r1", "CREATED"],
      ["test-early", "r1", "CREATED"],
      ["test-bulletin", "r1", "CREATED"],
    ]);
    const manifests = await createManifestStore(realDataRoot).listLatest();
    expect(manifests.map((record) => record.sourceId)).toEqual([
      "test-bulletin",
      "test-count",
      "test-early",
      "test-schedule",
      "test-turnout",
    ]);
    expect(manifests.every((record) => record.usage.status === "UNKNOWN" && record.adoptionDecision === "EXCLUDED")).toBe(true);
    const html = manifests.find((record) => record.sourceId === "test-schedule");
    expect(html?.rawSnapshotRelativePath.endsWith(".html")).toBe(true);
    expect(html?.candidateId).toBeNull();
  });

  it("registering again changes no revision", async () => {
    await register(planFor("UNKNOWN", "EXCLUDED"));
    const again = await register(planFor("UNKNOWN", "EXCLUDED"));

    expect(again.every((outcome) => outcome.revision === "r1" && outcome.ingest === "UNCHANGED")).toBe(true);
  });

  it("refuses a file whose SHA-256 differs from the plan, before anything is stored", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await writeFile(join(realDataRoot, "raw", "count.pdf"), "%PDF-test count (changed)");

    const outcome = await registerMaterials({ plan, realDataRoot, registry });

    expect(outcome).toEqual({ error: { code: "PLAN_HASH_MISMATCH", sourceId: "test-count" }, ok: false });
  });

  it("refuses a plan for an election that is not registered", async () => {
    const plan = { ...planFor("UNKNOWN", "EXCLUDED"), electionId: "unknown-election" };

    expect(await registerMaterials({ plan, realDataRoot, registry })).toEqual({ error: { code: "UNKNOWN_ELECTION" }, ok: false });
  });

  it("reports a missing file", async () => {
    await rm(join(realDataRoot, "raw", "early.pdf"));

    const outcome = await registerMaterials({ plan: planFor("UNKNOWN", "EXCLUDED"), realDataRoot, registry });

    expect(outcome.ok).toBe(false);
    expect(!outcome.ok && outcome.error).toMatchObject({ code: "RAW_FILE_UNREADABLE", sourceId: "test-early" });
  });
});

describe("build", () => {
  it("writes a valid local-only export in which nothing is approved and the policy is NOT_READY", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await register(plan);

    const built = await build(plan);

    expect(built.relativePath).toBe("election/export/election-real.json");
    const file = ElectionRealExportSchema.parse(JSON.parse(await readFile(join(realDataRoot, "election", "export", "election-real.json"), "utf8")));
    expect(file).toEqual(built.export);
    expect(file).toMatchObject({
      dataKind: "REAL_AI",
      generatedAt: "2026-12-08T03:00:00.000Z",
      kind: "ELECTION_REAL_LOCAL_EXPORT",
      publication: "LOCAL_ONLY",
    });
    expect(file.findings).toEqual([]);
    expect(file.counts).toMatchObject({ approvedFacts: 0, confirmedMaterials: 0, materials: 5 });
    expect(file.counts.facts).toBe(file.facts.length);
    expect(file.counts.pendingFacts).toBe(file.facts.length);
    expect(file.facts.every((fact) => fact.review.status === "PENDING")).toBe(true);
    expect(file.facts.map((fact) => fact.kind)).toEqual(
      expect.arrayContaining(["election-date", "candidate-votes", "turnout-percent", "early-voters-total", "bulletin-notice"]),
    );
    expect(file.policy.status).toBe("NOT_READY");
    expect(file.policy.reasons.map((reason) => reason.code)).toEqual([
      "BULLETIN_BODY_NOT_IN_TEXT_LAYER",
      "BULLETIN_USAGE_NOT_CONFIRMED",
    ]);
    expect(file.materials.find((material) => material.role === "BULLETIN")?.textLayer).toBe("HEADER_ONLY");
    expect(file.materials.find((material) => material.role === "SCHEDULE")?.textLayer).toBe("HTML_TEXT");
    expect(file.materials.find((material) => material.role === "COUNT")?.textLayer).toBe("TEXT");
  });

  it("is repeatable: the same inputs give the same file", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await register(plan);

    const first = await build(plan);
    const second = await build(plan);

    expect(second.contentHash).toBe(first.contentHash);
  });

  it("ignores an approval while the usage is unknown, and counts it once usage is confirmed and adopted", async () => {
    const unknown = planFor("UNKNOWN", "EXCLUDED");
    await register(unknown);
    const approvals = ApprovalFileSchema.parse({
      approvals: [
        { factId: "test-count.candidate-votes.test-b", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "tester-1", status: "APPROVED" },
        { factId: "test-schedule.election-date", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "tester-1", status: "REJECTED" },
      ],
      schemaVersion: 1,
    });
    await mkdir(join(realDataRoot, "election"), { recursive: true });
    await writeFile(join(realDataRoot, "election", "approvals.json"), JSON.stringify(approvals));

    const blocked = await build(unknown);
    const blockedVotes = blocked.export.facts.find((fact) => fact.factId === "test-count.candidate-votes.test-b");
    expect(blockedVotes?.review).toMatchObject({ blockedBy: "USAGE_NOT_CONFIRMED", status: "PENDING" });
    expect(blocked.export.counts.approvedFacts).toBe(0);
    // A rejection counts whatever the source's state.
    expect(blocked.export.facts.find((fact) => fact.factId === "test-schedule.election-date")?.review.status).toBe("REJECTED");

    const confirmed = planFor("CONFIRMED", "ADOPTED");
    await register(confirmed);
    const approved = await build(confirmed);
    expect(approved.export.facts.find((fact) => fact.factId === "test-count.candidate-votes.test-b")?.review).toEqual({
      blockedBy: null,
      reviewedAt: "2026-12-09T01:00:00Z",
      reviewerId: "tester-1",
      status: "APPROVED",
    });
    expect(approved.export.counts).toMatchObject({ approvedFacts: 1, confirmedMaterials: 5 });
    // The bulletin body is still an image, so the policy stays NOT_READY.
    expect(approved.export.policy.reasons.map((reason) => reason.code)).toEqual(["BULLETIN_BODY_NOT_IN_TEXT_LAYER"]);
  });

  it("stops when a registered file no longer matches its recorded SHA-256", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await register(plan);
    const manifests = await createManifestStore(realDataRoot).listLatest();
    const count = manifests.find((record) => record.sourceId === "test-count");
    const stored = join(realDataRoot, "raw", ...(count?.rawSnapshotRelativePath ?? "x").split("/"));
    await rm(stored, { force: true });
    await writeFile(stored, "tampered");

    const outcome = await buildElectionRealExport({ extractor: fakeExtractor, now: NOW, plan, realDataRoot, registry });

    expect(outcome).toEqual({ error: { code: "CHECKSUM_MISMATCH", sourceId: "test-count" }, ok: false });
  });

  it("stops before registering: no manifest, no export", async () => {
    const outcome = await buildElectionRealExport({ extractor: fakeExtractor, now: NOW, plan: planFor("UNKNOWN", "EXCLUDED"), realDataRoot, registry });

    expect(outcome).toEqual({ error: { code: "MANIFEST_MISSING", sourceId: "test-schedule" }, ok: false });
  });

  it("refuses an invalid approval file", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await register(plan);
    await mkdir(join(realDataRoot, "election"), { recursive: true });
    await writeFile(join(realDataRoot, "election", "approvals.json"), JSON.stringify({ approvals: [{ factId: "x" }], schemaVersion: 1 }));

    const outcome = await buildElectionRealExport({ extractor: fakeExtractor, now: NOW, plan, realDataRoot, registry });

    expect(outcome).toEqual({ error: { code: "APPROVALS_INVALID" }, ok: false });
  });

  it("withholds a fact whose document disagrees and reports it as a finding", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await register(plan);
    const broken: PdfTextExtractor = {
      extract: async (bytes) => {
        const body = new TextDecoder().decode(bytes);
        const pages = PAGES_BY_BODY[body];
        if (pages === undefined) {
          return { ok: false, error: { code: "PDF_CORRUPT" } };
        }
        return { ok: true, value: body === "%PDF-test turnout" ? [TURNOUT_PAGE.replace("2,998", "2,999")] : [...pages] };
      },
    };

    const outcome = await buildElectionRealExport({ extractor: broken, now: NOW, plan, realDataRoot, registry });

    expect(outcome.ok).toBe(true);
    const file = outcome.ok ? outcome.value.export : undefined;
    expect(file?.findings.map((finding) => finding.code)).toContain("TURNOUT_INCONSISTENT");
    expect(file?.facts.some((fact) => fact.kind === "turnout-percent")).toBe(false);
    expect(file?.facts.some((fact) => fact.kind === "candidate-votes")).toBe(true);
  });
});

describe("build with values entered on the local election admin screen", () => {
  const MANUAL = ManualElectionSchema.parse({
    electionId: "test-election-2026",
    enteredAt: "2026-12-09T00:00:00.000Z",
    entries: [
      { candidateId: null, kind: "turnout-percent", note: null, sourceId: "manual-1", valueDate: null, valueNumber: 55.5 },
      { candidateId: "test-b", kind: "candidate-votes", note: null, sourceId: "manual-1", valueDate: null, valueNumber: 2200 },
    ],
    sources: [
      {
        issuer: "テスト用の発行者",
        officialUrl: "https://example.go.jp/manual",
        publishedAt: "2099-11-16",
        role: "TURNOUT",
        sourceId: "manual-1",
        sourceType: "official-result",
        title: "テスト用の手入力の出典",
      },
    ],
  });

  it("shows a manual value first, keeps it unapproved and notes where it differs from a document", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await register(plan);

    const outcome = await buildElectionRealExport({ extractor: fakeExtractor, manual: MANUAL, now: NOW, plan, realDataRoot, registry });

    expect(outcome.ok).toBe(true);
    const file = outcome.ok ? outcome.value.export : undefined;
    expect(file?.facts.find((fact) => fact.kind === "turnout-percent")).toMatchObject({
      factId: "manual-1.turnout-percent",
      locator: { kind: "manual-entry" },
      review: { status: "PENDING" },
      valueText: "55.50%",
    });
    expect(file?.materials.at(-1)).toMatchObject({ sourceId: "manual-1", textLayer: "MANUAL", usage: { status: "UNKNOWN" } });
    expect(file?.materials).toHaveLength(6);
    // Only the turnout differs (70.02% in the document); the candidate votes agree.
    expect(file?.findings.map((finding) => finding.code)).toEqual(["MANUAL_ENTRY_DIFFERS.turnout-percent"]);
    expect(file?.counts.facts).toBe(file?.facts.length);
  });

  it("keeps an approved document value first and never approves the manual value", async () => {
    const confirmed = planFor("CONFIRMED", "ADOPTED");
    await register(confirmed);
    const documentTurnout = (await build(confirmed)).export.facts.find((fact) => fact.kind === "turnout-percent");
    await mkdir(join(realDataRoot, "election"), { recursive: true });
    await writeFile(
      join(realDataRoot, "election", "approvals.json"),
      JSON.stringify({
        approvals: [
          { factId: documentTurnout?.factId, reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "tester-1", status: "APPROVED" },
          { factId: "manual-1.turnout-percent", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "tester-1", status: "APPROVED" },
        ],
        schemaVersion: 1,
      }),
    );

    const outcome = await buildElectionRealExport({ extractor: fakeExtractor, manual: MANUAL, now: NOW, plan: confirmed, realDataRoot, registry });

    const turnouts = outcome.ok ? outcome.value.export.facts.filter((fact) => fact.kind === "turnout-percent") : [];
    expect(turnouts.map((fact) => [fact.factId, fact.review.status, fact.review.blockedBy])).toEqual([
      [documentTurnout?.factId, "APPROVED", null],
      ["manual-1.turnout-percent", "PENDING", "USAGE_NOT_CONFIRMED"],
    ]);
    expect(outcome.ok && outcome.value.export.findings.map((finding) => finding.code)).toContain(
      "MANUAL_ENTRY_NOT_SHOWN.turnout-percent",
    );
  });

  it("uses the manual values only for their own election", async () => {
    const plan = planFor("UNKNOWN", "EXCLUDED");
    await register(plan);

    const outcome = await buildElectionRealExport({
      extractor: fakeExtractor,
      manual: { ...MANUAL, electionId: "another-election" },
      now: NOW,
      plan,
      realDataRoot,
      registry,
    });

    expect(outcome.ok && outcome.value.export.materials.some((material) => material.sourceId === "manual-1")).toBe(false);
  });
});

describe("election-real CLI", () => {
  async function prepareWorkspace(plan: MaterialPlan) {
    await mkdir(join(workspace, "config", "election"), { recursive: true });
    await writeFile(join(workspace, "config", "election", "elections.json"), JSON.stringify(TEST_ELECTION_DATA));
    await writeFile(join(workspace, "config", "election", "real-materials.json"), JSON.stringify(plan));
  }

  function run(argv: readonly string[]) {
    const lines: string[] = [];
    const code = runElectionRealCli(argv, {
      extractor: fakeExtractor,
      io: { write: (line) => lines.push(line) },
      now: NOW,
      workspaceRoot: workspace,
    });
    return code.then((exitCode) => ({ exitCode, lines }));
  }

  it("shows the usage for an unknown command", async () => {
    const { exitCode, lines } = await run(["unknown"]);

    expect(exitCode).toBe(1);
    expect(lines[0]).toContain("Usage:");
  });

  it("registers and builds, printing counts and codes only", async () => {
    await prepareWorkspace(planFor("UNKNOWN", "EXCLUDED"));

    const registered = await run(["register"]);
    expect(registered.exitCode).toBe(0);
    expect(registered.lines.at(-1)).toBe("Register COMPLETED: materials=5 election=test-election-2026");

    const built = await run(["build"]);
    expect(built.exitCode).toBe(0);
    expect(built.lines[0]).toMatch(/^Build COMPLETED: file=data\/real\/election\/export\/election-real\.json materials=5 confirmedMaterials=0 facts=\d+ approvedFacts=0 pendingFacts=\d+ findings=0 policy=NOT_READY$/u);
    // Nothing a document says is printed.
    expect([...registered.lines, ...built.lines].join("\n")).not.toMatch(/テスト 甲|テスト用の知事選挙|6,600/u);
  });

  it("fails clearly when the plan is missing", async () => {
    const { exitCode, lines } = await run(["register"]);

    expect(exitCode).toBe(1);
    expect(lines[0]).toContain("PLAN_INVALID");
  });

  describe("with the election of the plan only in the local-only registry file", () => {
    /** The tracked registry holds another made-up current election: the election of the plan is not tracked. */
    const TRACKED_ONLY_OTHER = {
      elections: [
        {
          candidates: [{ candidateId: "other-a", name: "テスト 別", nameForms: ["テスト 別"] }],
          electionDate: "2030-01-01",
          electionId: "test-other-current",
          name: "テスト用の別の選挙",
          status: "CURRENT",
        },
      ],
      schemaVersion: 1,
    } as const;

    async function prepareSplitWorkspace(localText: string | undefined): Promise<void> {
      await prepareWorkspace(planFor("UNKNOWN", "EXCLUDED"));
      await writeFile(join(workspace, "config", "election", "elections.json"), JSON.stringify(TRACKED_ONLY_OTHER));
      if (localText !== undefined) {
        await mkdir(join(realDataRoot, "election"), { recursive: true });
        await writeFile(join(realDataRoot, "election", "elections-local.json"), localText);
      }
    }

    const LOCAL_FILE = JSON.stringify({
      elections: [{ ...TEST_ELECTION_DATA.elections[0], status: "PAST" }],
      schemaVersion: 1,
    });

    it("registers and builds with the candidates of the local file, as with a tracked registry", async () => {
      await prepareSplitWorkspace(LOCAL_FILE);

      const registered = await run(["register"]);
      expect(registered.exitCode, registered.lines.join("\n")).toBe(0);
      expect(registered.lines.at(-1)).toBe("Register COMPLETED: materials=5 election=test-election-2026");

      const built = await run(["build"]);
      expect(built.exitCode, built.lines.join("\n")).toBe(0);
      expect(built.lines[0]).toMatch(/^Build COMPLETED: .* materials=5 confirmedMaterials=0 facts=\d+ approvedFacts=0 .* findings=0 policy=NOT_READY$/u);

      // The names came from the local file only; they are in the local export and not on the screen.
      const exported = JSON.parse(await readFile(join(realDataRoot, "election", "export", "election-real.json"), "utf8")) as {
        candidates: readonly unknown[];
        facts: readonly { kind: string }[];
      };
      expect(exported.candidates).toHaveLength(3);
      expect(exported.facts.filter((fact) => fact.kind === "candidate-votes")).toHaveLength(3);
      expect([...registered.lines, ...built.lines].join("\n")).not.toMatch(/テスト 甲|テスト 乙|テスト 丙/u);
    });

    it("does not know the election of the plan without the local file, and says where it belongs", async () => {
      await prepareSplitWorkspace(undefined);

      const { exitCode, lines } = await run(["register"]);

      expect(exitCode).toBe(1);
      expect(lines[0]).toBe("Register failed: code=UNKNOWN_ELECTION");
      expect(lines[1]).toContain("data/real/election/elections-local.json");
    });

    it("stops when the local file exists and is broken, and never skips it", async () => {
      await prepareSplitWorkspace("{ not json");

      const { exitCode, lines } = await run(["build"]);

      expect(exitCode).toBe(1);
      expect(lines).toEqual(["Election real data: REGISTRY_INVALID code=LOCAL_REGISTRY_JSON_INVALID"]);
    });
  });
});
