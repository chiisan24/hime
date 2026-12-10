import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ElectionRealExportSchema } from "../real/exportSchema.js";
import { createElectionAdminService, type ElectionAdminService } from "./adminService.js";

/*
 * The local election admin on made-up data in a temporary workspace: no real election,
 * no plan of official documents, no network.
 */

const TRACKED = {
  elections: [
    {
      candidates: [{ candidateId: "tracked-a", name: "登録 甲", nameForms: ["登録 甲"] }],
      electionDate: "2022-11-20",
      electionId: "tracked-current",
      name: "テスト用の現在の選挙",
      status: "CURRENT",
    },
  ],
  schemaVersion: 1,
};

const SOURCE = {
  issuer: "テスト用の選挙管理委員会",
  officialUrl: "https://example.go.jp/result",
  publishedAt: "2099-11-16",
  role: "TURNOUT",
  sourceId: "manual-1",
  sourceType: "official-result",
  title: "テスト用の投票結果",
};

function draft(
  options: Readonly<{ name?: string; status?: string; turnout?: number; url?: string; votesFor?: string }> = {},
) {
  return {
    elections: [
      {
        candidates: [
          { candidateId: "test-a", name: "テスト 甲", nameForms: ["テスト 甲", "テスト甲"] },
          { candidateId: "test-b", name: "テスト 乙", nameForms: ["テスト 乙"] },
        ],
        electionDate: "2099-11-15",
        electionId: "test-local-2026",
        name: options.name ?? "テスト用のローカル選挙",
        status: options.status ?? "PAST",
      },
    ],
    manual: [
      {
        electionId: "test-local-2026",
        entries: [
          { candidateId: null, kind: "turnout-percent", note: null, sourceId: "manual-1", valueDate: null, valueNumber: options.turnout ?? 55.5 },
          { candidateId: options.votesFor ?? "test-a", kind: "candidate-votes", note: null, sourceId: "manual-1", valueDate: null, valueNumber: 1234 },
          { candidateId: null, kind: "announcement-date", note: null, sourceId: "manual-1", valueDate: "2099-10-29", valueNumber: null },
        ],
        sources: [{ ...SOURCE, officialUrl: options.url ?? SOURCE.officialUrl }],
      },
    ],
    targetElectionId: "test-local-2026",
  };
}

let workspace: string;
let realDataRoot: string;
let service: ElectionAdminService;

const LOCAL_FILE = () => join(realDataRoot, "election", "elections-local.json");
const MANUAL_FILE = () => join(realDataRoot, "election", "manual-entries.json");
const EXPORT_FILE = () => join(realDataRoot, "election", "export", "election-real.json");

async function readOptional(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return null;
  }
}

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "election-admin-"));
  await mkdir(join(workspace, "config", "election"), { recursive: true });
  await writeFile(join(workspace, "config", "election", "elections.json"), JSON.stringify(TRACKED));
  realDataRoot = join(workspace, "data", "real");
  await mkdir(realDataRoot, { recursive: true });
  service = createElectionAdminService({ now: () => new Date("2026-12-09T03:00:00.000Z"), workspaceRoot: workspace });
});

afterEach(async () => {
  await rm(workspace, { force: true, recursive: true });
});

describe("election admin service", () => {
  it("saves a new election, its manual values and the display data, and approves nothing", async () => {
    const before = await service.state();
    expect(before.ok && before.value).toMatchObject({ current: null, localElections: [], manual: [], plan: null });

    const saved = await service.save(draft());

    expect(saved.ok).toBe(true);
    expect(saved.ok && saved.value).toMatchObject({
      backup: null,
      changes: { exportElection: { from: null, to: "テスト用のローカル選挙" }, localRegistry: "CREATED", manualEntries: "CREATED" },
    });
    const local = JSON.parse((await readOptional(LOCAL_FILE())) ?? "null") as { elections: { electionId: string }[] };
    expect(local.elections.map((election) => election.electionId)).toEqual(["test-local-2026"]);

    const file = ElectionRealExportSchema.parse(JSON.parse((await readOptional(EXPORT_FILE())) ?? "null"));
    expect(file.election).toMatchObject({ electionId: "test-local-2026", status: "PAST" });
    expect(file.facts.every((fact) => fact.review.status === "PENDING")).toBe(true);
    expect(file.counts).toMatchObject({ approvedFacts: 0, facts: 3, materials: 1, pendingFacts: 3 });
    expect(file.materials).toEqual([
      expect.objectContaining({
        adoptionDecision: "EXCLUDED",
        officialUrl: "https://example.go.jp/result",
        sourceId: "manual-1",
        sourceType: "official-result",
        textLayer: "MANUAL",
        usage: expect.objectContaining({ status: "UNKNOWN" }),
      }),
    ]);
    expect(file.facts.find((fact) => fact.kind === "turnout-percent")).toMatchObject({
      factId: "manual-1.turnout-percent",
      locator: { kind: "manual-entry" },
      valueNumber: 55.5,
      valueText: "55.50%",
    });
    expect(file.facts.find((fact) => fact.kind === "candidate-votes")).toMatchObject({ candidateId: "test-a", valueText: "1,234" });

    const after = await service.state();
    expect(after.ok && after.value.manual).toEqual([expect.objectContaining({ enteredAt: "2026-12-09T03:00:00.000Z" })]);
    expect(after.ok && after.value.current?.displayed).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: "turnout-percent", origin: "MANUAL", reviewStatus: "PENDING" })]),
    );
  });

  it("keeps the previous files in the history folder before replacing them", async () => {
    await service.save(draft());
    const first = {
      export: await readOptional(EXPORT_FILE()),
      local: await readOptional(LOCAL_FILE()),
      manual: await readOptional(MANUAL_FILE()),
    };

    const saved = await service.save(draft({ turnout: 60 }));

    expect(saved.ok && saved.value).toMatchObject({
      backup: "data/real/election/history/20261209T030000000Z",
      changes: { localRegistry: "UNCHANGED", manualEntries: "UPDATED" },
    });
    const history = join(realDataRoot, "election", "history", "20261209T030000000Z");
    expect(await readOptional(join(history, "elections-local.json"))).toBe(first.local);
    expect(await readOptional(join(history, "manual-entries.json"))).toBe(first.manual);
    expect(await readOptional(join(history, "election-real.json"))).toBe(first.export);
    expect(await readOptional(MANUAL_FILE())).toContain("60");
  });

  it("rejects an invalid draft with readable messages and writes nothing", async () => {
    await service.save(draft());
    const before = [await readOptional(LOCAL_FILE()), await readOptional(MANUAL_FILE()), await readOptional(EXPORT_FILE())];

    const saved = await service.save(draft({ status: "CURRENT", turnout: 120, url: "http://example.go.jp/result", votesFor: "nobody" }));

    expect(saved.ok).toBe(false);
    expect(!saved.ok && saved.error.code).toBe("DRAFT_INVALID");
    const issues = saved.ok ? [] : (saved.error.issues ?? []);
    expect(issues.map((issue) => issue.path)).toEqual(
      expect.arrayContaining([
        "elections[0].status",
        "manual[0].sources[0].officialUrl",
        "manual[0].entries[0].valueNumber",
        "manual[0].entries[1].candidateId",
      ]),
    );
    expect(issues.find((issue) => issue.path === "manual[0].entries[0].valueNumber")?.message).toBe(
      "投票率: 割合は0〜100の数値（小数第2位まで）にしてください",
    );
    expect([await readOptional(LOCAL_FILE()), await readOptional(MANUAL_FILE()), await readOptional(EXPORT_FILE())]).toEqual(before);
  });

  it("refuses an election id that the tracked registry already uses", async () => {
    const duplicate = draft();
    duplicate.elections[0] = { ...duplicate.elections[0]!, electionId: "tracked-current" };
    duplicate.manual[0] = { ...duplicate.manual[0]!, electionId: "tracked-current" };

    const preview = await service.preview({ ...duplicate, targetElectionId: "tracked-current" });

    expect(preview.ok && !preview.value.valid && preview.value.issues.map((issue) => issue.message)).toEqual(
      expect.arrayContaining(["同じ選挙ID（選挙の識別番号）の選挙が、すでに登録されています"]),
    );
  });

  it("previews the display data without writing any file", async () => {
    const preview = await service.preview(draft());

    expect(preview.ok && preview.value.valid).toBe(true);
    if (preview.ok && preview.value.valid) {
      expect(preview.value.summary.displayed).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ kind: "turnout-percent", origin: "MANUAL", usageStatus: "UNKNOWN", valueText: "55.50%" }),
        ]),
      );
      expect(preview.value.changes).toMatchObject({ localRegistry: "CREATED", manualEntries: "CREATED" });
    }
    expect([await readOptional(LOCAL_FILE()), await readOptional(MANUAL_FILE()), await readOptional(EXPORT_FILE())]).toEqual([
      null,
      null,
      null,
    ]);
  });

  it("puts the written files back when a later write fails", async () => {
    await service.save(draft());
    const local = await readOptional(LOCAL_FILE());
    const manual = await readOptional(MANUAL_FILE());
    // The display data cannot be replaced: its path is now a folder.
    await rm(EXPORT_FILE());
    await mkdir(EXPORT_FILE());

    const saved = await service.save(draft({ name: "名前を変えた選挙", turnout: 61 }));

    expect(!saved.ok && saved.error.code).toBe("SAVE_FAILED");
    expect(await readOptional(LOCAL_FILE())).toBe(local);
    expect(await readOptional(MANUAL_FILE())).toBe(manual);
  });

  it("does not approve a manual value even when the approval file approves it", async () => {
    await mkdir(join(realDataRoot, "election"), { recursive: true });
    await writeFile(
      join(realDataRoot, "election", "approvals.json"),
      JSON.stringify({
        approvals: [{ factId: "manual-1.turnout-percent", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "tester-1", status: "APPROVED" }],
        schemaVersion: 1,
      }),
    );

    await service.save(draft());

    const file = ElectionRealExportSchema.parse(JSON.parse((await readOptional(EXPORT_FILE())) ?? "null"));
    expect(file.facts.find((fact) => fact.factId === "manual-1.turnout-percent")?.review).toMatchObject({
      blockedBy: "USAGE_NOT_CONFIRMED",
      status: "PENDING",
    });
    expect(file.counts.approvedFacts).toBe(0);
  });

  it("stops when a saved file is broken instead of overwriting it", async () => {
    await mkdir(join(realDataRoot, "election"), { recursive: true });
    await writeFile(MANUAL_FILE(), "{ broken");

    const saved = await service.save(draft());

    expect(!saved.ok && saved.error.code).toBe("MANUAL_ENTRIES_INVALID");
    expect(await readOptional(MANUAL_FILE())).toBe("{ broken");
    expect(await readOptional(LOCAL_FILE())).toBeNull();
  });
});
