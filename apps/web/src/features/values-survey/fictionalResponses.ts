import type { UiQuestionSet } from "../values-v2/questionSets.js";
import type { DilemmaAnswer } from "../values-v2/uiTypes.js";
import { buildSurveyRecord, SURVEY_AGE_BANDS, SURVEY_GENDERS } from "./surveyContract.js";
import type { SurveyAgeBand, SurveyGender, SurveyRecord } from "./surveyContract.js";

/*
 * 【試作】集計の見本に使う架空の記録。乱数の種から決まった記録を作る（実行のたびに同じ）。
 * 実際の回答ではない。年代・性別と回答のあいだに、わざと関係を作っていない（区分ごとの違いは乱数による）。
 * 区分ごとの人数の割合も架空で、愛媛の人口の構成ではない。
 */

/** 乱数（mulberry32）。0以上1未満を返す */
function randomOf(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(random: () => number, items: readonly Readonly<{ value: T; weight: number }>[]): T {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let point = random() * total;
  for (const item of items) {
    point -= item.weight;
    if (point < 0) {
      return item.value;
    }
  }
  const last = items[items.length - 1];
  if (last === undefined) {
    throw new Error("no items to pick from");
  }
  return last.value;
}

/** 架空の区分の重み（架空。実際の人口の構成ではない。「その他」と「回答しない」は少なめ） */
const AGE_WEIGHTS: readonly Readonly<{ value: SurveyAgeBand; weight: number }>[] = SURVEY_AGE_BANDS.map((band) => ({
  value: band.code,
  weight: band.code === "NO_ANSWER" ? 4 : 16,
}));
const GENDER_WEIGHTS: readonly Readonly<{ value: SurveyGender; weight: number }>[] = SURVEY_GENDERS.map((gender) => ({
  value: gender.code,
  weight: gender.code === "MALE" || gender.code === "FEMALE" ? 46 : gender.code === "OTHER" ? 1 : 6,
}));

const ANSWER_CODES: readonly DilemmaAnswer[] = ["A_STRONG", "A_LEAN", "BALANCED", "B_LEAN", "B_STRONG", "SKIPPED"];

/** 架空の記録を count 件作る。質問ごとの回答の重みも、種から決める */
export function fictionalSurveyRecords(count: number, questionSet: UiQuestionSet, seed = 20_261_204): readonly SurveyRecord[] {
  const random = randomOf(seed);
  const answerWeights = new Map(
    questionSet.questions.map((question) => [
      question.questionId,
      ANSWER_CODES.map((value) => ({ value, weight: value === "SKIPPED" ? 0.3 : 0.5 + random() * 2 })),
    ]),
  );
  return Array.from({ length: count }, () => {
    const ageBand = pick(random, AGE_WEIGHTS);
    const gender = pick(random, GENDER_WEIGHTS);
    const answers: Record<string, DilemmaAnswer> = {};
    for (const question of questionSet.questions) {
      answers[question.questionId] = pick(random, answerWeights.get(question.questionId) ?? []);
    }
    return buildSurveyRecord({ questionSet, answers, ageBand, gender });
  });
}
