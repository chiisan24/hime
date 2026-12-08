import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TEST_ELECTION_DATA } from "../../../../../tests/harness/election-real/documents.js";
import { LOCAL_ELECTIONS_RELATIVE_PATH, readRegistryWithLocalElections } from "./localRegistry.js";

/*
 * The registry of the real-data pipeline: the tracked file plus the local-only file with the real candidates.
 * Every name and id here is made up.
 */

const TRACKED = {
  elections: [
    {
      candidates: [{ candidateId: "tracked-a", name: "テスト 現", nameForms: ["テスト 現"] }],
      electionDate: "2030-01-01",
      electionId: "test-tracked-current",
      name: "テスト用の現在の選挙",
      status: "CURRENT",
    },
  ],
  schemaVersion: 1,
} as const;

const LOCAL_ELECTION = { ...TEST_ELECTION_DATA.elections[0], status: "PAST" } as const;

let workspace: string;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "local-registry-"));
  await mkdir(join(workspace, "config", "election"), { recursive: true });
  await writeFile(join(workspace, "config", "election", "elections.json"), JSON.stringify(TRACKED));
});

afterEach(async () => {
  await rm(workspace, { force: true, recursive: true });
});

async function writeLocal(content: string): Promise<void> {
  const path = join(workspace, "data", "real", ...LOCAL_ELECTIONS_RELATIVE_PATH.split("/"));
  await mkdir(join(path, ".."), { recursive: true });
  await writeFile(path, content);
}

describe("readRegistryWithLocalElections", () => {
  it("is the tracked registry when there is no local file", async () => {
    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded.ok).toBe(true);
    expect(loaded.ok ? loaded.value.elections.map((election) => election.electionId) : []).toEqual(["test-tracked-current"]);
  });

  it("adds the elections of the local file after the tracked ones, with their candidates", async () => {
    await writeLocal(JSON.stringify({ elections: [LOCAL_ELECTION], schemaVersion: 1 }));

    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded.ok).toBe(true);
    const elections = loaded.ok ? loaded.value.elections : [];
    expect(elections.map((election) => election.electionId)).toEqual(["test-tracked-current", "test-election-2026"]);
    expect(elections[1]?.status).toBe("PAST");
    expect(elections[1]?.candidates.map((candidate) => candidate.candidateId)).toEqual(["test-a", "test-b", "test-c"]);
    expect(elections[1]?.candidates[0]?.nameForms).toEqual(["テスト 甲", "テスト甲"]);
  });

  it("refuses a local election that would be a second current election, as the tracked file would", async () => {
    await writeLocal(JSON.stringify({ elections: [TEST_ELECTION_DATA.elections[0]], schemaVersion: 1 }));

    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded).toMatchObject({ error: { code: "REGISTRY_CONFIG_INVALID" }, ok: false });
    expect(!loaded.ok && "violations" in loaded.error ? loaded.error.violations : []).toContain("INVALID_CURRENT_COUNT");
  });

  it("refuses a local election with the id of a tracked election", async () => {
    await writeLocal(JSON.stringify({ elections: [{ ...LOCAL_ELECTION, electionId: "test-tracked-current" }], schemaVersion: 1 }));

    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded).toMatchObject({ error: { code: "REGISTRY_CONFIG_INVALID" }, ok: false });
    expect(!loaded.ok && "violations" in loaded.error ? loaded.error.violations : []).toContain("DUPLICATE_ELECTION_ID");
  });

  it("refuses a local election that breaks the contract of the registry", async () => {
    await writeLocal(JSON.stringify({ elections: [{ ...LOCAL_ELECTION, electionDate: "not a date" }], schemaVersion: 1 }));

    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded).toMatchObject({ error: { code: "REGISTRY_CONFIG_INVALID" }, ok: false });
  });

  it.each([
    ["text that is not JSON", "{ not json", "LOCAL_REGISTRY_JSON_INVALID"],
    ["a list instead of an object", "[]", "LOCAL_REGISTRY_SHAPE_INVALID"],
    ["another schema version", JSON.stringify({ elections: [], schemaVersion: 2 }), "LOCAL_REGISTRY_SHAPE_INVALID"],
    ["elections that are not a list", JSON.stringify({ elections: {}, schemaVersion: 1 }), "LOCAL_REGISTRY_SHAPE_INVALID"],
  ])("stops, and does not skip the file, for %s", async (_label, content, code) => {
    await writeLocal(content);

    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded).toMatchObject({ error: { code }, ok: false });
  });

  it("stops when the local file cannot be read", async () => {
    // A folder in the place of the file: it exists but is not readable as a file.
    await mkdir(join(workspace, "data", "real", ...LOCAL_ELECTIONS_RELATIVE_PATH.split("/")), { recursive: true });

    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded).toMatchObject({ error: { code: "LOCAL_REGISTRY_UNREADABLE" }, ok: false });
  });

  it("does not hide a broken tracked registry behind a good local file", async () => {
    await writeFile(join(workspace, "config", "election", "elections.json"), "{ not json");
    await writeLocal(JSON.stringify({ elections: [LOCAL_ELECTION], schemaVersion: 1 }));

    const loaded = await readRegistryWithLocalElections({ workspaceRoot: workspace });

    expect(loaded).toMatchObject({ error: { code: "REGISTRY_JSON_INVALID" }, ok: false });
  });
});
