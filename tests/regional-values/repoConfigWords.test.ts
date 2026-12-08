import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { NeutralityConfig } from "@ehime-vote-navigator/contracts";
import { inspectGuidance } from "@ehime-vote-navigator/domain";
import { beforeAll, describe, expect, it } from "vitest";

import { loadBuildConfig, loadNeutralityConfig } from "../../apps/api/src/regional-values/build/loadConfig.js";
import { factNumeralsOf, runDraftChecks } from "../../apps/api/src/regional-values/draft/checks.js";
import type { DraftCheckConfig } from "../../apps/api/src/regional-values/draft/checks.js";
import { DraftRunSettingsSchema } from "../../apps/api/src/regional-values/draftCli.js";
import type { DraftRunSettings } from "../../apps/api/src/regional-values/draftCli.js";
import { loadFixtureGuidance } from "../harness/regional-values/contentFixtures.js";
import { ADDED_FACTS, factsOfCards, ISSUE_SPECS } from "../harness/regional-values/fixtureIssueRecords.js";

/**
 * Task 13.1: what the word lists of the settings do in the checks of an issue candidate (`runDraftChecks`) and of a guidance
 * question, with the decisions of the user of 2026-12-08 (human-approval-review.md 12.3 and 12.4).
 *
 * A word is matched as a part of a text (NFKC), so it can fail a sentence that does not mean it, and a cause that no word of the
 * list names passes. Both kinds that are known are pinned below, so that a change of a list or of a check shows here and in the
 * review document at once. A failure only sends the draft back (it is not saved); a pass is still read by a person.
 *
 * The settings are those in force: the approved files of `config/regional-values/` once the record of their approval is there,
 * and the candidate of `records/config-candidate/` before.
 */

const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const RECORDS = join(REPOSITORY, ".kiro", "specs", "regional-values-map", "records");
const DIRECTORY = existsSync(join(RECORDS, "word-lists-approval.json"))
  ? join(REPOSITORY, "config", "regional-values")
  : join(RECORDS, "config-candidate");

const FACT_2023 = "fixture-fact-population-2023-v1";
const FACT_2024 = "fixture-fact-population-2024-v1";
const FACT_ACTIVITIES = "fixture-fact-population-v1";

type Sentence = { text: string; groundFactIds: string[] };
type Direction = { label: string; description: string; category: string; status: string };
type Candidate = Record<string, unknown> & {
  statement: string;
  factSummary: Sentence[];
  background: Sentence[];
  additionalChecks: string[];
  decisionScenes: string[];
  responseDirections: Direction[];
};

type Settings = Readonly<{
  neutrality: NeutralityConfig;
  draft: DraftRunSettings;
  checks: DraftCheckConfig;
  facts: Awaited<ReturnType<typeof factsOfCards>>;
}>;

let loaded: Settings | undefined;

function settings(): Settings {
  if (loaded === undefined) {
    throw new Error("The settings are not loaded");
  }
  return loaded;
}

/** The fictional issue of the population theme: two facts of one area in two years, and one more fact. */
function spec(): (typeof ISSUE_SPECS)[number] {
  const found = ISSUE_SPECS.find((item) => item.issueId === "fixture-issue-population-v1");
  if (found === undefined) {
    throw new Error("The fictional issue of the population theme is missing");
  }
  return found;
}

beforeAll(async () => {
  const neutrality = await loadNeutralityConfig(DIRECTORY);
  const build = await loadBuildConfig(DIRECTORY);
  if (!neutrality.ok || !build.ok) {
    throw new Error(`The settings of ${DIRECTORY} do not read`);
  }
  const draft = DraftRunSettingsSchema.parse(JSON.parse(await readFile(join(DIRECTORY, "draft.json"), "utf8")) as unknown);
  const registry = [...(await factsOfCards()), ...ADDED_FACTS];
  const factIds = spec().factIds;
  loaded = {
    neutrality: neutrality.value,
    draft,
    checks: {
      neutrality: neutrality.value,
      properNouns: build.value.properNouns,
      sentenceMaxChars: draft.sentenceMaxChars,
      words: { causalWords: draft.causalWords, hedgeEndings: draft.hedgeEndings, comparisonWords: draft.comparisonWords },
    },
    facts: registry.filter((fact) => factIds.includes(fact.factId)),
  };
});

function base(): Candidate {
  return structuredClone(spec().candidate) as Candidate;
}

/** The violations of a candidate as `CHECK:target`. */
function violationsOf(candidate: Candidate, checks: DraftCheckConfig = settings().checks): string[] {
  const { draft, facts } = settings();
  const result = runDraftChecks(JSON.stringify(candidate), {
    task: "ISSUE_CANDIDATE",
    dataKind: "FIXTURE",
    config: checks,
    evidence: [],
    facts,
    themes: draft.themes,
    factNumerals: factNumeralsOf(facts),
    today: "2026-01-04",
  });
  return result.ok ? [] : result.violations.map((item) => `${item.check}:${item.target}`);
}

function withStatement(text: string): Candidate {
  const candidate = base();
  candidate.statement = text;
  return candidate;
}

/** The first sentence of the summary, on the fact of 2023 unless other grounds are given. */
function withSummary(text: string, grounds: string[] = [FACT_2023]): Candidate {
  const candidate = base();
  candidate.factSummary = [{ text, groundFactIds: grounds }, ...candidate.factSummary.slice(1)];
  return candidate;
}

function withBackground(text: string): Candidate {
  const candidate = base();
  candidate.background = [{ text, groundFactIds: [FACT_ACTIVITIES] }];
  return candidate;
}

function withAdditionalCheck(text: string): Candidate {
  const candidate = base();
  candidate.additionalChecks = [text, ...candidate.additionalChecks.slice(1)];
  return candidate;
}

function withDecisionScene(text: string): Candidate {
  const candidate = base();
  candidate.decisionScenes = [text, ...candidate.decisionScenes.slice(1)];
  return candidate;
}

function withDescription(index: number, description: string): Candidate {
  const candidate = base();
  candidate.responseDirections = candidate.responseDirections.map((direction, at) => (at === index ? { ...direction, description } : direction));
  return candidate;
}

/** A sentence of the summary on the fact of 2023, with a phrase at its end. */
function summaryEndingWith(phrase: string): Candidate {
  return withSummary(`架空市あおばの参加者は、2023年度が延べ480人で、${phrase}。`);
}

const BODY = "架空市あおばでは、地域の集まりへの参加が減っている";

/** 2026-12-08: the four endings recommended, the two that were to be judged, and the plain form. */
const APPROVED_ENDINGS = [
  "可能性があります",
  "可能性も考えられます",
  "可能性が考えられます",
  "可能性があると考えられます",
  "かもしれません",
  "のではないかと考えられます",
  "可能性がある",
];

/** The endings recommended against (C3). */
const REJECTED_ENDINGS = ["と考えられます", "と思われます", "でしょう", "ようです"];

describe("the word lists of 13.1 in the checks (decisions of 2026-12-08)", () => {
  it("let the fictional candidate pass as it is", () => {
    expect(violationsOf(base())).toEqual([]);
  });

  it("let the statement end with each approved ending, and with none of the others", () => {
    for (const ending of APPROVED_ENDINGS) {
      expect(violationsOf(withStatement(`${BODY}${ending}。`)), ending).toEqual([]);
    }
    for (const ending of REJECTED_ENDINGS) {
      expect(violationsOf(withStatement(`${BODY}${ending}。`)), ending).toEqual(["DR_HEDGE_REQUIRED:statement"]);
    }
  });

  it("fail a sentence with each causal word decided on 2026-12-08, and a cause with the ending of a hypothesis too", () => {
    const cases: readonly (readonly [string, Candidate, string])[] = [
      ["ためです", withBackground("参加が減ったのは、行事が減ったためです。"), "background[0]"],
      ["の影響で", withStatement("架空市あおばでは、行事の減少の影響で参加が減っている可能性があります。"), "statement"],
      ["の影響により", withStatement("架空市あおばでは、行事の減少の影響により参加が減っている可能性があります。"), "statement"],
      ["につながって", withStatement("架空市あおばでは、行事の減少が参加の減少につながっている可能性があります。"), "statement"],
      ["によるもの", withBackground("参加の減少は、行事の減少によるものです。"), "background[0]"],
      ["なので、", withBackground("行事が少ない地域なので、参加が減っています。"), "background[0]"],
      ["が原因（仮説の語尾があっても）", withStatement("架空市あおばでは、行事の減少が原因である可能性があります。"), "statement"],
    ];
    for (const [word, candidate, target] of cases) {
      expect(violationsOf(candidate), word).toEqual([`DR_CAUSAL_CLAIMS:${target}`]);
    }
  });

  it("let a hypothesis 「〜なのではないかと考えられます」 pass, because the causal word is 「なので、」 with its comma (2026-12-08, the policy for the contest)", () => {
    expect(violationsOf(withStatement("架空市あおばでは、参加の減少が課題なのではないかと考えられます。"))).toEqual([]);
  });

  it("ask for two facts in a sentence with each comparison word decided on 2026-12-08", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["超え", "基準を超えています"],
      ["との差", "前年度との差があります"],
      ["倍", "前年度の倍です"],
      ["最も", "最も多い年です"],
      ["最大", "最大の年です"],
      ["最小", "最小の年です"],
      ["一番", "一番多い年です"],
    ];
    for (const [word, phrase] of cases) {
      expect(violationsOf(summaryEndingWith(phrase)), word).toContain("DR_COMPARISON:factSummary[0]");
    }
    // Two facts of one area and one unit, with both years written.
    expect(violationsOf(withSummary("架空市あおばの参加者は、2023年度の延べ480人と2024年度の延べ420人との差があります。", [FACT_2023, FACT_2024]))).toEqual([]);
  });

  it("do not take a held word or a word recommended against for a comparison", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["並べ（保留）", "前年度と並べて示します"],
      ["多い", "多い年です"],
      ["増え", "前年度から増えています"],
      ["平均", "平均的な規模です"],
      ["全国", "全国でも見られる規模です"],
    ];
    for (const [word, phrase] of cases) {
      expect(violationsOf(summaryEndingWith(phrase)), word).toEqual([]);
    }
  });

  it("do not fail 「に投票」 in an issue candidate, and fail the words that urge a vote", () => {
    expect(violationsOf(withDecisionScene("地域の代表に投票する場面"))).toEqual([]);
    expect(violationsOf(withDecisionScene("投票しましょうと呼びかける場面"))).toEqual(["DR_FORBIDDEN_WORDS:decisionScenes[0]"]);
  });

  it("do not read 二次医療圏 and 一般 as numbers, which they would be without the exemption", () => {
    const { checks, neutrality } = settings();
    const cases: readonly (readonly [string, string])[] = [
      ["一般", "架空市あおばの一般の参加者は、2023年度が延べ480人です。"],
      ["二次医療圏", "架空市あおばを含む二次医療圏の参加者は、2023年度が延べ480人です。"],
    ];
    for (const [word, text] of cases) {
      expect(violationsOf(withSummary(text)), word).toEqual([]);
      const without: DraftCheckConfig = {
        ...checks,
        neutrality: { ...neutrality, numeralExemptWords: neutrality.numeralExemptWords.filter((item) => item !== word) },
      };
      expect(violationsOf(withSummary(text), without), word).toEqual(["DR_CANDIDATE_FACTS:factSummary[0]"]);
    }
  });

  it("take 愛媛県 for a proper noun of a sentence, and not for a name of the guidance check", () => {
    expect(violationsOf(withStatement("愛媛県の架空市あおばでは、地域の集まりへの参加が減っている可能性があります。"))).toEqual([
      "DR_CANDIDATE_FACTS:statement",
    ]);
    const [first] = loadFixtureGuidance();
    if (first === undefined) {
      throw new Error("The fictional guidance questions are missing");
    }
    const target = `${first.themeId}/${first.scene}`;
    const { neutrality } = settings();
    const asked = (text: string): string[] =>
      inspectGuidance([{ ...first, text }], neutrality).map((finding) => `${finding.code}:${finding.targetId}`);
    expect(asked("愛媛県の暮らしについて、確かめたいことは何ですか")).toEqual([]);
    expect(asked("松山市の暮らしについて、確かめたいことは何ですか")).toEqual([`FIXED_TEXT_INVALID:${target}`]);
    // Requirement 6.7 (c) names 「に投票」 for the guidance questions, so it stays in their list.
    expect(asked("どの候補に投票するか、何を確かめますか")).toEqual([`FIXED_TEXT_INVALID:${target}`]);
  });
});

describe("known over-detections: a sentence that does not mean the word still fails (human-approval-review.md 12.4)", () => {
  it("are these", () => {
    const cases: readonly (readonly [string, Candidate, string])[] = [
      ["によるもの（出典を示す）", withSummary("架空市あおばの参加者の数は、2023年度の調査によるものです。"), "DR_CAUSAL_CLAIMS:factSummary[0]"],
      ["ためです（目的を示す）", withBackground("この数を示すのは、集まりの続け方を考えるためです。"), "DR_CAUSAL_CLAIMS:background[0]"],
      ["超え（境をこえる）", summaryEndingWith("市の境を超えて集まります"), "DR_COMPARISON:factSummary[0]"],
      ["倍（倍率）", summaryEndingWith("倍率は示されていません"), "DR_COMPARISON:factSummary[0]"],
      ["より多（「により多くの」）", summaryEndingWith("時期により多くの人が集まります"), "DR_COMPARISON:factSummary[0]"],
      ["比較（比較的）", summaryEndingWith("比較的多いです"), "DR_COMPARISON:factSummary[0]"],
      ["保守（設備の手入れ）", withAdditionalCheck("集まりの場の設備の保守の状況を確かめる必要があります。"), "DR_FORBIDDEN_WORDS:additionalChecks[0]"],
      ["より（「より身近に」）", withDescription(0, "参加の機会をより身近にする取り組みです。"), "DR_DIRECTION_RULES:responseDirections[0].description"],
      ["だけ（「だけでなく」）", withDescription(1, "参加者だけでなく運営も支える取り組みです。"), "DR_DIRECTION_RULES:responseDirections[1].description"],
    ];
    for (const [word, candidate, expected] of cases) {
      expect(violationsOf(candidate), word).toEqual([expected]);
    }
  });
});

describe("known under-detections: a cause that no word of the list names passes the checks and is left to the review", () => {
  it("are these", () => {
    const cases: readonly (readonly [string, string])[] = [
      ["〜ため、", "行事が減ったため、参加が減っています。"],
      ["〜ので、", "行事が減ったので、参加が減っています。"],
      ["〜から、", "行事が減ったから、参加が減っています。"],
      ["これにより", "これにより、参加が減っています。"],
      // The word is 「なので、」: without the comma, the connection is not found (the price of letting 「〜なのではないか」 pass).
      ["〜なので（読点なし）", "行事が少ない地域なので参加が減っています。"],
    ];
    for (const [form, text] of cases) {
      expect(violationsOf(withBackground(text)), form).toEqual([]);
    }
  });
});

/** The words that fail any sentence of a candidate that has them: the causal words and the lists of `FORBIDDEN_LISTS` (checks.ts). */
function failingWords(): string[] {
  const { draft, neutrality } = settings();
  return [...draft.causalWords, ...neutrality.bannedWords, ...neutrality.loadedWords, ...Object.values(neutrality.wordCategories).flat()].filter(
    (word) => word !== "",
  );
}

describe("the word lists against each other", () => {
  it("have no approved ending that holds a word that fails a sentence or asks for two facts", () => {
    const { draft } = settings();
    const words = [...failingWords(), ...draft.comparisonWords];
    const found = draft.hedgeEndings.flatMap((ending) =>
      words.filter((word) => ending.normalize("NFKC").includes(word.normalize("NFKC"))).map((word) => `${ending}/${word}`),
    );
    expect(found).toEqual([]);
  });

  it("have one word that fails a sentence and can run into an approved ending, and it is known", () => {
    const { draft } = settings();
    const pairs = new Set<string>();
    for (const word of failingWords()) {
      const characters = Array.from(word.normalize("NFKC"));
      for (const ending of draft.hedgeEndings) {
        for (let start = 1; start < characters.length; start += 1) {
          if (ending.normalize("NFKC").startsWith(characters.slice(start).join(""))) {
            pairs.add(`${word}/${ending}`);
          }
        }
      }
    }
    // によるもの: 「〜によるものではないかと考えられます」 is a hypothesis of a cause and fails, as it should.
    // (「なので」 ran into 「のではないかと考えられます」 until it became 「なので、」 on 2026-12-08.)
    expect([...pairs]).toEqual(["によるもの/のではないかと考えられます"]);
  });
});
