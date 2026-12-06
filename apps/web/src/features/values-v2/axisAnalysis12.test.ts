import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { axisLevelOf, computeValueAxes, roundAxisScore, SIGNED_ANSWER } from "./axisAnalysis.js";
import { DILEMMA_SCALE, UI_VALUE_AXES } from "./demoDilemmas.js";
import { DEMO_DILEMMAS_12 } from "./demoDilemmas12.js";
import type { DilemmaAnswer, DilemmaAnswers, UiAxisResult, UiValueAxisId } from "./uiTypes.js";

/*
 * 12問版（どの軸も、考え方Aに2回、考え方Bに2回＝4問に関わる）での、価値観6軸の分析の確認。
 * 計算式（axisAnalysis.ts）は6問版のまま変えていない。ここでは、1軸に4問が関わる場合の境目、割合の正規化、
 * スキップ、軸どうしの独立、再計算、決まった結果になること（決定性）を確かめる。
 */

const CODES = DILEMMA_SCALE.map((option) => option.code);
const ANSWER_VALUES: readonly DilemmaAnswer[] = [...CODES, "SKIPPED"];
const QUESTION_IDS = DEMO_DILEMMAS_12.map((question) => question.questionId);

function analyze(answers: DilemmaAnswers): readonly UiAxisResult[] {
  const computed = computeValueAxes({ questions: DEMO_DILEMMAS_12, axes: UI_VALUE_AXES, answers });
  if (computed.status !== "ANALYZED") {
    throw new Error(`unexpected status ${computed.status}`);
  }
  return computed.values;
}

function resultOf(values: readonly UiAxisResult[], axisId: UiValueAxisId): UiAxisResult {
  const found = values.find((value) => value.axisId === axisId);
  if (found === undefined) {
    throw new Error(`no result for ${axisId}`);
  }
  return found;
}

/** 軸に関わる4問を、[side, questionId] で返す（Aが2問、Bが2問） */
function linksOf(axisId: UiValueAxisId): readonly (readonly ["A" | "B", string])[] {
  const links: (readonly ["A" | "B", string])[] = [];
  for (const question of DEMO_DILEMMAS_12) {
    if (question.optionA.valueAxisId === axisId) {
      links.push(["A", question.questionId]);
    }
    if (question.optionB.valueAxisId === axisId) {
      links.push(["B", question.questionId]);
    }
  }
  return links;
}

/** 軸への寄与（符号つき）になる回答を作る。B側の質問では、回答の符号が反転する */
function answerForContribution(side: "A" | "B", contribution: number): DilemmaAnswer {
  const signed = side === "A" ? contribution : -contribution;
  const entry = (Object.entries(SIGNED_ANSWER) as [DilemmaAnswer, number][]).find(([, value]) => value === signed);
  if (entry === undefined) {
    throw new Error(`no answer for ${signed}`);
  }
  return entry[0];
}

/** 軸の4問に、寄与を順に割り当てた回答（足りない分は未回答）。寄与が null の質問はスキップ */
function answersForAxis(axisId: UiValueAxisId, contributions: readonly (number | null)[]): DilemmaAnswers {
  const answers: Record<string, DilemmaAnswer> = {};
  linksOf(axisId).forEach(([side, questionId], index) => {
    const contribution = contributions[index];
    if (contribution === undefined) {
      return;
    }
    answers[questionId] = contribution === null ? "SKIPPED" : answerForContribution(side, contribution);
  });
  return answers;
}

function uniform(code: DilemmaAnswer): DilemmaAnswers {
  return Object.fromEntries(QUESTION_IDS.map((questionId) => [questionId, code]));
}

describe("12問版の分析（どの軸も4問に関わる）", () => {
  it("どの軸にも、考え方Aの2問と考え方Bの2問の合計4問の根拠がつく", () => {
    for (const result of analyze({})) {
      expect(result.evidence, result.axisId).toHaveLength(4);
      expect(result.evidence.filter((item) => item.side === "A")).toHaveLength(2);
      expect(result.evidence.filter((item) => item.side === "B")).toHaveLength(2);
    }
  });

  it("何も答えていないときは、どの軸も UNDETERMINED（未回答。0点にしない）", () => {
    for (const result of analyze({})) {
      expect(result.state, result.axisId).toBe("UNDETERMINED");
      expect(result).toMatchObject({ reasons: ["UNANSWERED"] });
      expect("score" in result).toBe(false);
    }
  });

  it("すべてスキップのときは、どの軸も UNDETERMINED（スキップ。0点にしない）", () => {
    for (const result of analyze(uniform("SKIPPED"))) {
      expect(result.state, result.axisId).toBe("UNDETERMINED");
      expect(result).toMatchObject({ reasons: ["SKIPPED"] });
    }
  });

  it("すべて「同程度」のときは、どの軸も、4問に答えて 0（水準0）で、根拠の寄与はすべて0", () => {
    for (const result of analyze(uniform("BALANCED"))) {
      expect(result).toMatchObject({ state: "DETERMINED", score: 0, level: 0, usableQuestions: 4, reasons: [] });
      expect(result.evidence.map((item) => item.contribution)).toEqual([0, 0, 0, 0]);
    }
  });

  it.each(["A_STRONG", "B_STRONG", "A_LEAN", "B_LEAN"] as const)(
    "すべて同じ側（%s）に答えると、どの軸もAとBで打ち消し合って 0 になる（根拠の寄与は0でなく、「同程度」と区別できる）",
    (code) => {
      const value = SIGNED_ANSWER[code];
      for (const result of analyze(uniform(code))) {
        expect(result).toMatchObject({ state: "DETERMINED", score: 0, level: 0, usableQuestions: 4 });
        const contributions = result.evidence.map((item) => item.contribution);
        expect([...contributions].sort()).toEqual([-value, -value, value, value].sort());
      }
    },
  );

  it("4問での段階の境目（得点 = 25 × 寄与の合計）", () => {
    const table: readonly (readonly [readonly number[], number, number])[] = [
      [[0, 0, 0, 0], 0, 0],
      [[1, 0, 0, 0], 25, 0],
      [[-1, 0, 0, 0], -25, 0],
      [[1, 1, 0, 0], 50, 1],
      [[1, 1, 1, 0], 75, 1],
      [[2, 2, 1, 0], 125, 1],
      [[2, 2, 1, 1], 150, 2],
      [[2, 2, 2, 0], 150, 2],
      [[2, 2, 2, 2], 200, 2],
      [[-1, -1, 0, 0], -50, -1],
      [[-1, -1, -1, 0], -75, -1],
      [[-2, -2, -1, 0], -125, -1],
      [[-2, -2, -1, -1], -150, -2],
      [[-2, -2, -2, -2], -200, -2],
      [[2, 0, -1, -1], 0, 0],
      [[2, -2, 1, 0], 25, 0],
    ];
    for (const axis of UI_VALUE_AXES) {
      for (const [contributions, score, level] of table) {
        const result = resultOf(analyze(answersForAxis(axis.axisId, contributions)), axis.axisId);
        expect(result, `${axis.axisId} ${contributions.join(",")}`).toMatchObject({
          state: "DETERMINED",
          score,
          level,
          usableQuestions: 4,
        });
      }
    }
  });

  it("回答の数によらず、同じ向きと強さなら同じ得点になる（割合で比べる）", () => {
    for (const [strength, expected] of [
      [1, 100],
      [2, 200],
      [-1, -100],
    ] as const) {
      for (const count of [1, 2, 3, 4]) {
        const contributions = Array.from({ length: count }, () => strength);
        const result = resultOf(analyze(answersForAxis("FAIRNESS", contributions)), "FAIRNESS");
        expect(result, `${strength} x${count}`).toMatchObject({ score: expected, usableQuestions: count });
      }
    }
  });
});

describe("12問版の分析（スキップ、独立、再計算）", () => {
  it("スキップは、計算に入れず、0（同程度）としても扱わない", () => {
    const skipped = resultOf(analyze(answersForAxis("STABILITY", [2, 2, 2, null])), "STABILITY");
    expect(skipped).toMatchObject({ state: "DETERMINED", score: 200, level: 2, usableQuestions: 3, reasons: ["SKIPPED"] });
    const balanced = resultOf(analyze(answersForAxis("STABILITY", [2, 2, 2, 0])), "STABILITY");
    expect(balanced).toMatchObject({ state: "DETERMINED", score: 150, level: 2, usableQuestions: 4, reasons: [] });
  });

  it("未回答（キーなし）は、スキップと区別して、計算に入れない", () => {
    const result = resultOf(analyze(answersForAxis("COMMUNITY", [1, 1])), "COMMUNITY");
    expect(result).toMatchObject({ state: "DETERMINED", score: 100, usableQuestions: 2, reasons: ["UNANSWERED"] });
    const both = resultOf(analyze(answersForAxis("COMMUNITY", [1, 1, null])), "COMMUNITY");
    expect(both).toMatchObject({ usableQuestions: 2, reasons: ["SKIPPED", "UNANSWERED"] });
  });

  it("1問だけ答えた軸は、usableQuestions が 1（参考表示の対象）", () => {
    const only = resultOf(analyze(answersForAxis("FUTURE", [2])), "FUTURE");
    expect(only).toMatchObject({ state: "DETERMINED", score: 200, level: 2, usableQuestions: 1 });
    const skippedRest = resultOf(analyze(answersForAxis("FUTURE", [1, null, null, null])), "FUTURE");
    expect(skippedRest).toMatchObject({ usableQuestions: 1, score: 100, level: 1, reasons: ["SKIPPED"] });
  });

  it("ある軸に関わらない質問の回答は、その軸の結果を変えない（軸どうしが独立）", () => {
    const base: DilemmaAnswers = Object.fromEntries(
      QUESTION_IDS.map((id, index) => [id, CODES[index % CODES.length] as DilemmaAnswer]),
    );
    const before = analyze(base);
    for (const question of DEMO_DILEMMAS_12) {
      for (const code of ANSWER_VALUES) {
        const after = analyze({ ...base, [question.questionId]: code });
        for (const axis of UI_VALUE_AXES) {
          const involved = axis.axisId === question.optionA.valueAxisId || axis.axisId === question.optionB.valueAxisId;
          if (!involved) {
            expect(resultOf(after, axis.axisId), `${question.questionId} ${code} ${axis.axisId}`).toEqual(
              resultOf(before, axis.axisId),
            );
          }
        }
      }
    }
  });

  it("1問の回答を変えると、その質問のAとBの2軸だけが再計算で変わる", () => {
    const question = DEMO_DILEMMAS_12[0];
    if (question === undefined) {
      throw new Error("demo data is incomplete");
    }
    const a = question.optionA.valueAxisId;
    const b = question.optionB.valueAxisId;
    const before = analyze({ ...uniform("BALANCED"), [question.questionId]: "A_STRONG" });
    const after = analyze({ ...uniform("BALANCED"), [question.questionId]: "B_STRONG" });
    const changed = UI_VALUE_AXES.filter(
      (axis) => JSON.stringify(resultOf(before, axis.axisId)) !== JSON.stringify(resultOf(after, axis.axisId)),
    ).map((axis) => axis.axisId);
    expect([...changed].sort()).toEqual([a, b].sort());
    // 4問のうち1問が ±2 なので、得点は ±50（水準 ±1）
    expect(resultOf(before, a)).toMatchObject({ score: 50, level: 1 });
    expect(resultOf(before, b)).toMatchObject({ score: -50, level: -1 });
    expect(resultOf(after, a)).toMatchObject({ score: -50, level: -1 });
    expect(resultOf(after, b)).toMatchObject({ score: 50, level: 1 });
  });

  it("答え直すたびに、その時点の回答だけから計算し直す", () => {
    const question = DEMO_DILEMMAS_12[3];
    if (question === undefined) {
      throw new Error("demo data is incomplete");
    }
    const axisId = question.optionA.valueAxisId;
    const stateWith = (answer: DilemmaAnswer | undefined) =>
      resultOf(analyze(answer === undefined ? {} : { [question.questionId]: answer }), axisId);
    // この軸の残りの3問は未回答なので、理由はスキップと未回答の両方
    expect(stateWith("SKIPPED")).toMatchObject({ state: "UNDETERMINED", reasons: ["SKIPPED", "UNANSWERED"] });
    expect(stateWith("A_STRONG")).toMatchObject({ state: "DETERMINED", score: 200 });
    expect(stateWith("B_LEAN")).toMatchObject({ state: "DETERMINED", score: -100 });
    expect(stateWith(undefined)).toMatchObject({ state: "UNDETERMINED", reasons: ["UNANSWERED"] });
  });
});

describe("12問版の分析（不正な入力、決定性、性質）", () => {
  it("存在しない質問IDや、不正な回答の値は INVALID（値を作らない）", () => {
    const unknownId = computeValueAxes({
      questions: DEMO_DILEMMAS_12,
      axes: UI_VALUE_AXES,
      answers: { "no-such-question": "A_STRONG" },
    });
    expect(unknownId).toMatchObject({ status: "INVALID", issues: [{ code: "UNKNOWN_QUESTION_ID" }] });
    const badValue = computeValueAxes({
      questions: DEMO_DILEMMAS_12,
      axes: UI_VALUE_AXES,
      answers: { [QUESTION_IDS[0] ?? ""]: "MAYBE" as unknown as DilemmaAnswer },
    });
    expect(badValue).toMatchObject({ status: "INVALID", issues: [{ code: "INVALID_ANSWER_VALUE" }] });
    expect("values" in unknownId).toBe(false);
  });

  it("同じ入力からは、回答の対応の並び順によらず、同じ結果になる", () => {
    const entries = QUESTION_IDS.map((id, index) => [id, ANSWER_VALUES[index % ANSWER_VALUES.length] as DilemmaAnswer] as const);
    const forward = Object.fromEntries(entries);
    const reversed = Object.fromEntries([...entries].reverse());
    expect(analyze(reversed)).toEqual(analyze(forward));
    expect(analyze(forward)).toEqual(analyze(forward));
  });

  it("どの回答の組合せでも、得点と水準が、根拠の寄与の合計から計算した値と一致する（性質）", () => {
    const arbitrary = fc.tuple(
      ...QUESTION_IDS.map(() => fc.option(fc.constantFrom(...ANSWER_VALUES), { nil: undefined })),
    );
    fc.assert(
      fc.property(arbitrary, (values) => {
        const answers: Record<string, DilemmaAnswer> = {};
        QUESTION_IDS.forEach((id, index) => {
          const value = values[index];
          if (value !== undefined) {
            answers[id] = value;
          }
        });
        for (const result of analyze(answers)) {
          expect(result.evidence).toHaveLength(4);
          const usable = result.evidence.flatMap((item) => (item.contribution === null ? [] : [item.contribution]));
          if (usable.length === 0) {
            expect(result.state).toBe("UNDETERMINED");
            continue;
          }
          const score = roundAxisScore(
            usable.reduce<number>((sum, value) => sum + value, 0),
            usable.length,
          );
          expect(result).toMatchObject({
            state: "DETERMINED",
            score,
            level: axisLevelOf(score),
            usableQuestions: usable.length,
          });
        }
      }),
      { numRuns: 300 },
    );
  });
});
