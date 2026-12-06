import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { REGIONAL_DRAFT_QUESTION_SET } from "../values-v2/drafts/regionalDilemmas.draft.js";
import { aggregateSurvey, binOf, sharesOf, suppressedGroupsOf, SURVEY_BINS } from "./aggregate.js";
import type { SurveyBreakdown, SurveyReport } from "./aggregate.js";
import { fictionalSurveyRecords } from "./fictionalResponses.js";
import { buildSurveyRecord, SURVEY_AGE_BANDS, SURVEY_ANSWER_VALUES, SURVEY_GENDERS } from "./surveyContract.js";
import type { SurveyAnswer, SurveyRecord } from "./surveyContract.js";

/*
 * 【試作】地域の傾向調査の集計（行政に渡す表の見本）の確認。
 * 中心の性質: 出す区分はどれも最小の人数（k）以上で、出さない区分は0か2つ以上、その合計は k 以上。
 * このため、出した表から計算で分かる集まり（出した区分と、出さない区分の合計）は、どれも k 人以上になる。
 */

const SET = REGIONAL_DRAFT_QUESTION_SET;
const QUESTION_IDS = SET.questions.map((question) => question.questionId);
const PARAMETERS = { seed: 20_261_204, numRuns: 200 };

const recordArbitrary: fc.Arbitrary<SurveyRecord> = fc
  .record({
    ageBand: fc.constantFrom(...SURVEY_AGE_BANDS.map((band) => band.code)),
    gender: fc.constantFrom(...SURVEY_GENDERS.map((gender) => gender.code)),
    answers: fc.tuple(...SET.questions.map(() => fc.constantFrom(...SURVEY_ANSWER_VALUES))),
  })
  .map(({ ageBand, gender, answers }) => {
    const record = buildSurveyRecord({ questionSet: SET, answers: {}, ageBand, gender });
    const full: Record<string, SurveyAnswer> = {};
    SET.questions.forEach((question, index) => {
      full[question.questionId] = answers[index] ?? "UNANSWERED";
    });
    return { ...record, answers: full };
  });

function report(records: readonly SurveyRecord[], minGroupSize: number): SurveyReport {
  return aggregateSurvey(records, { questionSetId: SET.setId, questionIds: QUESTION_IDS, minGroupSize });
}

function countsOf(records: readonly SurveyRecord[], dimension: "AGE" | "GENDER"): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of records) {
    const code = dimension === "AGE" ? record.ageBand : record.gender;
    counts.set(code, (counts.get(code) ?? 0) + 1);
  }
  return counts;
}

function checkBreakdown(breakdown: SurveyBreakdown, records: readonly SurveyRecord[], minGroupSize: number) {
  const counts = countsOf(records, breakdown.dimension);
  const suppressed = breakdown.groups.filter((group) => group.status === "SUPPRESSED");
  const suppressedTotal = suppressed.reduce((sum, group) => sum + (counts.get(group.code) ?? 0), 0);
  for (const group of breakdown.groups) {
    const n = counts.get(group.code) ?? 0;
    if (group.status === "PUBLISHED") {
      expect(group.n).toBe(n);
      expect(n).toBeGreaterThanOrEqual(minGroupSize);
    } else if (group.status === "EMPTY") {
      expect(n).toBe(0);
    } else {
      expect(n).toBeGreaterThan(0);
    }
  }
  // 出さない区分は0か2つ以上で、合計は k 以上
  expect(suppressed.length === 0 || suppressed.length >= 2).toBe(true);
  if (suppressed.length > 0) {
    expect(suppressedTotal).toBeGreaterThanOrEqual(minGroupSize);
    expect(breakdown.suppressedTotal).toBe(suppressedTotal);
  } else {
    expect(breakdown.suppressedTotal).toBeNull();
  }
  // 人数の少ない区分（0人より多く k 人未満）は、必ず出さない
  for (const [code, n] of counts) {
    if (n < minGroupSize) {
      expect(breakdown.groups.find((group) => group.code === code)?.status).toBe("SUPPRESSED");
    }
  }
}

describe("地域の傾向調査の集計（試作）", () => {
  it("全体が最小の人数より少ないときは、何も出さない", () => {
    const records = fictionalSurveyRecords(9, SET);
    expect(report(records, 10)).toEqual({ status: "TOO_FEW", minGroupSize: 10 });
    expect(report([], 1)).toEqual({ status: "TOO_FEW", minGroupSize: 1 });
  });

  it("どの記録でも、出す区分は k 人以上、出さない区分は0か2つ以上で合計 k 人以上、人数は記録と合う（属性テスト）", () => {
    fc.assert(
      fc.property(fc.array(recordArbitrary, { maxLength: 80 }), fc.integer({ min: 1, max: 15 }), (records, minGroupSize) => {
        const result = report(records, minGroupSize);
        if (records.length < minGroupSize) {
          expect(result.status).toBe("TOO_FEW");
          return;
        }
        expect(result.status).toBe("PUBLISHED");
        if (result.status !== "PUBLISHED") {
          return;
        }
        expect(result.n).toBe(records.length);
        checkBreakdown(result.byAge, records, minGroupSize);
        checkBreakdown(result.byGender, records, minGroupSize);
      }),
      PARAMETERS,
    );
  });

  it("出した区分の割合は、どの質問でも整数で合計100、人数から計算した割合との差は1未満（属性テスト）", () => {
    fc.assert(
      fc.property(fc.array(recordArbitrary, { minLength: 1, maxLength: 60 }), (records) => {
        const result = report(records, 1);
        if (result.status !== "PUBLISHED") {
          throw new Error("one record is enough when k is 1");
        }
        const groups = [
          { records, shares: result.overall },
          ...result.byAge.groups.flatMap((group) =>
            group.status === "PUBLISHED" ? [{ records: records.filter((record) => record.ageBand === group.code), shares: group.shares }] : [],
          ),
        ];
        for (const { records: members, shares } of groups) {
          for (const questionId of QUESTION_IDS) {
            const share = shares[questionId];
            expect(share).toBeDefined();
            if (share === undefined) {
              continue;
            }
            expect(SURVEY_BINS.reduce((sum, { bin }) => sum + share[bin], 0)).toBe(100);
            for (const { bin } of SURVEY_BINS) {
              const count = members.filter((record) => binOf(record.answers[questionId]) === bin).length;
              expect(Number.isInteger(share[bin])).toBe(true);
              expect(Math.abs(share[bin] - (count * 100) / members.length)).toBeLessThan(1);
            }
          }
        }
      }),
      PARAMETERS,
    );
  });

  it("記録の順を変えても同じ表になり、別の質問セットの記録は混ぜない", () => {
    const records = fictionalSurveyRecords(120, SET);
    const reversed = [...records].reverse();
    expect(report(reversed, 10)).toEqual(report(records, 10));
    const other = records.map((record) => ({ ...record, questionSetId: "another-set" }));
    expect(report([...records, ...other], 10)).toEqual(report(records, 10));
  });

  it("表には1件ずつの記録を入れない（区分ごとの人数と割合だけ）", () => {
    const result = report(fictionalSurveyRecords(400, SET), 10);
    expect(result.status).toBe("PUBLISHED");
    const text = JSON.stringify(result);
    expect(text).not.toContain("consentVersion");
    expect(text).not.toContain("A_STRONG");
    expect(text).not.toContain("SKIPPED");
    if (result.status === "PUBLISHED") {
      expect(Object.keys(result).sort()).toEqual(["byAge", "byGender", "minGroupSize", "n", "overall", "questionIds", "status"]);
    }
  });

  it("出さない区分が1つだけになるときは、次に人数の少ない区分も出さない（全体から引いて計算されないように）", () => {
    // 区分 X が3人（k 未満）だけなら、全体から引くと分かってしまうので、次に少ない Y も出さない
    expect([
      ...suppressedGroupsOf(
        [
          { code: "X", n: 3 },
          { code: "Y", n: 12 },
          { code: "Z", n: 40 },
          { code: "E", n: 0 },
        ],
        10,
      ),
    ]).toEqual(["X", "Y"]);
    // 出さない区分の合計が k 以上なら、それ以上は足さない
    expect([...suppressedGroupsOf([{ code: "X", n: 6 }, { code: "Y", n: 7 }, { code: "Z", n: 40 }], 10)]).toEqual(["X", "Y"]);
    // 出さない区分の合計が k に届くまで足す
    expect([...suppressedGroupsOf([{ code: "X", n: 1 }, { code: "Y", n: 2 }, { code: "Z", n: 10 }, { code: "W", n: 30 }], 10)]).toEqual([
      "X",
      "Y",
      "Z",
    ]);
    // 人数の少ない区分がなければ、何も隠さない
    expect([...suppressedGroupsOf([{ code: "X", n: 10 }, { code: "Y", n: 0 }], 10)]).toEqual([]);
  });

  it("割合は最大剰余法で丸める（端数の大きい区分に1を足し、同じときは並び順）", () => {
    expect(sharesOf({ A: 1, BALANCED: 1, B: 1, NONE: 0 }, 3)).toEqual({ A: 34, BALANCED: 33, B: 33, NONE: 0 });
    expect(sharesOf({ A: 2, BALANCED: 1, B: 0, NONE: 4 }, 7)).toEqual({ A: 29, BALANCED: 14, B: 0, NONE: 57 });
  });

  it("架空の400人の見本では、「その他」は人数が少ないため出さず、全体から計算されないよう、次に少ない区分も出さない", () => {
    const records = fictionalSurveyRecords(400, SET);
    // 見本の前提: この種の架空の記録では「その他」が10人未満
    expect(records.filter((record) => record.gender === "OTHER").length).toBeLessThan(10);
    const result = report(records, 10);
    if (result.status !== "PUBLISHED") {
      throw new Error("400 fictional records are enough");
    }
    const statuses = Object.fromEntries(result.byGender.groups.map((group) => [group.code, group.status]));
    expect(statuses.OTHER).toBe("SUPPRESSED");
    expect(result.byGender.groups.filter((group) => group.status === "SUPPRESSED").length).toBeGreaterThanOrEqual(2);
    expect(result.byAge.groups.every((group) => group.status === "PUBLISHED")).toBe(true);
  });
});
