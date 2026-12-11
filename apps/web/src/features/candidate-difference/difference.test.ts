import fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { TradeoffCode } from "../values/contractTypes.js";
import type { DilemmaAnswer, UiDilemmaQuestion } from "../values-v2/uiTypes.js";
import { compareWithCandidate, isNearRelation, relationOf, type StanceCode } from "./difference.js";

/*
 * 類似点の計算（difference.ts）の確認。期待値は手で計算した固定値で、実装から作らない。
 * 位置: A_STRONG=+2、A_LEAN=+1、BALANCED=0、B_LEAN=−1、B_STRONG=−2。1問の近さ = 4 − 位置の差。
 * 割合 = 近さの合計×100 ÷（比べた数×4）を四捨五入。
 */

function question(questionId: string): UiDilemmaQuestion {
  return {
    questionId,
    themeId: "TRANSPORT",
    themeLabel: "地域交通",
    situation: "ある町で、テストの場面を話し合っています。",
    optionA: { text: "考え方A", valueAxisId: "FAIRNESS" },
    optionB: { text: "考え方B", valueAxisId: "STABILITY" },
    isDemo: true,
  };
}

const QUESTIONS = ["q1", "q2", "q3", "q4"].map(question);
const TRADEOFF_CODES: readonly TradeoffCode[] = ["A_STRONG", "A_LEAN", "BALANCED", "B_LEAN", "B_STRONG"];

describe("compareWithCandidate（手計算の値）", () => {
  it("同じ段階だけなら 100%", () => {
    const answers = { q1: "A_STRONG", q2: "A_LEAN", q3: "BALANCED", q4: "B_STRONG" } as const;
    const result = compareWithCandidate(QUESTIONS, answers, answers);
    expect(result.similarityPercent).toBe(100);
    expect(result.items.map((item) => item.relation)).toEqual(["SAME", "SAME", "SAME", "SAME"]);
    expect(result.excluded).toEqual({ userSkipped: 0, userUnanswered: 0, candidateNotStated: 0 });
  });

  it("すべて反対の端なら 0%（差は 4、4、4、4 で、近さは 0）", () => {
    const result = compareWithCandidate(
      QUESTIONS,
      { q1: "A_STRONG", q2: "A_STRONG", q3: "B_STRONG", q4: "B_STRONG" },
      { q1: "B_STRONG", q2: "B_STRONG", q3: "A_STRONG", q4: "A_STRONG" },
    );
    expect(result.similarityPercent).toBe(0);
    expect(result.items.map((item) => item.gap)).toEqual([4, 4, 4, 4]);
    expect(result.items.every((item) => item.relation === "OPPOSITE")).toBe(true);
  });

  it("スキップと候補者の記載なしは数えない: 差 3 と 0（近さ 1 と 4）の2問で 500÷8=62.5 → 63%", () => {
    const result = compareWithCandidate(
      QUESTIONS,
      { q1: "A_STRONG", q2: "A_LEAN", q3: "SKIPPED", q4: "BALANCED" },
      { q1: "B_LEAN", q2: "A_LEAN", q3: "A_STRONG", q4: "NOT_STATED" },
    );
    expect(result.items.map((item) => [item.question.questionId, item.gap, item.relation])).toEqual([
      ["q1", 3, "OPPOSITE"],
      ["q2", 0, "SAME"],
    ]);
    expect(result.excluded).toEqual({ userSkipped: 1, userUnanswered: 0, candidateNotStated: 1 });
    expect(result.similarityPercent).toBe(63);
  });

  it("答えていない質問も数えない: 差 1、0、0（近さ 3、4、4）の3問で 1100÷12=91.7 → 92%", () => {
    const result = compareWithCandidate(
      QUESTIONS,
      { q1: "A_LEAN", q2: "BALANCED", q3: "BALANCED" },
      { q1: "BALANCED", q2: "BALANCED", q3: "BALANCED", q4: "B_LEAN" },
    );
    expect(result.items.map((item) => item.relation)).toEqual(["ONE_BALANCED", "SAME", "SAME"]);
    expect(result.excluded).toEqual({ userSkipped: 0, userUnanswered: 1, candidateNotStated: 0 });
    expect(result.similarityPercent).toBe(92);
  });

  it("比べられる質問がなければ、割合を作らない（null。0% にしない）", () => {
    expect(compareWithCandidate(QUESTIONS, {}, { q1: "A_STRONG" }).similarityPercent).toBeNull();
    expect(compareWithCandidate(QUESTIONS, { q1: "SKIPPED", q2: "A_LEAN" }, { q2: "NOT_STATED" }).similarityPercent).toBeNull();
  });

  it("関係の分け方: 同じ段階、同じ側で強さが違う、一方が同程度、考え方が逆", () => {
    expect(relationOf("BALANCED", "BALANCED")).toBe("SAME");
    expect(relationOf("A_STRONG", "A_LEAN")).toBe("SAME_SIDE");
    expect(relationOf("B_LEAN", "B_STRONG")).toBe("SAME_SIDE");
    expect(relationOf("BALANCED", "A_LEAN")).toBe("ONE_BALANCED");
    expect(relationOf("B_LEAN", "BALANCED")).toBe("ONE_BALANCED");
    expect(relationOf("A_LEAN", "B_LEAN")).toBe("OPPOSITE");
  });

  it("「考え方が近かった場面」に数えるのは、同じ段階と同じ側だけ", () => {
    expect(isNearRelation("SAME")).toBe(true);
    expect(isNearRelation("SAME_SIDE")).toBe(true);
    expect(isNearRelation("ONE_BALANCED")).toBe(false);
    expect(isNearRelation("OPPOSITE")).toBe(false);
  });
});

const answerArbitrary = fc.constantFrom<DilemmaAnswer | undefined>(...TRADEOFF_CODES, "SKIPPED", undefined);
const stanceArbitrary = fc.constantFrom<StanceCode>(...TRADEOFF_CODES, "NOT_STATED");
const caseArbitrary = fc.array(fc.tuple(answerArbitrary, stanceArbitrary), { maxLength: 12 });

function caseOf(pairs: readonly (readonly [DilemmaAnswer | undefined, StanceCode])[]) {
  const questions = pairs.map((_, index) => question(`q${index}`));
  const answers: Record<string, DilemmaAnswer> = {};
  const stances: Record<string, StanceCode> = {};
  pairs.forEach(([answer, stance], index) => {
    if (answer !== undefined) {
      answers[`q${index}`] = answer;
    }
    stances[`q${index}`] = stance;
  });
  return { questions, answers, stances };
}

describe("compareWithCandidate（性質）", () => {
  it("割合は 0〜100 の整数か null で、比べた質問と数えなかった質問を足すと全問になる", () => {
    fc.assert(
      fc.property(caseArbitrary, (pairs) => {
        const { questions, answers, stances } = caseOf(pairs);
        const result = compareWithCandidate(questions, answers, stances);
        const { userSkipped, userUnanswered, candidateNotStated } = result.excluded;
        expect(result.items.length + userSkipped + userUnanswered + candidateNotStated).toBe(questions.length);
        if (result.items.length === 0) {
          expect(result.similarityPercent).toBeNull();
        } else {
          expect(Number.isInteger(result.similarityPercent)).toBe(true);
          expect(result.similarityPercent).toBeGreaterThanOrEqual(0);
          expect(result.similarityPercent).toBeLessThanOrEqual(100);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("12問までなら、100% はすべて同じ段階のときだけ、0% はすべて反対の端のときだけ", () => {
    fc.assert(
      fc.property(caseArbitrary, (pairs) => {
        const { questions, answers, stances } = caseOf(pairs);
        const result = compareWithCandidate(questions, answers, stances);
        if (result.items.length > 0) {
          expect(result.similarityPercent === 100).toBe(result.items.every((item) => item.gap === 0));
          expect(result.similarityPercent === 0).toBe(result.items.every((item) => item.gap === 4));
        }
      }),
      { numRuns: 200 },
    );
  });

  it("あなたと候補者を入れ替えても、割合は同じ（どちらも5段階のとき）", () => {
    const pairArbitrary = fc.array(fc.tuple(fc.constantFrom(...TRADEOFF_CODES), fc.constantFrom(...TRADEOFF_CODES)), {
      minLength: 1,
      maxLength: 12,
    });
    fc.assert(
      fc.property(pairArbitrary, (pairs) => {
        const questions = pairs.map((_, index) => question(`q${index}`));
        const left = Object.fromEntries(pairs.map(([user], index) => [`q${index}`, user]));
        const right = Object.fromEntries(pairs.map(([, candidate], index) => [`q${index}`, candidate]));
        expect(compareWithCandidate(questions, left, right).similarityPercent).toBe(
          compareWithCandidate(questions, right, left).similarityPercent,
        );
      }),
      { numRuns: 200 },
    );
  });

  it("スキップした質問を足しても、割合は変わらない", () => {
    fc.assert(
      fc.property(caseArbitrary, stanceArbitrary, (pairs, stance) => {
        const base = caseOf(pairs);
        const extended = caseOf([...pairs, ["SKIPPED", stance]]);
        expect(compareWithCandidate(extended.questions, extended.answers, extended.stances).similarityPercent).toBe(
          compareWithCandidate(base.questions, base.answers, base.stances).similarityPercent,
        );
      }),
      { numRuns: 200 },
    );
  });
});
