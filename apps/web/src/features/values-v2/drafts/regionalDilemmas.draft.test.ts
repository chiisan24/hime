import { readFileSync } from "node:fs";

import { ISODateSchema, NeutralityConfigSchema, THEME_IDS } from "@ehime-vote-navigator/contracts";
import type { Question, QuestionBank, ThemeId } from "@ehime-vote-navigator/contracts";
import { inspectQuestionBank } from "@ehime-vote-navigator/domain";
import { levelOf } from "@ehime-vote-navigator/domain/regional-values";
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { computeValueAxes } from "../axisAnalysis.js";
import { DEMO_DILEMMAS, DILEMMA_SCALE, UI_VALUE_AXES } from "../demoDilemmas.js";
import type { DilemmaAnswer, DilemmaAnswers, UiAxisResult, UiDilemmaQuestion, UiValueAxisId } from "../uiTypes.js";
import { DRAFT_REGIONAL_DILEMMAS, DRAFT_THEME_IDS } from "./regionalDilemmas.draft.js";

/*
 * 地域課題に基づく v2 の質問の下書き（未承認。6テーマに2問ずつ、12問）の検査。下書きを画面へ反映する前の確認で、承認の代わりにはならない。
 * 1. 構造: 6テーマに2問ずつ。各軸が4問に現れ、2回はA側、2回はB側（既存の計算の前提）。
 *    12問が比べる軸の組はすべて違い、どの軸も3つ以上のテーマに出る（1つのテーマに偏らない）。
 * 2. 計算: 既存の computeValueAxes をそのまま使う。全問同じ答え、全問スキップ、答え直し、AとBの入れ替えでの性質を、
 *    仕様（records/values-v2-axis-analysis.md の2と3）から書いた式と比べる（属性テスト）。
 * 3. 中立性: (a) v2 の仮データと同じ文の検査に、地名、漢数字、軸の名前などを足したもの。
 *    (b) 既存の質問バンクの検査（inspectQuestionBank）を、下書きの文を v1 の優先条件質問の形に写して当てる。
 *    語の一覧は試験用（tests/harness/regional-values/test-config/neutrality.json）で、13.1 の承認済みの一覧ではない。
 */

const DRAFT = DRAFT_REGIONAL_DILEMMAS;
/** 1つのテーマの質問の数 */
const PER_THEME = 2;
/** 各軸が考え方A側（とB側）に出る回数 */
const PER_SIDE = 2;
const REPOSITORY = new URL("../../../../../../", import.meta.url);
const TEST_CONFIG = NeutralityConfigSchema.parse(
  JSON.parse(readFileSync(new URL("tests/harness/regional-values/test-config/neutrality.json", REPOSITORY), "utf8")),
);

/** 契約のテーマ名（質問バンクのテーマ定義と同じ文言） */
const THEME_LABELS: Readonly<Record<ThemeId, string>> = {
  TRANSPORT: "地域交通",
  EDUCATION_CHILDCARE: "教育・子育て",
  ECONOMY_EMPLOYMENT: "地域経済・雇用",
  HEALTHCARE_WELFARE: "医療・福祉",
  DISASTER_PREVENTION: "防災",
  POPULATION_REVITALIZATION: "人口減少・地域活性化",
};

/** 回答の符号つきの値（仕様の2の表） */
const SIGNED: Readonly<Record<string, number>> = { A_STRONG: 2, A_LEAN: 1, BALANCED: 0, B_LEAN: -1, B_STRONG: -2 };
/** 段階の境目（仕様の3。config/regional-values/map.json と同じ値であることは axisAnalysis.test.ts が確かめる） */
const THRESHOLDS = { t1: 50, t2: 150 } as const;
const PARAMETERS = { seed: 20_261_204, numRuns: 300 };

const CODES = DILEMMA_SCALE.map((option) => option.code);
const ANSWER_VALUES: readonly DilemmaAnswer[] = [...CODES, "SKIPPED"];

function answersOf(values: readonly (DilemmaAnswer | undefined)[], questions: readonly UiDilemmaQuestion[] = DRAFT): DilemmaAnswers {
  const answers: Record<string, DilemmaAnswer> = {};
  questions.forEach((question, index) => {
    const value = values[index];
    if (value !== undefined) {
      answers[question.questionId] = value;
    }
  });
  return answers;
}

/** 12問それぞれに、5段階・スキップ・未回答（キーなし）のどれかを割り当てる */
const answersArbitrary: fc.Arbitrary<DilemmaAnswers> = fc
  .tuple(...DRAFT.map(() => fc.option(fc.constantFrom(...ANSWER_VALUES), { nil: undefined })))
  .map((values) => answersOf(values));

/** 12問すべてを5段階で答える */
const completeAnswersArbitrary: fc.Arbitrary<DilemmaAnswers> = fc
  .tuple(...DRAFT.map(() => fc.constantFrom(...CODES)))
  .map((values) => answersOf(values));

function analyze(answers: DilemmaAnswers, questions: readonly UiDilemmaQuestion[] = DRAFT): readonly UiAxisResult[] {
  const computed = computeValueAxes({ questions, axes: UI_VALUE_AXES, answers });
  if (computed.status !== "ANALYZED") {
    throw new Error(`the draft questions must be analyzable: ${JSON.stringify(computed.issues)}`);
  }
  return computed.values;
}

/** 軸が現れる質問と、その側（質問の提示順） */
function linksOf(axisId: UiValueAxisId): readonly Readonly<{ question: UiDilemmaQuestion; side: "A" | "B" }>[] {
  return DRAFT.flatMap((question) => [
    ...(question.optionA.valueAxisId === axisId ? [{ question, side: "A" as const }] : []),
    ...(question.optionB.valueAxisId === axisId ? [{ question, side: "B" as const }] : []),
  ]);
}

/** 仕様の寄与（A側は回答値、B側は符号を反転）。スキップと未回答は寄与なし */
function contributionsOf(axisId: UiValueAxisId, answers: DilemmaAnswers): number[] {
  return linksOf(axisId).flatMap(({ question, side }) => {
    const answer = answers[question.questionId];
    if (answer === undefined || answer === "SKIPPED") {
      return [];
    }
    const signed = SIGNED[answer] ?? Number.NaN;
    return [side === "A" ? signed : 0 - signed];
  });
}

/** 仕様の丸め R(n, m) = floor((200n + m) / (2m)) と、段階の判定 */
function levelFromContributions(contributions: readonly number[]): number {
  const n = contributions.reduce((sum, value) => sum + value, 0);
  const m = contributions.length;
  return levelOf(Math.floor((200 * n + m) / (2 * m)), THRESHOLDS.t1, THRESHOLDS.t2);
}

function levelsOf(values: readonly UiAxisResult[]): Record<string, string> {
  return Object.fromEntries(
    values.map((value) => [value.axisId, value.state === "DETERMINED" ? `${value.level}/${value.usableQuestions}` : value.state]),
  );
}

/** 考え方AとBを入れ替えた質問 */
function swapped(question: UiDilemmaQuestion): UiDilemmaQuestion {
  return { ...question, optionA: question.optionB, optionB: question.optionA };
}

const MIRRORED: Readonly<Record<string, DilemmaAnswer>> = {
  A_STRONG: "B_STRONG",
  A_LEAN: "B_LEAN",
  BALANCED: "BALANCED",
  B_LEAN: "A_LEAN",
  B_STRONG: "A_STRONG",
  SKIPPED: "SKIPPED",
};

/** 質問が比べる2つの軸の組（順序を除いた名前） */
function pairOf(question: UiDilemmaQuestion): string {
  return [question.optionA.valueAxisId, question.optionB.valueAxisId].sort().join("|");
}

describe("地域課題に基づく v2 の質問の下書き（未承認）: 構造", () => {
  it("6テーマに2問ずつ、人口減少・地域活性化 → 防災 → 教育・子育て → 地域交通 → 地域経済・雇用 → 医療・福祉 の順に並ぶ。デモの質問とは別のIDで、デモ用の表示のまま", () => {
    expect(DRAFT_THEME_IDS).toEqual([
      "POPULATION_REVITALIZATION",
      "DISASTER_PREVENTION",
      "EDUCATION_CHILDCARE",
      "TRANSPORT",
      "ECONOMY_EMPLOYMENT",
      "HEALTHCARE_WELFARE",
    ]);
    // 契約の6テーマを、すべて使う
    expect([...DRAFT_THEME_IDS].sort()).toEqual([...THEME_IDS].sort());
    expect(DRAFT).toHaveLength(DRAFT_THEME_IDS.length * PER_THEME);
    expect(DRAFT.map((question) => question.themeId)).toEqual(
      DRAFT_THEME_IDS.flatMap((themeId) => Array.from({ length: PER_THEME }, () => themeId)),
    );
    expect(new Set(DRAFT.map((question) => question.questionId)).size).toBe(DRAFT.length);
    const demoIds = new Set(DEMO_DILEMMAS.map((question) => question.questionId));
    expect(DRAFT.filter((question) => demoIds.has(question.questionId))).toEqual([]);
    expect(DRAFT.every((question) => question.isDemo)).toBe(true);
    for (const question of DRAFT) {
      expect(question.themeLabel, question.questionId).toBe(THEME_LABELS[question.themeId]);
    }
  });

  it("既存の6軸だけを使い、各軸が4問に現れ、2回はA側、2回はB側になる。AとBには別の軸を割り当てる", () => {
    const axisIds = new Set<string>(UI_VALUE_AXES.map((axis) => axis.axisId));
    for (const question of DRAFT) {
      expect(axisIds.has(question.optionA.valueAxisId), question.questionId).toBe(true);
      expect(axisIds.has(question.optionB.valueAxisId), question.questionId).toBe(true);
      expect(question.optionA.valueAxisId, question.questionId).not.toBe(question.optionB.valueAxisId);
    }
    for (const axis of UI_VALUE_AXES) {
      expect(DRAFT.filter((question) => question.optionA.valueAxisId === axis.axisId), axis.axisId).toHaveLength(PER_SIDE);
      expect(DRAFT.filter((question) => question.optionB.valueAxisId === axis.axisId), axis.axisId).toHaveLength(PER_SIDE);
    }
  });

  it("12問が比べる軸の組はすべて違い（同じ2軸を2回比べない）、組をたどると6軸がすべてつながる", () => {
    const pairs = DRAFT.map(pairOf);
    expect(new Set(pairs).size).toBe(DRAFT.length);
    // 比べた組でつながる軸を、最初の軸からたどる
    const reached = new Set<string>([UI_VALUE_AXES[0]?.axisId ?? ""]);
    let grown = true;
    while (grown) {
      grown = false;
      for (const question of DRAFT) {
        const { valueAxisId: a } = question.optionA;
        const { valueAxisId: b } = question.optionB;
        if (reached.has(a) !== reached.has(b)) {
          reached.add(a);
          reached.add(b);
          grown = true;
        }
      }
    }
    expect([...reached].sort()).toEqual(UI_VALUE_AXES.map((axis) => axis.axisId).sort());
  });

  it("どの軸も3つ以上のテーマに出る。同じテーマで同じ軸が2回出るのは、教育・子育ての個人の可能性（既存の2問）だけ", () => {
    for (const axis of UI_VALUE_AXES) {
      const themes = new Set(linksOf(axis.axisId).map(({ question }) => question.themeId));
      expect(themes.size, axis.axisId).toBeGreaterThanOrEqual(3);
    }
    const repeated = DRAFT_THEME_IDS.flatMap((themeId) =>
      UI_VALUE_AXES.filter(
        (axis) => linksOf(axis.axisId).filter(({ question }) => question.themeId === themeId).length > 1,
      ).map((axis) => `${themeId}:${axis.axisId}`),
    );
    expect(repeated).toEqual(["EDUCATION_CHILDCARE:OPPORTUNITY"]);
  });

  it("既存の6問（2026-11-30の下書き）は前半の6問として、IDも軸の向きも変えずに残り、足した6問は3テーマ×4問の試作で足した6問の軸の組と向きを使う", () => {
    const axesOf = (question: UiDilemmaQuestion) => [question.questionId, question.optionA.valueAxisId, question.optionB.valueAxisId];
    expect(DRAFT.slice(0, 6).map(axesOf)).toEqual([
      ["draft-v2-population-services", "INFRASTRUCTURE", "FAIRNESS"],
      ["draft-v2-population-horizon", "FUTURE", "STABILITY"],
      ["draft-v2-disaster-evacuation", "COMMUNITY", "INFRASTRUCTURE"],
      ["draft-v2-disaster-priority", "FAIRNESS", "FUTURE"],
      ["draft-v2-education-schools", "OPPORTUNITY", "COMMUNITY"],
      ["draft-v2-education-support", "STABILITY", "OPPORTUNITY"],
    ]);
    // 括弧内は、もとにした試作の質問（2026-12-04）
    expect(DRAFT.slice(6).map(axesOf)).toEqual([
      ["draft-v2-transport-support", "COMMUNITY", "STABILITY"], // （身近な店と移動）
      ["draft-v2-transport-future", "INFRASTRUCTURE", "FUTURE"], // （学びの環境）
      ["draft-v2-economy-jobs", "FUTURE", "OPPORTUNITY"], // （働く場）
      ["draft-v2-economy-support", "FAIRNESS", "COMMUNITY"], // （学びの内容）
      ["draft-v2-healthcare-burden", "STABILITY", "INFRASTRUCTURE"], // （地震への備え）
      ["draft-v2-healthcare-workers", "OPPORTUNITY", "FAIRNESS"], // （防災の学び）
    ]);
  });
});

describe("地域課題に基づく v2 の質問の下書き（未承認）: 既存の計算（computeValueAxes）との整合", () => {
  it("どの回答でも誤りにならず、各軸の根拠は、その軸がA側に出る2問とB側に出る2問になる", () => {
    fc.assert(
      fc.property(answersArbitrary, (answers) => {
        for (const value of analyze(answers)) {
          expect(value.evidence.map((item) => item.side).sort(), value.axisId).toEqual(["A", "A", "B", "B"]);
        }
      }),
      PARAMETERS,
    );
  });

  it("全問を同じ5段階で答えると、6軸とも4問から計算して傾き0になる（全問A、全問B、全問「同程度」を含む）", () => {
    for (const code of CODES) {
      for (const value of analyze(answersOf(DRAFT.map(() => code)))) {
        expect(value.state, `${code} ${value.axisId}`).toBe("DETERMINED");
        expect(value.state === "DETERMINED" ? [value.level, value.usableQuestions] : null, `${code} ${value.axisId}`).toEqual([
          0,
          PER_SIDE * 2,
        ]);
      }
    }
  });

  it("全問スキップと全問未回答では、どの軸も分析できない（0点にしない）。理由はスキップと未回答で分ける", () => {
    for (const value of analyze(answersOf(DRAFT.map(() => "SKIPPED")))) {
      expect(value).toMatchObject({ state: "UNDETERMINED", reasons: ["SKIPPED"] });
    }
    for (const value of analyze({})) {
      expect(value).toMatchObject({ state: "UNDETERMINED", reasons: ["UNANSWERED"] });
    }
  });

  it("各軸の水準は、その軸の4問の寄与だけから、仕様の丸めと段階で決まる（属性テスト）", () => {
    fc.assert(
      fc.property(answersArbitrary, (answers) => {
        const values = analyze(answers);
        UI_VALUE_AXES.forEach((axis, index) => {
          const value = values[index];
          const contributions = contributionsOf(axis.axisId, answers);
          expect(value?.axisId).toBe(axis.axisId);
          if (contributions.length === 0) {
            expect(value?.state, axis.axisId).toBe("UNDETERMINED");
            return;
          }
          expect(value?.state, axis.axisId).toBe("DETERMINED");
          if (value?.state === "DETERMINED") {
            expect(value.level, axis.axisId).toBe(levelFromContributions(contributions));
            expect(value.usableQuestions, axis.axisId).toBe(contributions.length);
          }
        });
      }),
      PARAMETERS,
    );
  });

  it("すべて回答すると6軸の寄与の合計は0になり、どの回答でも、分析できた軸をすべて外側（+1以上）や内側（−1以下）にはできない（属性テスト）", () => {
    fc.assert(
      fc.property(completeAnswersArbitrary, (answers) => {
        const total = UI_VALUE_AXES.reduce(
          (sum, axis) => sum + contributionsOf(axis.axisId, answers).reduce((inner, value) => inner + value, 0),
          0,
        );
        expect(total).toBe(0);
      }),
      PARAMETERS,
    );
    fc.assert(
      fc.property(answersArbitrary, (answers) => {
        const levels = analyze(answers).flatMap((value) => (value.state === "DETERMINED" ? [value.level] : []));
        if (levels.length > 0) {
          expect(levels.every((level) => level >= 1)).toBe(false);
          expect(levels.every((level) => level <= -1)).toBe(false);
        }
      }),
      PARAMETERS,
    );
  });

  it("1問の回答を変えると、その質問の2つの軸だけが変わりうる（ほかの4軸は変わらない。属性テスト）", () => {
    fc.assert(
      fc.property(
        answersArbitrary,
        fc.integer({ min: 0, max: DRAFT.length - 1 }),
        fc.option(fc.constantFrom(...ANSWER_VALUES), { nil: undefined }),
        (answers, index, replacement) => {
          const question = DRAFT[index];
          if (question === undefined) {
            throw new Error("the index is out of the draft");
          }
          const changed: Record<string, DilemmaAnswer> = { ...answers };
          delete changed[question.questionId];
          if (replacement !== undefined) {
            changed[question.questionId] = replacement;
          }
          const before = levelsOf(analyze(answers));
          const after = levelsOf(analyze(changed));
          const touched = new Set<string>([question.optionA.valueAxisId, question.optionB.valueAxisId]);
          for (const axis of UI_VALUE_AXES) {
            if (!touched.has(axis.axisId)) {
              expect(after[axis.axisId], axis.axisId).toBe(before[axis.axisId]);
            }
          }
        },
      ),
      PARAMETERS,
    );
  });

  it("考え方AとBを入れ替え、回答も左右を入れ替えると、どの軸の結果も同じになる（属性テスト）", () => {
    fc.assert(
      fc.property(answersArbitrary, (answers) => {
        const mirrored: Record<string, DilemmaAnswer> = {};
        for (const [questionId, answer] of Object.entries(answers)) {
          mirrored[questionId] = MIRRORED[answer] ?? answer;
        }
        expect(levelsOf(analyze(mirrored, DRAFT.map(swapped)))).toEqual(levelsOf(analyze(answers)));
      }),
      PARAMETERS,
    );
  });

  it("どの軸も、その軸が出る4問の答え方しだいで +2 にも −2 にもなる（ほかの質問が未回答でも）", () => {
    for (const axis of UI_VALUE_AXES) {
      for (const [towards, expected] of [
        ["AXIS", 2],
        ["OPPOSING", -2],
      ] as const) {
        const answers: Record<string, DilemmaAnswer> = {};
        for (const { question, side } of linksOf(axis.axisId)) {
          const favoursAxis = towards === "AXIS";
          answers[question.questionId] = (side === "A") === favoursAxis ? "A_STRONG" : "B_STRONG";
        }
        const value = analyze(answers).find((item) => item.axisId === axis.axisId);
        expect(value?.state === "DETERMINED" ? value.level : null, `${axis.axisId} ${towards}`).toBe(expected);
      }
    }
  });
});

// ---------------------------------------------------------------------------
// 中立性
// ---------------------------------------------------------------------------

/** 愛媛県と県内20市町の名前（質問の文に書かない） */
const PLACE_NAMES = [
  "愛媛県",
  "松山市",
  "今治市",
  "宇和島市",
  "八幡浜市",
  "新居浜市",
  "西条市",
  "大洲市",
  "伊予市",
  "四国中央市",
  "西予市",
  "東温市",
  "上島町",
  "久万高原町",
  "松前町",
  "砥部町",
  "内子町",
  "伊方町",
  "松野町",
  "鬼北町",
  "愛南町",
] as const;

function textsOf(question: UiDilemmaQuestion): readonly string[] {
  return [question.situation, question.optionA.text, question.optionB.text];
}

function lengthOf(text: string): number {
  return Array.from(text.trim()).length;
}

const TRADEOFF_LABELS = ["方向Aを強く優先", "方向Aをやや優先", "どちらも同じくらい大切", "方向Bをやや優先", "方向Bを強く優先"] as const;

type TradeoffQuestion = Extract<Question, { kind: "TRADEOFF" }>;

/**
 * 下書きの1問を、既存の検査が読む v1 の優先条件質問の形に写す。質問文と解説には状況文を、方向A・Bには考え方A・Bを入れる。
 * v2 にない項目（前提文、選択肢のラベル、方向の区分）は、検査の対象にならない既定の値（試験用の前提文の型、v1 のラベル、NEUTRAL）にする。
 * v2 の5段階のラベル（「同程度」など）は質問ごとの文ではなく画面の共通の文言なので、ここでは検査しない（記録の「中立性」を参照）。
 */
function shadowOf(question: UiDilemmaQuestion, premise: string): TradeoffQuestion {
  return {
    questionId: question.questionId,
    dataKind: "REAL_AI",
    author: "AI_DRAFT",
    createdOn: ISODateSchema.parse("2026-12-04"),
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

function shadowBank(questions: readonly UiDilemmaQuestion[]): QuestionBank {
  const premise = TEST_CONFIG.premiseTemplates[0] ?? "";
  return {
    schemaVersion: 1,
    dataKind: "REAL_AI",
    themes: THEME_IDS.map((themeId) => ({ themeId, label: THEME_LABELS[themeId] })),
    questions: questions.map((question) => shadowOf(question, premise)),
    diagnosticSets: [],
  };
}

function violationsOf(questions: readonly UiDilemmaQuestion[], factNumerals: ReadonlySet<string> = new Set()): readonly string[] {
  const result = inspectQuestionBank(shadowBank(questions), { config: TEST_CONFIG, factNumerals });
  return result.ok
    ? []
    : result.error.violations.map((violation) => `${violation.check}:${"questionId" in violation ? violation.questionId : violation.setKind}`);
}

describe("地域課題に基づく v2 の質問の下書き（未承認）: 中立性の決定的な検査", () => {
  it("状況文と考え方の文に、数値・年・地名・否定表現・一方だけの含意の語・誘導の語・軸の名前を含めない", () => {
    const axisLabels = UI_VALUE_AXES.map((axis) => axis.label);
    for (const question of DRAFT) {
      for (const text of textsOf(question)) {
        expect(text, text).not.toMatch(/[0-9０-９]/u);
        expect(text, text).not.toMatch(/[〇一二三四五六七八九十百千万億]/u);
        expect(text, text).not.toMatch(/令和|平成|昭和|西暦|年度/u);
        expect(text, text).not.toMatch(/しない|せず|やめる|ではなく|より|だけ|のみ|しか/u);
        expect(text, text).not.toMatch(/べき|おすすめ|推奨|投票|候補者|政党|一致率|一致度|順位|ランキング/u);
        for (const name of [...PLACE_NAMES, ...axisLabels]) {
          expect(text.includes(name), `${question.questionId}: ${name}`).toBe(false);
        }
      }
    }
  });

  it("状況文は1文で60字以内、「…を話し合っています。」で終わる。考え方A・Bは60字以内で、長さの差は8字以内（Req 3.7の上限20字より狭くした下書きの目標）", () => {
    for (const question of DRAFT) {
      const sentences = question.situation.split(/[。？！]/u).filter((sentence) => sentence.trim() !== "");
      expect(sentences, question.questionId).toHaveLength(1);
      expect(question.situation.endsWith("を話し合っています。"), question.questionId).toBe(true);
      expect(lengthOf(question.situation), question.questionId).toBeLessThanOrEqual(60);
      const a = lengthOf(question.optionA.text);
      const b = lengthOf(question.optionB.text);
      expect(Math.max(a, b), question.questionId).toBeLessThanOrEqual(60);
      expect(Math.abs(a - b), question.questionId).toBeLessThanOrEqual(8);
    }
  });

  it("既存の質問バンクの検査を、下書きを v1 の優先条件質問の形に写して当てると、違反は承認がないこと（REVIEW_APPROVAL）の12件だけ", () => {
    const expected = DRAFT.map((question) => `REVIEW_APPROVAL:${question.questionId}`);
    expect(expected).toHaveLength(12);
    expect(violationsOf(DRAFT)).toEqual(expected);
    // 事実の数値を足しても同じ（下書きの文には、数値の表現が1つもない）
    expect(violationsOf(DRAFT, new Set(["2026", "2020", "令和8年", "10", "1"]))).toEqual(expected);
  });

  it("写した形でも検査は空ではない: 1か所ずつ変えると、その検査が違反を出す", () => {
    const [first, ...rest] = DRAFT;
    if (first === undefined) {
      throw new Error("the draft is empty");
    }
    const cases: readonly Readonly<{ check: string; question: UiDilemmaQuestion; factNumerals?: ReadonlySet<string> }>[] = [
      { check: "POSITIVE_FRAMING", question: { ...first, optionB: { ...first.optionB, text: "拠点に集めるのではなく、近くに窓口を残す" } } },
      { check: "NON_EXCLUSIVE", question: { ...first, optionA: { ...first.optionA, text: "地域の拠点だけに施設を集める" } } },
      { check: "SINGLE_ISSUE", question: { ...first, situation: "人が少なくなってきた地域です。窓口の置き方を話し合っています。" } },
      {
        check: "NO_FACT_NUMBERS",
        question: { ...first, situation: "人が2割減った地域で、窓口の置き方を話し合っています。" },
        factNumerals: new Set(["2"]),
      },
      { check: "NAME_FREE", question: { ...first, optionA: { ...first.optionA, text: "現職が進める拠点づくりを続ける" } } },
      { check: "LOADED_TERMS", question: { ...first, optionB: { ...first.optionB, text: "推奨語の窓口を近くに残す" } } },
      {
        check: "DIRECTION_LENGTH",
        question: {
          ...first,
          optionA: { ...first.optionA, text: "地域の拠点に施設を集め、設備を整えて長く使えるようにし、利用の手続きも一か所で済むようにする" },
          optionB: { ...first.optionB, text: "近くの窓口を残す" },
        },
      },
    ];
    for (const { check, question, factNumerals } of cases) {
      expect(violationsOf([question, ...rest], factNumerals), check).toContain(`${check}:${first.questionId}`);
    }
  });
});
