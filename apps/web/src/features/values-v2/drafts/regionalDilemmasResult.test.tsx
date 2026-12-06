// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import fc from "fast-check";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import "../../../../../../tests/harness/react-renderer.js";
import { analyzeValueAxes, traceAxisAnswers } from "../axisAnalysis.js";
import { narrateAxis } from "../axisNarrative.js";
import type { AxisNarrativeKind } from "../axisNarrative.js";
import { describeAxisValue } from "../components/ValueAxisRadar.js";
import { DILEMMA_SCALE, UI_VALUE_AXES } from "../demoDilemmas.js";
import { DilemmaResultPage } from "../pages/DilemmaResultPage.js";
import type { DilemmaAnswer, DilemmaAnswers, UiAxisDisplayValue } from "../uiTypes.js";
import { ValuesDiagnosisV2 } from "../ValuesDiagnosisV2.js";
import { DRAFT_REGIONAL_DILEMMAS, REGIONAL_DRAFT_QUESTION_SET } from "./regionalDilemmas.draft.js";

/*
 * 12問（6テーマに2問ずつの下書き。未承認）の結果画面の確認。
 * PR #25 の結果画面（6つの考え方のカードの分析文、折りたたみの「詳しい分析」、0になる理由）が、1つの軸に4問の回答が
 * あるときも、計算（axisAnalysis.ts）と食い違わずに動くことを確かめる。
 * - 計算そのものの性質（仕様の式との一致など）は regionalDilemmas.draft.test.ts で確かめている。ここでは、その計算の結果を、
 *   レーダーの点、カードの分析文、詳しい分析の文が、同じように示すことを確かめる。
 * - 画面の流れ、テーマごとの表示、政策比較へのリンクは regionalDilemmasConnection.test.tsx。
 * - 画面の幅（375px・768px・1280px）での見え方は、jsdom では配置を計算しないため、ここでは確かめない（記録を参照）。
 */

const DRAFT = DRAFT_REGIONAL_DILEMMAS;
const SET = REGIONAL_DRAFT_QUESTION_SET;
const CODE_OF_LABEL: Readonly<Record<string, DilemmaAnswer>> = Object.fromEntries(
  DILEMMA_SCALE.map((option) => [option.label, option.code]),
);
const LABEL_OF_CODE: Readonly<Record<string, string>> = Object.fromEntries(
  DILEMMA_SCALE.map((option) => [option.code, option.label]),
);
/** 分析文が内訳を確かめられないときの案内（既定の計算では出ないはず） */
const FALLBACK = "回答の内訳は、「詳しい分析」で確かめられます。";
const KINDS_OF_LEVEL: Readonly<Record<number, readonly AxisNarrativeKind[]>> = {
  2: ["STRONG_THIS"],
  1: ["LEAN_THIS"],
  0: ["BALANCED", "OFFSET", "MOSTLY_BALANCED"],
  [-1]: ["LEAN_OTHER"],
  [-2]: ["STRONG_OTHER"],
};
/** 分析文の中での、各軸の日常の言い方（axisNarrative.test.ts と同じ控え） */
const PHRASES: Readonly<Record<string, string>> = {
  FAIRNESS: "公平な利用機会",
  STABILITY: "暮らしの安定",
  FUTURE: "地域の将来への投資",
  OPPORTUNITY: "学びや挑戦の機会",
  COMMUNITY: "住民や地元事業者のつながり",
  INFRASTRUCTURE: "地域の施設や設備の充実",
};
const THEME_LABELS = [...new Set(DRAFT.map((question) => question.themeLabel))];
/** 文の中のテーマ名の並び（「AやB」「A、BやC」）。そのあとに「では」か「の質問」が続くもの */
const THEME_LIST = new RegExp(`((?:${THEME_LABELS.join("|")})(?:(?:、|や)(?:${THEME_LABELS.join("|")}))*)(?:では|の質問)`, "gu");

beforeAll(() => {
  window.scrollTo = () => undefined;
  const proto = HTMLDialogElement.prototype as HTMLDialogElement & Record<string, unknown>;
  if (typeof proto.showModal !== "function") {
    proto.showModal = function showModal(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  }
  if (typeof proto.close !== "function") {
    proto.close = function close(this: HTMLDialogElement) {
      this.removeAttribute("open");
    };
  }
});

afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------
// 補助
// ---------------------------------------------------------------------------

type Step = string;

function answersOfPlan(plan: readonly Step[]): DilemmaAnswers {
  const answers: Record<string, DilemmaAnswer> = {};
  DRAFT.forEach((question, index) => {
    const step = plan[index];
    if (step === "skip") {
      answers[question.questionId] = "SKIPPED";
    } else if (step !== undefined) {
      const code = CODE_OF_LABEL[step];
      if (code === undefined) {
        throw new Error(`unknown step ${step}`);
      }
      answers[question.questionId] = code;
    }
  });
  return answers;
}

const ANSWER_VALUES: readonly (DilemmaAnswer | undefined)[] = [...DILEMMA_SCALE.map((option) => option.code), "SKIPPED", undefined];

/** 12問それぞれに、5段階・スキップ・未回答（キーなし）のどれかを割り当てる */
const answersArbitrary: fc.Arbitrary<DilemmaAnswers> = fc
  .tuple(...DRAFT.map(() => fc.constantFrom(...ANSWER_VALUES)))
  .map((values) => {
    const answers: Record<string, DilemmaAnswer> = {};
    DRAFT.forEach((question, index) => {
      const value = values[index];
      if (value !== undefined) {
        answers[question.questionId] = value;
      }
    });
    return answers;
  });

function analyzedValues(answers: DilemmaAnswers): readonly UiAxisDisplayValue[] {
  const analysis = analyzeValueAxes({ questions: DRAFT, axes: UI_VALUE_AXES, answers });
  if (analysis.status !== "ANALYZED") {
    throw new Error("the draft answers must be analyzable");
  }
  return analysis.values;
}

type View = Readonly<{
  levels: Record<string, number | "NONE" | "UNKNOWN">;
  kinds: Record<string, string>;
  details: Record<string, string>;
  results: Record<string, string>;
}>;

/** 計算（analyzeValueAxes）と分析文（narrateAxis）から、画面に出るはずの値と文 */
function expectedView(answers: DilemmaAnswers): View {
  const values = analyzedValues(answers);
  const view: View = { levels: {}, kinds: {}, details: {}, results: {} };
  for (const { axis, links } of traceAxisAnswers(DRAFT, UI_VALUE_AXES, answers)) {
    const value = values.find((item) => item.axisId === axis.axisId);
    const narrative = narrateAxis({ axis, axes: UI_VALUE_AXES, value, links });
    view.levels[axis.axisId] = value?.state === "DETERMINED" ? value.level : "NONE";
    view.kinds[axis.axisId] = narrative.kind;
    view.details[axis.axisId] = narrative.detail;
    view.results[axis.axisId] = `分析：${describeAxisValue(value)}`;
  }
  return view;
}

/**
 * 図の点から読んだ水準。点の位置を、目盛りの六角形（水準ごとの多角形）の、同じ軸の頂点と比べる（図の寸法に依存しない）。
 * 点がない軸（分析できない軸）は "NONE"
 */
function radarLevels(): Record<string, number | "NONE" | "UNKNOWN"> {
  const svg = document.querySelector("figure[data-radar-mode='analysis'] svg");
  if (svg === null) {
    throw new Error("the analysis radar is missing");
  }
  const bands = Array.from(svg.querySelectorAll("polygon[data-level]")).map((polygon) => ({
    level: Number(polygon.getAttribute("data-level")),
    vertices: (polygon.getAttribute("points") ?? "").split(" ").map((pair) => pair.split(",").map(Number)),
  }));
  return Object.fromEntries(
    UI_VALUE_AXES.map((axis, index) => {
      const dot = svg.querySelector(`circle[data-axis='${axis.axisId}']`);
      if (dot === null) {
        return [axis.axisId, "NONE"];
      }
      const x = Number(dot.getAttribute("cx"));
      const y = Number(dot.getAttribute("cy"));
      const band = bands.find(({ vertices }) => {
        const [vx, vy] = vertices[index] ?? [];
        return vx !== undefined && vy !== undefined && Math.abs(vx - x) < 0.11 && Math.abs(vy - y) < 0.11;
      });
      return [axis.axisId, band?.level ?? "UNKNOWN"];
    }),
  );
}

function byAxis(selector: (axisId: string) => string, read: (element: HTMLElement) => string): Record<string, string> {
  return Object.fromEntries(
    UI_VALUE_AXES.map((axis) => {
      const element = document.querySelector<HTMLElement>(selector(axis.axisId));
      return [axis.axisId, element === null ? "(missing)" : read(element)];
    }),
  );
}

function shownView(): View {
  return {
    levels: radarLevels(),
    kinds: byAxis((axisId) => `[data-axis-card='${axisId}']`, (element) => element.dataset.axisKind ?? ""),
    details: byAxis((axisId) => `[data-axis-detail='${axisId}']`, (element) => element.textContent ?? ""),
    results: byAxis((axisId) => `[data-axis-result='${axisId}']`, (element) => element.textContent ?? ""),
  };
}

/** 詳しい分析の、軸ごとの回答の内訳の行 */
function breakdownRows(axisId: string): string[] {
  return Array.from(document.querySelectorAll(`[data-axis-trace='${axisId}'] [data-axis-breakdown] li`)).map(
    (row) => row.textContent ?? "",
  );
}

function repeatedThemesIn(text: string): string[] {
  return [...text.matchAll(THEME_LIST)]
    .map((match) => match[1] ?? "")
    .filter((list) => {
      const names = list.split(/、|や/u);
      return new Set(names).size !== names.length;
    });
}

function nextButton() {
  return screen.getByRole("button", { name: /次の質問へ|結果を見る/u });
}

function choose(labelStart: string) {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${labelStart}：`, "u") }));
}

function start() {
  const view = render(<ValuesDiagnosisV2 questionSet={SET} />);
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
  return view;
}

function answerAll(plan: readonly Step[]) {
  for (const step of plan) {
    if (step === "skip") {
      fireEvent.click(screen.getByRole("button", { name: "スキップ" }));
    } else {
      choose(step);
      fireEvent.click(nextButton());
    }
  }
}

function every(step: Step): readonly Step[] {
  return DRAFT.map(() => step);
}

function questionAt(index: number) {
  const question = DRAFT[index];
  if (question === undefined) {
    throw new Error(`the draft has no question ${index}`);
  }
  return question;
}

function card(questionId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-question-id='${questionId}']`);
  if (element === null) {
    throw new Error(`missing card ${questionId}`);
  }
  return element;
}

/**
 * 5段階の答えを混ぜた12問の回答（スキップなし）。各軸の寄与の合計は、公共基盤の充実 +5、公平性 −2、将来への投資 −5、
 * 暮らしの安定 +1、個人の可能性 −2、地域のつながり +3（水準は +1、−1、−1、0、−1、+1）
 */
const MIXED: readonly Step[] = [
  "Aを強く重視", // 1 人口・窓口（公共基盤 / 公平性）
  "Bをやや重視", // 2 人口・予算（将来 / 暮らし）
  "同程度", // 3 防災・避難（つながり / 公共基盤）
  "Aをやや重視", // 4 防災・備え（公平性 / 将来）
  "Bを強く重視", // 5 教育・学校（可能性 / つながり）
  "Aを強く重視", // 6 教育・子育て支援（暮らし / 可能性）
  "Aをやや重視", // 7 交通・支え方（つながり / 暮らし）
  "Aを強く重視", // 8 交通・予算（公共基盤 / 将来）
  "Bをやや重視", // 9 経済・働く場（将来 / 可能性）
  "同程度", // 10 経済・支援（公平性 / つながり）
  "Bをやや重視", // 11 医療・予算（暮らし / 公共基盤）
  "Aをやや重視", // 12 医療・担い手（可能性 / 公平性）
];

// ---------------------------------------------------------------------------
// 分析文と計算の整合（画面を使わない属性テスト）
// ---------------------------------------------------------------------------

describe("12問の分析文（axisNarrative）と計算（axisAnalysis）の整合", () => {
  it("どの回答でも、各軸の分析文は、その軸の4問の回答から作られ、計算の水準と向きが一致する。内訳を推測しない案内に落ちない（属性テスト）", () => {
    fc.assert(
      fc.property(answersArbitrary, (answers) => {
        const values = analyzedValues(answers);
        for (const { axis, links } of traceAxisAnswers(DRAFT, UI_VALUE_AXES, answers)) {
          const value = values.find((item) => item.axisId === axis.axisId);
          const narrative = narrateAxis({ axis, axes: UI_VALUE_AXES, value, links });
          expect(links.map((link) => link.side).sort(), axis.axisId).toEqual(["A", "A", "B", "B"]);
          expect(narrative.rows, axis.axisId).toHaveLength(4);
          expect(narrative.detail, axis.axisId).not.toBe(FALLBACK);
          expect(narrative.kind, axis.axisId).not.toBe("ZERO_UNVERIFIED");
          // 同じテーマの質問が2問あっても、テーマ名を重ねない。説明は140字以内（PR #25 の目安）
          expect(repeatedThemesIn(narrative.detail), narrative.detail).toEqual([]);
          expect(narrative.detail.length, narrative.detail).toBeLessThanOrEqual(140);
          if (value?.state === "DETERMINED") {
            expect(KINDS_OF_LEVEL[value.level], `${axis.axisId} ${narrative.detail}`).toContain(narrative.kind);
            expect(narrative.rows.filter((row) => row.used), axis.axisId).toHaveLength(value.usableQuestions);
            expect(narrative.limited, axis.axisId).toBe(value.usableQuestions === 1);
            // 計算に使った回答は、どれも文に出る（優先したもの。「同程度」は「同程度」と述べる）。説明は3文まで
            expect((narrative.detail.match(/。/gu) ?? []).length, narrative.detail).toBeLessThanOrEqual(3);
            const used = links.flatMap((link) => {
              const answer = link.answer;
              if (answer === undefined || answer === "SKIPPED") {
                return [];
              }
              const sign = { A_STRONG: 1, A_LEAN: 1, BALANCED: 0, B_LEAN: -1, B_STRONG: -1 }[answer] * (link.side === "A" ? 1 : -1);
              const opposing = link.side === "A" ? link.question.optionB : link.question.optionA;
              return [{ theme: link.question.themeLabel, sign, opposingId: opposing.valueAxisId }];
            });
            for (const item of used) {
              const where = `${axis.axisId} ${item.theme} ${narrative.detail}`;
              if (item.sign > 0) {
                expect(narrative.detail, where).toContain(PHRASES[axis.axisId] ?? "?");
              } else if (item.sign < 0) {
                expect(narrative.detail, where).toContain(PHRASES[item.opposingId] ?? "?");
              } else {
                expect(narrative.detail, where).toContain("同程度");
              }
            }
            // 傾き0の3つの区別: 「同程度」だけ、両方の側を選んだ、片側を選んだほかは「同程度」
            if (value.level === 0) {
              const toward = new Set(used.map((item) => Math.sign(item.sign)).filter((sign) => sign !== 0));
              expect(narrative.kind, axis.axisId).toBe(toward.size === 0 ? "BALANCED" : toward.size === 2 ? "OFFSET" : "MOSTLY_BALANCED");
              expect(narrative.detail.includes("方向が分かれています"), axis.axisId).toBe(toward.size === 2);
            }
          } else {
            expect(value?.state, axis.axisId).toBe("UNDETERMINED");
            expect(narrative.kind, axis.axisId).toBe("UNDETERMINED");
            expect(narrative.rows.some((row) => row.used), axis.axisId).toBe(false);
          }
        }
      }),
      { seed: 20_261_205, numRuns: 300 },
    );
  });
});

// ---------------------------------------------------------------------------
// 結果画面
// ---------------------------------------------------------------------------

describe("12問（6テーマ×2問）の結果画面: レーダー、分析文、詳しい分析が、同じ計算の結果を示す", () => {
  it("各軸に4問の回答が反映される: 詳しい分析に、どの軸も4問の行が並び、レーダーの点と分析文は、その4問から計算した結果と一致する", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    start();
    answerAll(MIXED);
    const answers = answersOfPlan(MIXED);

    expect(shownView()).toEqual(expectedView(answers));
    expect(radarLevels()).toEqual({
      FAIRNESS: -1,
      STABILITY: 0,
      FUTURE: -1,
      OPPORTUNITY: -1,
      COMMUNITY: 1,
      INFRASTRUCTURE: 1,
    });
    for (const axis of UI_VALUE_AXES) {
      const rows = breakdownRows(axis.axisId);
      expect(rows, axis.axisId).toHaveLength(4);
      expect(rows.some((row) => row.includes("計算に入れていません")), axis.axisId).toBe(false);
      const questions = Array.from(
        document.querySelectorAll<HTMLElement>(`[data-axis-trace='${axis.axisId}'] [data-trace-question]`),
      ).map((element) => element.dataset.traceQuestion);
      expect(questions, axis.axisId).toEqual(
        DRAFT.filter(
          (question) => question.optionA.valueAxisId === axis.axisId || question.optionB.valueAxisId === axis.axisId,
        ).map((question) => question.questionId),
      );
    }
    // 個人の可能性は、教育・子育ての2問にも出る。内訳の行は質問ごとに出し、画面の部品のキーが重ならない
    expect(breakdownRows("OPPORTUNITY").filter((row) => row.startsWith("教育・子育て"))).toHaveLength(2);
    expect(errors.mock.calls.filter((call) => String(call[0]).includes("same key"))).toEqual([]);
  });

  it("回答を変えると、その質問の2軸だけ、レーダーの点、分析文、詳しい分析の文が変わる", () => {
    start();
    answerAll(every("Aを強く重視"));
    const before = shownView();
    const transportFuture = questionAt(7);
    expect(transportFuture.questionId).toBe("draft-v2-transport-future");

    // 8問目（地域交通・移動の予算。A: 公共基盤の充実、B: 将来への投資）を「Bを強く重視」に答え直す
    fireEvent.click(within(card(transportFuture.questionId)).getByRole("button", { name: /この質問に答え直す/u }));
    choose("Bを強く重視");
    fireEvent.click(screen.getByRole("button", { name: "結果に戻る" }));
    const after = shownView();

    // 公共基盤の充実: +2 − 2 − 2 − 2 = −4 → −1。将来への投資: +2 − 2 + 2 + 2 = +4 → +1
    expect(after.levels.INFRASTRUCTURE).toBe(-1);
    expect(after.levels.FUTURE).toBe(1);
    expect(after.kinds.INFRASTRUCTURE).toBe("LEAN_OTHER");
    expect(after.kinds.FUTURE).toBe("LEAN_THIS");
    for (const axisId of ["INFRASTRUCTURE", "FUTURE"]) {
      expect(after.details[axisId], axisId).not.toBe(before.details[axisId]);
      expect(after.results[axisId], axisId).not.toBe(before.results[axisId]);
    }
    for (const axisId of ["FAIRNESS", "STABILITY", "OPPORTUNITY", "COMMUNITY"]) {
      expect(after.levels[axisId], axisId).toBe(before.levels[axisId]);
      expect(after.kinds[axisId], axisId).toBe(before.kinds[axisId]);
      expect(after.details[axisId], axisId).toBe(before.details[axisId]);
      expect(after.results[axisId], axisId).toBe(before.results[axisId]);
    }
    expect(after).toEqual(expectedView({ ...answersOfPlan(every("Aを強く重視")), [transportFuture.questionId]: "B_STRONG" }));
    expect(document.querySelector("[data-radar-all-zero]")).toBeNull();
  });

  it("スキップは0点にしない: 公共基盤の充実の4問のうち3問をスキップすると、残りの1問だけで計算し（+2。0点として入れると+1）、そのことを示す", () => {
    const plan: Step[] = [...every("同程度")];
    plan[0] = "Aを強く重視"; // 人口・窓口（A: 公共基盤の充実）
    plan[2] = "skip"; // 防災・避難
    plan[7] = "skip"; // 交通・予算
    plan[10] = "skip"; // 医療・予算
    start();
    answerAll(plan);

    const shown = shownView();
    expect(shown).toEqual(expectedView(answersOfPlan(plan)));
    expect(shown.levels.INFRASTRUCTURE).toBe(2);
    expect(shown.kinds.INFRASTRUCTURE).toBe("STRONG_THIS");
    expect(shown.details.INFRASTRUCTURE).toBe(
      "人口減少・地域活性化では、地域の施設や設備の充実を強く優先しました。この結果は、人口減少・地域活性化の1問だけに基づくため、参考程度です。",
    );
    expect(shown.results.INFRASTRUCTURE).toContain("1問から");
    expect(breakdownRows("INFRASTRUCTURE").filter((row) => row.endsWith("スキップしたため、計算に入れていません"))).toHaveLength(3);
    // スキップした質問の、もう一方の軸も、残りの3問だけで計算する（「同程度」だけなので0。「同程度と回答」と述べる）
    for (const axisId of ["COMMUNITY", "FUTURE", "STABILITY"]) {
      expect(shown.kinds[axisId], axisId).toBe("BALANCED");
      expect(breakdownRows(axisId).filter((row) => row.endsWith("スキップしたため、計算に入れていません")), axisId).toHaveLength(1);
    }
    expect(document.querySelector("[data-radar-missing-note='true']")).toHaveTextContent("スキップ・未回答の質問は、計算に入れていません。");
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("12問中9問に回答しました（スキップ 3問）");
  });

  it("1つの軸の4問のうち1問だけを「やや」選び、ほかが「同程度」のときは、レーダーは0で、選んだ方向が分かれたとは書かず、同程度の回答で0になったと述べる", () => {
    const plan: Step[] = [...every("同程度")];
    plan[0] = "Aをやや重視"; // 人口・窓口（A: 公共基盤の充実）。公共基盤の充実は +1、0、0、0 → 0
    start();
    answerAll(plan);

    const shown = shownView();
    expect(shown).toEqual(expectedView(answersOfPlan(plan)));
    expect(shown.levels.INFRASTRUCTURE).toBe(0);
    expect(shown.kinds.INFRASTRUCTURE).toBe("MOSTLY_BALANCED");
    expect(shown.details.INFRASTRUCTURE).toBe(
      "人口減少・地域活性化では、地域の施設や設備の充実をやや優先しました。防災、地域交通や医療・福祉では、どちらの選択肢も同程度と回答したため、傾きが0になりました。",
    );
    // 同じ質問のもう一方の軸（公平性）も、比べた相手をやや選んだ1問のほかは「同程度」
    expect(shown.kinds.FAIRNESS).toBe("MOSTLY_BALANCED");
    expect(shown.details.FAIRNESS).toMatch(/^人口減少・地域活性化では、公平な利用機会よりも地域の施設や設備の充実をやや優先しました。/u);
    // それ以外の4軸は、「同程度」だけ
    for (const axisId of ["STABILITY", "FUTURE", "OPPORTUNITY", "COMMUNITY"]) {
      expect(shown.kinds[axisId], axisId).toBe("BALANCED");
    }
    expect(document.querySelectorAll("[data-axis-offset-note='true']")).toHaveLength(0);
  });

  it("全問スキップでは、どの軸もレーダーに点を置かず、分析できないと述べる。同じテーマの2問は、テーマ名を1回だけ挙げる", () => {
    start();
    answerAll(every("skip"));
    const shown = shownView();
    expect(shown).toEqual(expectedView(answersOfPlan(every("skip"))));
    expect(Object.values(shown.levels)).toEqual(UI_VALUE_AXES.map(() => "NONE"));
    expect(Object.values(shown.kinds)).toEqual(UI_VALUE_AXES.map(() => "UNDETERMINED"));
    expect(shown.details.OPPORTUNITY).toBe("教育・子育て、地域経済・雇用や医療・福祉の質問をスキップしたため、分析できません。");
  });

  it.each(["Aを強く重視", "Bを強く重視", "Aをやや重視", "Bをやや重視"])(
    "全問「%s」では、6軸とも傾き0で、どの軸も、質問によって選んだ方向が分かれたと述べる（「同程度」とは書かない）",
    (step) => {
      start();
      answerAll(every(step));
      const shown = shownView();
      expect(shown).toEqual(expectedView(answersOfPlan(every(step))));
      expect(Object.values(shown.levels)).toEqual(UI_VALUE_AXES.map(() => 0));
      expect(Object.values(shown.kinds)).toEqual(UI_VALUE_AXES.map(() => "OFFSET"));
      for (const axis of UI_VALUE_AXES) {
        expect(shown.details[axis.axisId], axis.axisId).toMatch(/質問によって選んだ方向が分かれています。$/u);
        expect(shown.details[axis.axisId], axis.axisId).not.toContain("同程度");
      }
      expect(document.querySelector("[data-radar-all-zero='true']")).toHaveTextContent("2問ずつになるため");
      expect(document.querySelectorAll("[data-axis-offset-note='true']")).toHaveLength(UI_VALUE_AXES.length);
    },
  );

  it("いろいろな回答で、レーダーの点、カードの分析文、詳しい分析の文が、いつも同じ計算の結果を示す（回答を結果画面に直接渡す）", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const answers of fc.sample(answersArbitrary, { seed: 20_261_205, numRuns: 30 })) {
      const view = render(
        <DilemmaResultPage answers={answers} onEdit={() => undefined} onRestart={() => undefined} questions={DRAFT} setStatus="DRAFT" />,
      );
      expect(shownView(), JSON.stringify(answers)).toEqual(expectedView(answers));
      view.unmount();
    }
    expect(errors.mock.calls.filter((call) => String(call[0]).includes("same key"))).toEqual([]);
  });
});

describe("12問の回答の振り返りと答え直し", () => {
  it("振り返りには12問の欄を質問の順に出し（6つのテーマのカードに2問ずつ）、テーマと回答を示す。欄から答え直すと、その質問だけが変わる", () => {
    const plan: Step[] = [...MIXED];
    plan[4] = "skip";
    start();
    answerAll(plan);

    const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-question-id]"));
    expect(cards.map((element) => element.dataset.questionId)).toEqual(DRAFT.map((question) => question.questionId));
    cards.forEach((element, index) => {
      const question = questionAt(index);
      const step = plan[index] ?? "";
      // 質問の欄は、そのテーマのカード（テーマ名の見出しがある）の中にある。1つのテーマのカードに2問ずつ入る
      const themeCard = element.closest<HTMLElement>("[data-theme-id]");
      expect(themeCard, question.questionId).not.toBeNull();
      expect(within(themeCard as HTMLElement).getByRole("heading", { level: 3 })).toHaveTextContent(question.themeLabel);
      expect(themeCard?.querySelectorAll("[data-question-id]"), question.questionId).toHaveLength(2);
      expect(element.dataset.answer, question.questionId).toBe(step === "skip" ? "SKIPPED" : CODE_OF_LABEL[step]);
      expect(element, question.questionId).toHaveTextContent(step === "skip" ? "スキップしました（回答なし）。" : `「${step}」を選びました。`);
    });
    const answersBefore = cards.map((element) => element.dataset.answer);

    // 9問目（地域経済・雇用の1問目）をカードから答え直す
    const jobs = questionAt(8);
    fireEvent.click(within(card(jobs.questionId)).getByRole("button", { name: /この質問に答え直す/u }));
    expect(screen.getByText(/12問中/u)).toHaveTextContent("12問中 9問目");
    expect(screen.getByText(jobs.situation)).toBeInTheDocument();
    choose("Aを強く重視");
    fireEvent.click(screen.getByRole("button", { name: "結果に戻る" }));

    expect(card(jobs.questionId)).toHaveAttribute("data-answer", "A_STRONG");
    expect(card(jobs.questionId)).toHaveTextContent(`「${LABEL_OF_CODE.A_STRONG}」を選びました。`);
    const answersAfter = Array.from(document.querySelectorAll<HTMLElement>("[data-question-id]")).map(
      (element) => element.dataset.answer,
    );
    expect(answersAfter).toEqual(answersBefore.map((answer, index) => (index === 8 ? "A_STRONG" : answer)));
    expect(shownView()).toEqual(expectedView({ ...answersOfPlan(plan), [jobs.questionId]: "A_STRONG" }));
  });

  it("「回答を見直す」は1問目から答え直しになり、「結果に戻る」で回答を残したまま結果へ戻る。「最初からやり直す」は回答を消して1問目に戻る", () => {
    start();
    answerAll(MIXED);
    const before = shownView();

    fireEvent.click(screen.getByRole("button", { name: "回答を見直す" }));
    expect(screen.getByText(/12問中/u)).toHaveTextContent("12問中 1問目");
    fireEvent.click(screen.getByRole("button", { name: "結果に戻る" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
    expect(shownView()).toEqual(before);

    fireEvent.click(screen.getByRole("button", { name: "最初からやり直す" }));
    fireEvent.click(screen.getByRole("button", { name: "回答を消して最初から" }));
    expect(screen.getByText(/12問中/u)).toHaveTextContent("12問中 1問目");
    expect(screen.getAllByRole("radio").every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
    expect(screen.queryByRole("button", { name: "結果に戻る" })).not.toBeInTheDocument();
  });
});
