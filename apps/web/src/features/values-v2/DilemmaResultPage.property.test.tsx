// @vitest-environment jsdom
import { levelOf } from "@ehime-vote-navigator/domain/regional-values";
import { render, within } from "@testing-library/react";
import fc from "fast-check";
import { beforeAll, describe, expect, it } from "vitest";

import "../../../../../tests/harness/react-renderer.js";
import { computeValueAxes } from "./axisAnalysis.js";
import { DEMO_DILEMMAS, DILEMMA_SCALE, UI_VALUE_AXES } from "./demoDilemmas.js";
import { DilemmaResultPage } from "./pages/DilemmaResultPage.js";
import type { DilemmaAnswer, DilemmaAnswers, UiAxisResult } from "./uiTypes.js";

/*
 * 結果画面の表示が、回答から計算した6軸の結果と一致することの確認（属性テスト）。
 * 6問それぞれを、5段階・スキップ・未回答のどれかにした任意の回答で結果画面を描き、次を確かめる。
 * - 「6つの考え方」の「この軸への反映」に出す寄与が、回答と考え方A・Bの側から決まる。
 *   画面に出した寄与の合計と問数だけから、仕様の丸めと段階の規則で、画面の水準を再現できる。
 * - レーダーの点が、その水準の目盛りの六角形の頂点にある。分析できない軸は、点を置かず、軸を点線にする。
 * - 図の軸名の下の値、図の下の文、図の読み上げ用の名前、「6つの考え方」の分析の文が、同じ水準を示す。
 * - 塗り（全軸を分析できたときだけ1つの多角形、そうでなければ隣り合う2軸がどちらも分析できたところの三角形）、
 *   回答状況の1行、傾き0の注記、回答の振り返りの位置が、回答と計算に合う。
 * 寄与の表、丸めの式、段階の境目は、axisAnalysis.ts を使わずに、仕様（records/values-v2-axis-analysis.md の2と3）から書いた。
 * 段階の判定は domain の levelOf を使う。
 */

/**
 * 段階の境目（仕様の3の t1 = 50、t2 = 150）。config/regional-values/map.json と同じ値であることは
 * axisAnalysis.test.ts が確かめる（このファイルは jsdom で動くため、設定ファイルを読まない）
 */
const THRESHOLDS = { t1: 50, t2: 150 } as const;

/** 回答の符号つきの値（仕様の2の表） */
const SIGNED: Readonly<Record<string, number>> = {
  A_STRONG: 2,
  A_LEAN: 1,
  BALANCED: 0,
  B_LEAN: -1,
  B_STRONG: -2,
};

/** 水準ごとの文（図の下の文と「6つの考え方」の分析の文が含む語句） */
const LEVEL_PHRASES: Readonly<Record<string, string>> = {
  "2": "この考え方の側を選ぶことが多かった",
  "1": "この考え方の側をやや選んだ",
  "0": "差し引きで0になった",
  "-1": "もう一方の考え方をやや選んだ",
  "-2": "もう一方の考え方を選ぶことが多かった",
};

const UNDETERMINED_TEXTS: Readonly<Record<string, string>> = {
  SKIPPED: "分析できません（この考え方が出てくる質問をスキップしました）",
  UNANSWERED: "分析できません（この考え方が出てくる質問が未回答です）",
  "SKIPPED,UNANSWERED": "分析できません（この考え方が出てくる質問は、スキップと未回答です）",
};

const ANSWER_VALUES: readonly DilemmaAnswer[] = [...DILEMMA_SCALE.map((option) => option.code), "SKIPPED"];

/** 6問それぞれに、回答・スキップ・未回答（キーなし）のどれかを割り当てる */
const answersArbitrary: fc.Arbitrary<DilemmaAnswers> = fc
  .tuple(...DEMO_DILEMMAS.map(() => fc.option(fc.constantFrom(...ANSWER_VALUES), { nil: undefined })))
  .map((values) => answersOf(values));

function answersOf(values: readonly (DilemmaAnswer | undefined)[]): DilemmaAnswers {
  const answers: Record<string, DilemmaAnswer> = {};
  DEMO_DILEMMAS.forEach((question, index) => {
    const value = values[index];
    if (value !== undefined) {
      answers[question.questionId] = value;
    }
  });
  return answers;
}

type Point = Readonly<{ x: number; y: number }>;

function pointsOf(polygon: Element | null): Point[] {
  return (polygon?.getAttribute("points") ?? "")
    .trim()
    .split(/\s+/u)
    .filter((pair) => pair !== "")
    .map((pair) => {
      const [x, y] = pair.split(",").map(Number);
      return { x: x ?? Number.NaN, y: y ?? Number.NaN };
    });
}

function distance(left: Point, right: Point): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

/** 仕様の丸め R(n, m) = floor((200n + m) / (2m)) と、段階の判定 */
function levelFromContributions(contributions: readonly number[]): number {
  const n = contributions.reduce((sum, value) => sum + value, 0);
  const m = contributions.length;
  return levelOf(Math.floor((200 * n + m) / (2 * m)), THRESHOLDS.t1, THRESHOLDS.t2);
}

function expectedShortValue(level: number): string {
  return level > 0 ? `+${level}` : String(level);
}

function childrenNamed(parent: Element, tagName: string): Element[] {
  return Array.from(parent.children).filter((child) => child.tagName.toLowerCase() === tagName);
}

/** 回答と表示の一致を、1つの回答について確かめる */
function checkResultPage(answers: DilemmaAnswers) {
  const computed = computeValueAxes({ questions: DEMO_DILEMMAS, axes: UI_VALUE_AXES, answers });
  if (computed.status !== "ANALYZED") {
    throw new Error("the demo questions must always be analyzable");
  }
  const results: readonly UiAxisResult[] = computed.values;

  const view = render(
    <DilemmaResultPage
      answers={answers}
      onEdit={() => undefined}
      onRestart={() => undefined}
      questions={DEMO_DILEMMAS}
      setStatus="DEMO"
    />,
  );
  try {
    const page = within(view.container);
    const radar = page.getByRole("region", { name: "価値観レーダー" });
    const figure = radar.querySelector("figure");
    const svg = figure?.querySelector("svg");
    if (figure === null || figure === undefined || svg === null || svg === undefined) {
      throw new Error("the radar is missing");
    }
    expect(figure).toHaveAttribute("data-radar-mode", "analysis");
    const imageLabel = svg.getAttribute("aria-label") ?? "";
    const axisLines = childrenNamed(svg, "line").slice(0, UI_VALUE_AXES.length);
    const labels = childrenNamed(svg, "text");
    expect(labels).toHaveLength(UI_VALUE_AXES.length);
    const outer = pointsOf(svg.querySelector("polygon[data-level='2']"));
    const trace = page.getByRole("region", { name: "6つの考え方（価値観の軸）" });

    const determined: boolean[] = [];
    UI_VALUE_AXES.forEach((axis, index) => {
      const result = results[index];
      expect(result?.axisId, axis.axisId).toBe(axis.axisId);

      // 「この軸への反映」の寄与は、回答と考え方A・Bの側から決まる（スキップと未回答は NONE）
      const links = Array.from(trace.querySelectorAll<HTMLElement>(`[data-axis-trace='${axis.axisId}'] [data-trace-question]`));
      expect(links, axis.axisId).toHaveLength(2);
      const contributions: number[] = [];
      const missing = new Set<string>();
      for (const link of links) {
        const question = DEMO_DILEMMAS.find((candidate) => candidate.questionId === link.dataset.traceQuestion);
        const answer = question === undefined ? undefined : answers[question.questionId];
        expect(link.dataset.traceAnswer).toBe(answer ?? "UNANSWERED");
        const shown = link.querySelector("[data-trace-contribution]")?.getAttribute("data-trace-contribution");
        if (answer === undefined || answer === "SKIPPED") {
          expect(shown, axis.axisId).toBe("NONE");
          expect(link).toHaveTextContent("計算に入れていません（回答なし）");
          missing.add(answer === "SKIPPED" ? "SKIPPED" : "UNANSWERED");
        } else {
          const signed = SIGNED[answer] ?? Number.NaN;
          // B側は符号を反転する。「同程度」（0）は -0 にしない（画面の属性は "0"）
          const expected = link.dataset.traceSide === "A" ? signed : 0 - signed;
          expect(Number(shown), axis.axisId).toBe(expected);
          contributions.push(Number(shown));
        }
      }

      const dot = svg.querySelector(`circle[data-axis='${axis.axisId}']`);
      const axisLine = axisLines[index];
      const valueText = labels[index]?.lastElementChild?.textContent;
      const description = radar.querySelector(`[data-axis-description='${axis.axisId}']`)?.textContent ?? "";
      const analysisText = trace.querySelector(`[data-axis-result='${axis.axisId}']`)?.textContent ?? "";
      // 軸は中心から外枠の頂点へ伸びる
      expect(Number(axisLine?.getAttribute("x2"))).toBeCloseTo(outer[index]?.x ?? Number.NaN, 0);
      expect(Number(axisLine?.getAttribute("y2"))).toBeCloseTo(outer[index]?.y ?? Number.NaN, 0);
      // 図の下の文と「6つの考え方」の分析の文と読み上げ用の名前は、同じ文を出す
      expect(description.startsWith(`${axis.label}：`), axis.axisId).toBe(true);
      const sentence = description.slice(axis.label.length + 1);
      expect(analysisText).toBe(`分析：${sentence}`);
      expect(imageLabel).toContain(`${axis.label}：${sentence}`);

      if (contributions.length === 0) {
        // 根拠になる回答がない軸は、0として描かず、点線で「分析できません」と示す
        expect(result?.state, axis.axisId).toBe("UNDETERMINED");
        expect(dot, axis.axisId).toBeNull();
        expect(axisLine).toHaveAttribute("data-undetermined", "true");
        expect(valueText).toBe("分析できません");
        expect(sentence).toBe(UNDETERMINED_TEXTS[["SKIPPED", "UNANSWERED"].filter((reason) => missing.has(reason)).join(",")]);
        determined.push(false);
        return;
      }

      // 画面に出した寄与だけから、仕様の規則で水準を再現でき、計算の結果と一致する
      const level = levelFromContributions(contributions);
      expect(result?.state, axis.axisId).toBe("DETERMINED");
      expect(result?.state === "DETERMINED" ? result.level : null, axis.axisId).toBe(level);
      expect(result?.state === "DETERMINED" ? result.usableQuestions : null, axis.axisId).toBe(contributions.length);
      // 点は、その水準の目盛りの六角形の頂点にある
      const ring = pointsOf(svg.querySelector(`polygon[data-level='${level}']`));
      const vertex = ring[index];
      if (dot === null || vertex === undefined) {
        throw new Error(`the dot or the ring of ${axis.axisId} is missing`);
      }
      expect(distance({ x: Number(dot.getAttribute("cx")), y: Number(dot.getAttribute("cy")) }, vertex), axis.axisId).toBeLessThan(0.1);
      expect(axisLine).not.toHaveAttribute("data-undetermined");
      expect(valueText).toBe(expectedShortValue(level));
      // 文は、その水準の語句だけを含む。1問だけのときは「1問から」、0のときは中立ではないと添える
      for (const [phraseLevel, phrase] of Object.entries(LEVEL_PHRASES)) {
        expect(sentence.includes(phrase), `${axis.axisId} ${phraseLevel}`).toBe(phraseLevel === String(level));
      }
      expect(sentence.includes("（1問から"), axis.axisId).toBe(contributions.length === 1);
      expect(sentence.includes("中立という意味ではない"), axis.axisId).toBe(level === 0);
      determined.push(true);
    });

    // 塗り: 全軸を分析できたときだけ1つの多角形。そうでなければ、隣り合う2軸がどちらも分析できたところだけ
    const allDetermined = determined.every(Boolean);
    const adjacentPairs = determined.filter((value, index) => value && determined[(index + 1) % determined.length] === true).length;
    expect(svg.querySelectorAll("polygon[data-result='area']")).toHaveLength(allDetermined ? 1 : 0);
    expect(svg.querySelectorAll("polygon[data-result='wedge']")).toHaveLength(allDetermined ? 0 : adjacentPairs);
    expect(svg.querySelectorAll("circle[data-axis]")).toHaveLength(determined.filter(Boolean).length);

    // 傾き0の注記は、分析できた軸が1つ以上あり、どれも0のときだけ出す
    const levels = results.flatMap((result) => (result.state === "DETERMINED" ? [result.level] : []));
    const allZero = radar.querySelector("[data-radar-all-zero='true']");
    if (levels.length > 0 && levels.every((level) => level === 0)) {
      expect(allZero?.textContent?.startsWith(allDetermined ? "どの考え方も、傾きが0になりました。" : "分析できた考え方は、どれも傾きが0になりました。")).toBe(true);
    } else {
      expect(allZero).toBeNull();
    }

    // 回答状況の1行
    const values = DEMO_DILEMMAS.map((question) => answers[question.questionId]);
    const answered = values.filter((value) => value !== undefined && value !== "SKIPPED").length;
    const skipped = values.filter((value) => value === "SKIPPED").length;
    const unanswered = values.filter((value) => value === undefined).length;
    const parts = [skipped > 0 ? `スキップ ${skipped}問` : null, unanswered > 0 ? `未回答 ${unanswered}問` : null].filter(
      (part): part is string => part !== null,
    );
    expect(page.getAllByRole("status")[0]?.textContent).toBe(
      `${DEMO_DILEMMAS.length}問中${answered}問に回答しました${parts.length > 0 ? `（${parts.join("、")}）` : ""}`,
    );

    // 回答の振り返り: 5段階の位置。スキップと未回答は位置を持たない（0点や「同程度」として描かない）
    for (const question of DEMO_DILEMMAS) {
      const item = view.container.querySelector(`[data-question-id='${question.questionId}']`);
      const answer = answers[question.questionId];
      const position = DILEMMA_SCALE.findIndex((option) => option.code === answer);
      expect(item).toHaveAttribute("data-answer", answer ?? "UNANSWERED");
      expect(item).toHaveAttribute("data-position", position >= 0 ? String(position) : "none");
    }

    // 「同じくらい」の表現、順位、一致率は、どの回答でも出さない
    expect(view.container).not.toHaveTextContent(/同じくらい|一致率|ランキング|[0-9０-９]+位/u);
  } finally {
    view.unmount();
  }
}

beforeAll(() => {
  // jsdom は window.scrollTo を実装していない（結果画面は表示のたびに先頭へ戻して見出しにフォーカスする）
  window.scrollTo = () => undefined;
});

describe("DilemmaResultPage（v2）の表示と計算の一致", () => {
  it(
    "任意の回答（5段階・スキップ・未回答）で、レーダー・文・寄与・塗り・注記・回答状況が計算の結果と一致する",
    { timeout: 120_000 },
    () => {
      const allOf = (value: DilemmaAnswer | undefined) => answersOf(DEMO_DILEMMAS.map(() => value));
      fc.assert(fc.property(answersArbitrary, checkResultPage), {
        numRuns: 100,
        examples: [
          // すべて「Aを強く重視」: 6軸とも0（打ち消し合い）
          [allOf("A_STRONG")],
          // すべてスキップ / すべて未回答: 6軸とも分析できない
          [allOf("SKIPPED")],
          [allOf(undefined)],
          // AとBを交互に強く選ぶ: +2、−2、0 が混ざる
          [answersOf(DEMO_DILEMMAS.map((_, index) => (index % 2 === 0 ? "A_STRONG" : "B_STRONG")))],
          // すべて「同程度」: 6軸とも、回答として数えた0
          [allOf("BALANCED")],
        ],
      });
    },
  );
});
