import { access, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { encodeCanonicalJson, sha256Hex } from "@ehime-vote-navigator/domain";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { loadBuildConfig, loadMapConfig, loadNeutralityConfig } from "../../apps/api/src/regional-values/build/loadConfig.js";
import { runBuild } from "../../apps/api/src/regional-values/build/runBuild.js";
import { factNumeralsOf, runDraftChecks } from "../../apps/api/src/regional-values/draft/checks.js";
import { DraftRunSettingsSchema } from "../../apps/api/src/regional-values/draftCli.js";
import type { DraftRunSettings } from "../../apps/api/src/regional-values/draftCli.js";
import { createSafeLogger } from "../../apps/api/src/logging/safeLogger.js";
import { createBuildWorkspace } from "../harness/regional-values/buildWorkspace.js";
import type { BuildWorkspace } from "../harness/regional-values/buildWorkspace.js";
import { ADDED_FACTS, factsOfCards, ISSUE_SPECS } from "../harness/regional-values/fixtureIssueRecords.js";

/**
 * Task 13.1: the settings of the repository (`config/regional-values/neutrality.json`, `build.json`, `draft.json`).
 *
 *   - They are made only after a person approves their words and values, all three at once, with the record of the approval
 *     (`records/word-lists-approval.json`: the approver, the day, and the SHA-256 of the canonical JSON of the lists of causal words,
 *     hedge endings and comparison words, and of each file). Until then none of them is there.
 *   - The lists of causal words, hedge endings and comparison words are in `draft.json` (the settings that `draft run`, `issues export`
 *     and `build --draft-settings` read: `DraftRunSettingsSchema`), not in `neutrality.json`, whose contract has no place for them.
 *   - Before the approval, the candidate (`records/config-candidate/`: the values that the requirements and the design fix, and the
 *     words recommended for adoption) is checked the same way, so that what is approved is known to read and to let the fictional data
 *     pass: the build of the demo bundle from the fictional data, and the deterministic checks of the three fictional issues.
 *
 * The real repository is not written: the build runs in a temporary copy (`createBuildWorkspace`).
 */

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const CONFIG_DIR = join(REPOSITORY, "config", "regional-values");
const RECORDS = join(REPOSITORY, ".kiro", "specs", "regional-values-map", "records");
const CANDIDATE_DIR = join(RECORDS, "config-candidate");
const APPROVAL_FILE = join(RECORDS, "word-lists-approval.json");
const FILES = ["neutrality.json", "build.json", "draft.json"] as const;

const Hex = z.string().regex(/^[0-9a-f]{64}$/u);

/** The record of the approval of 13.1. */
const WordListsApprovalSchema = z
  .object({
    schemaVersion: z.literal(1),
    approverName: z.string().min(1).max(64),
    approvedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/u),
    /** The canonical JSON of `{ causalWords, hedgeEndings, comparisonWords }` of `draft.json` (design: 因果語・仮説語・比較語の承認の流れ). */
    wordListsSha256: Hex,
    /** The canonical JSON of each settings file, so that no approved value changes without a new approval. */
    configSha256: z.object({ "neutrality.json": Hex, "build.json": Hex, "draft.json": Hex }).strict(),
  })
  .strict();

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8")) as unknown;
}

/** The SHA-256 of the canonical JSON of the three lists that the design asks a person to approve. */
function wordListsSha256(settings: Pick<DraftRunSettings, "causalWords" | "hedgeEndings" | "comparisonWords">): string {
  return sha256Hex(encodeCanonicalJson({ causalWords: settings.causalWords, hedgeEndings: settings.hedgeEndings, comparisonWords: settings.comparisonWords }));
}

let workspace: BuildWorkspace | undefined;

afterEach(async () => {
  await workspace?.remove();
  workspace = undefined;
});

/** Reads a directory of settings with the loaders of the build and of `draft run`, and checks the fictional data with it. */
async function checkSettingsDirectory(directory: string): Promise<void> {
  const neutrality = await loadNeutralityConfig(directory);
  const build = await loadBuildConfig(directory);
  const draft = DraftRunSettingsSchema.safeParse(await readJson(join(directory, "draft.json")));
  expect(neutrality.ok, "neutrality.json").toBe(true);
  expect(build.ok, "build.json").toBe(true);
  expect(draft.success, "draft.json").toBe(true);
  if (!neutrality.ok || !build.ok || !draft.success) {
    return;
  }
  expect(build.value.requiredApprovers).toBe(1);

  // The demo bundle from the fictional data, with these settings and the map settings of the repository.
  const map = await loadMapConfig(CONFIG_DIR);
  expect(map.ok, "map.json").toBe(true);
  workspace = await createBuildWorkspace({ map: map.ok ? map.value : null, neutrality: neutrality.value, build: build.value });
  const result = await runBuild(
    { workspaceRoot: workspace.root, configDir: workspace.configDir, buildKind: "DEMO", dataMode: "FIXTURE", generatedAt: "2026-01-04T09:00:00Z" },
    { now: () => "2026-12-07T10:00:00+09:00", logger: createSafeLogger(() => undefined) },
  );
  expect(result.exitCode, result.report.findings.map((finding) => `${finding.code}:${finding.targetId}`).join(", ")).toBe(0);

  // The three fictional issues pass the deterministic checks of the draft process with these lists.
  const registry = [...(await factsOfCards()), ...ADDED_FACTS];
  const checks = {
    neutrality: neutrality.value,
    properNouns: build.value.properNouns,
    sentenceMaxChars: draft.data.sentenceMaxChars,
    words: { causalWords: draft.data.causalWords, hedgeEndings: draft.data.hedgeEndings, comparisonWords: draft.data.comparisonWords },
  };
  for (const spec of ISSUE_SPECS) {
    const facts = registry.filter((fact) => spec.factIds.includes(fact.factId));
    const checked = runDraftChecks(JSON.stringify(spec.candidate), {
      task: "ISSUE_CANDIDATE",
      dataKind: "FIXTURE",
      config: checks,
      evidence: [],
      facts,
      themes: draft.data.themes,
      factNumerals: factNumeralsOf(facts),
      today: "2026-01-04",
    });
    expect(checked.ok ? [] : checked.violations.map((item) => `${item.check}:${item.target}`), spec.issueId).toEqual([]);
  }
}

describe("the settings of the repository (13.1)", () => {
  it("are made all at once with the record of their approval, or not at all", async () => {
    const present = await Promise.all([...FILES.map((name) => exists(join(CONFIG_DIR, name))), exists(APPROVAL_FILE)]);
    expect(new Set(present).size, `neutrality.json, build.json, draft.json, word-lists-approval.json: ${present.join(", ")}`).toBe(1);
  });

  it("match the record of the approval, read, and let the fictional data pass, when they are there", async () => {
    if (!(await exists(APPROVAL_FILE))) {
      // Not approved yet: the candidate below is what is checked. (The test above makes sure that no settings file is there.)
      return;
    }
    const approval = WordListsApprovalSchema.parse(await readJson(APPROVAL_FILE));
    for (const name of FILES) {
      expect(sha256Hex(encodeCanonicalJson(await readJson(join(CONFIG_DIR, name)))), name).toBe(approval.configSha256[name]);
    }
    const draft = DraftRunSettingsSchema.parse(await readJson(join(CONFIG_DIR, "draft.json")));
    expect(wordListsSha256(draft)).toBe(approval.wordListsSha256);
    await checkSettingsDirectory(CONFIG_DIR);
  });
});

describe("the candidate of the settings (records/config-candidate, not approved)", () => {
  it("reads with the loaders and lets the fictional data pass", async () => {
    await checkSettingsDirectory(CANDIDATE_DIR);
  });

  it("holds no word or name of the test-only settings", async () => {
    const text = (await Promise.all(FILES.map((name) => readFile(join(CANDIDATE_DIR, name), "utf8")))).join("\n");
    for (const testOnly of ["試験候補甲", "試験政党乙", "ParX", "試験施策丙", "試験名称丁", "優劣語", "推奨語", "投票語", "2026-01-01.1"]) {
      expect(text, testOnly).not.toContain(testOnly);
    }
  });

  it("has every word of the three groups in the banned words and in the loaded words", async () => {
    const neutrality = await loadNeutralityConfig(CANDIDATE_DIR);
    expect(neutrality.ok).toBe(true);
    if (!neutrality.ok) {
      return;
    }
    const grouped = Object.values(neutrality.value.wordCategories).flat();
    expect(grouped.filter((word) => !neutrality.value.bannedWords.includes(word))).toEqual([]);
    expect(grouped.filter((word) => !neutrality.value.loadedWords.includes(word))).toEqual([]);
  });
});
