import { existsSync, readFileSync } from "node:fs";

import { ISODateSchema, NeutralityConfigSchema, THEME_IDS } from "@ehime-vote-navigator/contracts";
import type { Question, QuestionBank, ThemeId } from "@ehime-vote-navigator/contracts";
import { inspectQuestionBank } from "@ehime-vote-navigator/domain";
import { describe, expect, it } from "vitest";

import { UI_VALUE_AXES } from "./demoDilemmas.js";
import { DEMO_DILEMMAS_12 } from "./demoDilemmas12.js";
import { PUBLIC_QUESTION_SET } from "./questionSets.js";
import type { UiDilemmaQuestion } from "./uiTypes.js";

/*
 * 公開の画面の12問（架空のデモ。DEMO_DILEMMAS_12）の中立性の機械的な検査（コンテスト用の公開の前、2026-12-09）。
 * 人の中立性の承認（A7）の代わりにはならない。語の一覧は、13.1 で決めた設定（承認の記録があれば config/regional-values/、
 * なければ records/config-candidate/ の候補）を読む。
 * (a) 文の検査: 数値・年・地名・否定表現・排他の語・誘導や推奨の語・名前・軸の名前を書かない。状況は1文で、A・Bの長さは近い。
 * (b) 既存の質問バンクの検査（inspectQuestionBank）を、12問を v1 の優先条件質問の形に写して当てる
 *     （drafts/regionalDilemmas.draft.test.ts と同じ写し方）。違反は「承認がない」ことだけになる。
 */

const REPOSITORY = new URL("../../../../../", import.meta.url);
const RECORDS = new URL(".kiro/specs/regional-values-map/records/", REPOSITORY);
const CONFIG_DIRECTORY = existsSync(new URL("word-lists-approval.json", RECORDS))
  ? new URL("config/regional-values/", REPOSITORY)
  : new URL("config-candidate/", RECORDS);
const CONFIG = NeutralityConfigSchema.parse(JSON.parse(readFileSync(new URL("neutrality.json", CONFIG_DIRECTORY), "utf8")));

/** 数値ではない語（設定の例外語と、「一人ひとり」。どちらも数を述べない） */
const NOT_NUMERALS = [...CONFIG.numeralExemptWords, "一人ひとり"];

const THEME_LABELS: Readonly<Record<ThemeId, string>> = {
  TRANSPORT: "地域交通",
  EDUCATION_CHILDCARE: "教育・子育て",
  ECONOMY_EMPLOYMENT: "地域経済・雇用",
  HEALTHCARE_WELFARE: "医療・福祉",
  DISASTER_PREVENTION: "防災",
  POPULATION_REVITALIZATION: "人口減少・地域活性化",
};

function textsOf(question: UiDilemmaQuestion): readonly string[] {
  return [question.situation, question.optionA.text, question.optionB.text];
}

function lengthOf(text: string): number {
  return Array.from(text.trim()).length;
}

function withoutWords(text: string, words: readonly string[]): string {
  return words.reduce((rest, word) => rest.replaceAll(word, ""), text);
}

const TRADEOFF_LABELS = ["方向Aを強く優先", "方向Aをやや優先", "どちらも同じくらい大切", "方向Bをやや優先", "方向Bを強く優先"] as const;

type TradeoffQuestion = Extract<Question, { kind: "TRADEOFF" }>;

/** 1問を、既存の検査が読む v1 の優先条件質問の形に写す（v2 にない項目は、検査の対象にならない既定の値） */
function shadowOf(question: UiDilemmaQuestion, premise: string): TradeoffQuestion {
  return {
    questionId: question.questionId,
    dataKind: "REAL_AI",
    author: "AI_DRAFT",
    createdOn: ISODateSchema.parse("2026-12-09"),
    version: 1,
    kind: "TRADEOFF",
    themeId: question.themeId,
    text: question.situation,
    explanation: question.situation,
    opinionLabels: [...TRADEOFF_LABELS],
    unsureLabel: "わからない",
    declineLabel: "回答しない",
    weight: 1,
    swapDirections: false,
    premise,
    directionA: { text: question.optionA.text, category: "NEUTRAL" },
    directionB: { text: question.optionB.text, category: "NEUTRAL" },
    approval: null,
  };
}

function violationsOf(questions: readonly UiDilemmaQuestion[]): readonly string[] {
  const bank: QuestionBank = {
    schemaVersion: 1,
    dataKind: "REAL_AI",
    themes: THEME_IDS.map((themeId) => ({ themeId, label: THEME_LABELS[themeId] })),
    questions: questions.map((question) => shadowOf(question, CONFIG.premiseTemplates[0] ?? "")),
    diagnosticSets: [],
  };
  const result = inspectQuestionBank(bank, { config: CONFIG, factNumerals: new Set() });
  return result.ok
    ? []
    : result.error.violations.map((violation) => `${violation.check}:${"questionId" in violation ? violation.questionId : violation.setKind}`);
}

describe("公開の画面の12問（架空のデモ）: 中立性の機械的な検査", () => {
  it("検査するのは、公開の画面の質問そのもの（12問、すべて架空のデモ）", () => {
    expect(PUBLIC_QUESTION_SET.questions).toBe(DEMO_DILEMMAS_12);
    expect(DEMO_DILEMMAS_12).toHaveLength(12);
    expect(DEMO_DILEMMAS_12.every((question) => question.isDemo)).toBe(true);
  });

  it("状況文と考え方の文に、数値・年・地名・否定表現・排他の語・誘導や推奨の語・候補者や政党の名前・軸の名前を書かない", () => {
    const axisLabels = UI_VALUE_AXES.map((axis) => axis.label);
    const leading = [
      ...CONFIG.bannedWords,
      ...CONFIG.loadedWords,
      ...Object.values(CONFIG.wordCategories).flat(),
      ...CONFIG.choiceEncouragingWords,
      ...CONFIG.disparagingWords,
    ];
    const names = [...CONFIG.candidateAndPartyNames, ...CONFIG.incumbencyWords, ...CONFIG.policyNames, ...CONFIG.guidanceNames, "愛媛県", ...axisLabels];
    for (const question of DEMO_DILEMMAS_12) {
      for (const text of textsOf(question)) {
        expect(text, text).not.toMatch(/[0-9０-９]/u);
        expect(withoutWords(text, NOT_NUMERALS), text).not.toMatch(/[〇一二三四五六七八九十百千万億]/u);
        expect(text, text).not.toMatch(/令和|平成|昭和|西暦|年度/u);
        for (const word of [...CONFIG.negationWords, ...CONFIG.exclusiveWords, ...leading, ...names]) {
          expect(text.includes(word), `${question.questionId}: ${word}`).toBe(false);
        }
        expect(text, text).not.toMatch(/投票|候補者|政党|一致率|一致度|順位|ランキング/u);
      }
    }
  });

  it("状況文は「ある町／地域で」で始まる1文（60字以内）で、話し合いの場面として書く。A・Bは60字以内で、長さの差は設定の上限以内", () => {
    for (const question of DEMO_DILEMMAS_12) {
      const sentences = question.situation.split(/[。？！]/u).filter((sentence) => sentence.trim() !== "");
      expect(sentences, question.questionId).toHaveLength(1);
      expect(question.situation, question.questionId).toMatch(/^ある(町|地域)で、/u);
      expect(question.situation.endsWith("話し合っています。"), question.questionId).toBe(true);
      expect(lengthOf(question.situation), question.questionId).toBeLessThanOrEqual(60);
      const a = lengthOf(question.optionA.text);
      const b = lengthOf(question.optionB.text);
      expect(Math.max(a, b), question.questionId).toBeLessThanOrEqual(60);
      expect(Math.abs(a - b), question.questionId).toBeLessThanOrEqual(CONFIG.directionLengthDiffMax);
    }
  });

  it("既存の質問バンクの検査を当てると、違反は承認がないこと（REVIEW_APPROVAL）の12件だけ", () => {
    expect(violationsOf(DEMO_DILEMMAS_12)).toEqual(DEMO_DILEMMAS_12.map((question) => `REVIEW_APPROVAL:${question.questionId}`));
  });

  it("写した形でも検査は空ではない: 否定表現、排他の語、誘導の語を入れると、その検査が違反を出す", () => {
    const [first, ...rest] = DEMO_DILEMMAS_12;
    if (first === undefined) {
      throw new Error("the demo set is empty");
    }
    const cases: readonly Readonly<{ check: string; question: UiDilemmaQuestion }>[] = [
      { check: "POSITIVE_FRAMING", question: { ...first, optionB: { ...first.optionB, text: "路線を残すのではなく、利用が多い路線の便を増やす" } } },
      { check: "NON_EXCLUSIVE", question: { ...first, optionA: { ...first.optionA, text: "利用が少ない地域だけに路線を残す" } } },
      { check: "LOADED_TERMS", question: { ...first, optionA: { ...first.optionA, text: "最善の方法として、利用が少ない地域にも路線を残す" } } },
    ];
    for (const { check, question } of cases) {
      expect(violationsOf([question, ...rest]), check).toContain(`${check}:${first.questionId}`);
    }
  });
});
