// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import "../../../../../tests/harness/react-renderer.js";
import { computeValueAxes, traceAxisAnswers } from "./axisAnalysis.js";
import { narrateAxis } from "./axisNarrative.js";
import { UI_VALUE_AXES } from "./demoDilemmas.js";
import { DEMO_DILEMMAS_12 } from "./demoDilemmas12.js";
import { PUBLIC_QUESTION_SET } from "./questionSets.js";
import type { DilemmaAnswer, UiPolicyLinkRenderer } from "./uiTypes.js";
import { ValuesDiagnosisV2 } from "./ValuesDiagnosisV2.js";

/*
 * 12問版（既定の公開の質問セット。6テーマ×2問）の診断の流れの確認。
 * 開始画面 → 12問 → 結果（レーダー、6つの考え方、テーマごとの振り返り、政策比較へのリンク）→ 答え直し。
 */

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

const LABEL_TO_CODE: Readonly<Record<string, DilemmaAnswer>> = {
  Aを強く重視: "A_STRONG",
  Aをやや重視: "A_LEAN",
  同程度: "BALANCED",
  Bをやや重視: "B_LEAN",
  Bを強く重視: "B_STRONG",
  skip: "SKIPPED",
};

/** 12問の回答の組合せ（どの軸にも、強さと向きが混ざる） */
const MIXED_PLAN = [
  "Aを強く重視",
  "Bをやや重視",
  "同程度",
  "Aをやや重視",
  "skip",
  "Bを強く重視",
  "Aを強く重視",
  "同程度",
  "Bをやや重視",
  "skip",
  "Aをやや重視",
  "Bを強く重視",
] as const;

const renderPolicyLink: UiPolicyLinkRenderer = ({ themeId, className, children }) => (
  <a className={className} data-policy-link={themeId} href={`/comparison/${themeId}`}>
    {children}
  </a>
);

function progress() {
  return screen.getByText(/12問中/u);
}

function nextButton() {
  return screen.getByRole("button", { name: /次の質問へ|結果を見る/u });
}

function choose(labelStart: string) {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${labelStart}：`, "u") }));
}

function renderApp() {
  return render(<ValuesDiagnosisV2 renderPolicyLink={renderPolicyLink} />);
}

function start() {
  renderApp();
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
}

function answerAll(plan: readonly string[]) {
  for (const step of plan) {
    if (step === "skip") {
      fireEvent.click(screen.getByRole("button", { name: "スキップ" }));
    } else {
      choose(step);
      fireEvent.click(nextButton());
    }
  }
}

function uniformPlan(label: string): readonly string[] {
  return Array.from({ length: 12 }, () => label);
}

function themeCards(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>("li[data-theme-id]"));
}

function planAnswers(plan: readonly string[]): Record<string, DilemmaAnswer> {
  const answers: Record<string, DilemmaAnswer> = {};
  plan.forEach((label, index) => {
    const question = DEMO_DILEMMAS_12[index];
    const code = LABEL_TO_CODE[label];
    if (question !== undefined && code !== undefined) {
      answers[question.questionId] = code;
    }
  });
  return answers;
}

describe("12問版: 開始画面と質問画面", () => {
  it("既定の公開の質問セットは12問で、開始画面に12問・約3分と、6テーマ（各2問）を出す", () => {
    expect(PUBLIC_QUESTION_SET.questions).toHaveLength(12);
    renderApp();
    expect(screen.getByText("12問・約3分")).toBeInTheDocument();
    const chips = Array.from(document.querySelectorAll<HTMLElement>("[data-start-theme]"));
    expect(chips).toHaveLength(6);
    for (const chip of chips) {
      expect(chip).toHaveTextContent("（2問）");
    }
    expect(screen.getByRole("note")).toHaveTextContent("デモ用の架空データです");
  });

  it("12問を、テーマ定義順に1問ずつ出し、進み具合を「12問中 N問目」で示す", () => {
    start();
    DEMO_DILEMMAS_12.forEach((question, index) => {
      expect(progress()).toHaveTextContent(`12問中 ${index + 1}問目`);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(question.situation);
      expect(screen.getByText(question.optionA.text, { selector: "li span" })).toBeInTheDocument();
      expect(screen.getByText(question.optionB.text, { selector: "li span" })).toBeInTheDocument();
      expect(screen.getAllByRole("radio")).toHaveLength(5);
      choose("Aをやや重視");
      fireEvent.click(nextButton());
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
  });

  it("初期状態は未回答で、未回答では次へ進めない。前へ戻る、スキップ、回答のし直しができる", () => {
    start();
    expect(screen.getAllByRole("radio").every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
    expect(nextButton()).toHaveAttribute("aria-disabled", "true");
    fireEvent.click(nextButton());
    expect(progress()).toHaveTextContent("12問中 1問目");
    expect(screen.getByRole("button", { name: /前の質問へ/u })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "スキップ" }));
    expect(progress()).toHaveTextContent("12問中 2問目");
    choose("Bをやや重視");
    fireEvent.click(nextButton());
    expect(progress()).toHaveTextContent("12問中 3問目");

    fireEvent.click(screen.getByRole("button", { name: /前の質問へ/u }));
    expect(screen.getByRole("radio", { name: /^Bをやや重視：/u })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: /前の質問へ/u }));
    expect(screen.getByRole("status")).toHaveTextContent("この質問はスキップしました");
    choose("Aを強く重視");
    expect(screen.getByRole("radio", { name: /^Aを強く重視：/u })).toBeChecked();
  });
});

describe("12問版: 結果画面", () => {
  it("12問に答えると、レーダーに6軸の点、6つの考え方のカード、6つのテーマカード（各2問）を出す", () => {
    start();
    answerAll(MIXED_PLAN);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("12問中10問に回答しました（スキップ 2問）");

    const figure = screen.getByRole("region", { name: "価値観レーダー" }).querySelector("figure");
    expect(figure).toHaveAttribute("data-radar-mode", "analysis");
    expect(figure?.querySelectorAll("circle")).toHaveLength(6);
    expect(document.querySelectorAll("[data-axis-card]")).toHaveLength(6);

    const cards = themeCards();
    expect(cards.map((card) => card.getAttribute("data-theme-id"))).toEqual([
      "TRANSPORT",
      "EDUCATION_CHILDCARE",
      "ECONOMY_EMPLOYMENT",
      "HEALTHCARE_WELFARE",
      "DISASTER_PREVENTION",
      "POPULATION_REVITALIZATION",
    ]);
    cards.forEach((card, themeIndex) => {
      const rows = Array.from(card.querySelectorAll<HTMLElement>("[data-question-id]"));
      expect(rows.map((row) => row.getAttribute("data-question-id"))).toEqual([
        DEMO_DILEMMAS_12[themeIndex * 2]?.questionId,
        DEMO_DILEMMAS_12[themeIndex * 2 + 1]?.questionId,
      ]);
      // スキップは位置を持たず、回答は5段階の位置を持つ
      for (const row of rows) {
        const answer = row.getAttribute("data-answer");
        expect(row.getAttribute("data-position") === "none").toBe(answer === "SKIPPED");
      }
    });
  });

  it("6つの考え方のカードの種類と分析文が、計算結果と一致する（画面と計算が食い違わない）", () => {
    start();
    answerAll(MIXED_PLAN);
    const computed = computeValueAxes({
      questions: DEMO_DILEMMAS_12,
      axes: UI_VALUE_AXES,
      answers: planAnswers(MIXED_PLAN),
    });
    if (computed.status !== "ANALYZED") {
      throw new Error("unexpected status");
    }
    for (const axis of UI_VALUE_AXES) {
      const card = document.querySelector<HTMLElement>(`[data-axis-card='${axis.axisId}']`);
      const detail = document.querySelector<HTMLElement>(`[data-axis-detail='${axis.axisId}']`);
      const value = computed.values.find((candidate) => candidate.axisId === axis.axisId);
      expect(card, axis.axisId).not.toBeNull();
      const result = value?.state === "DETERMINED" ? value : undefined;
      if (result === undefined) {
        expect(card?.getAttribute("data-axis-kind"), axis.axisId).toBe("UNDETERMINED");
        continue;
      }
      const expectedKind = { 2: "STRONG_THIS", 1: "LEAN_THIS", [-1]: "LEAN_OTHER", [-2]: "STRONG_OTHER" } as const;
      const kind = card?.getAttribute("data-axis-kind");
      if (result.level === 0) {
        expect(["BALANCED", "OFFSET"], axis.axisId).toContain(kind);
      } else {
        expect(kind, axis.axisId).toBe(expectedKind[result.level]);
      }
      const links = traceAxisAnswers(DEMO_DILEMMAS_12, UI_VALUE_AXES, planAnswers(MIXED_PLAN)).find(
        (trace) => trace.axis.axisId === axis.axisId,
      )?.links;
      expect(detail?.textContent, axis.axisId).toBe(
        narrateAxis({ axis, axes: UI_VALUE_AXES, value: result, links: links ?? [] }).detail,
      );
    }
  });

  it("すべて同じ側に答えると、どの軸も0で、打ち消し合いの注記を出す。すべて「同程度」の0とは文が異なる", () => {
    start();
    answerAll(uniformPlan("Aを強く重視"));
    expect(document.querySelector("[data-radar-all-zero='true']")).toHaveTextContent("打ち消し合って0になります。");
    const offsetKinds = Array.from(document.querySelectorAll("[data-axis-card]")).map((card) =>
      card.getAttribute("data-axis-kind"),
    );
    expect(offsetKinds).toEqual(Array.from({ length: 6 }, () => "OFFSET"));
    expect(document.body).toHaveTextContent("質問によって選んだ方向が分かれています。");
  });

  it("すべて「同程度」と答えると、どの軸も BALANCED（打ち消し合いとは言わない）", () => {
    start();
    answerAll(uniformPlan("同程度"));
    const kinds = Array.from(document.querySelectorAll("[data-axis-card]")).map((card) =>
      card.getAttribute("data-axis-kind"),
    );
    expect(kinds).toEqual(Array.from({ length: 6 }, () => "BALANCED"));
    expect(document.body).not.toHaveTextContent("質問によって選んだ方向が分かれています。");
  });

  it("すべてスキップすると、どの軸も分析できず、レーダーは点を置かない", () => {
    start();
    answerAll(uniformPlan("skip"));
    const kinds = Array.from(document.querySelectorAll("[data-axis-card]")).map((card) =>
      card.getAttribute("data-axis-kind"),
    );
    expect(kinds).toEqual(Array.from({ length: 6 }, () => "UNDETERMINED"));
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("12問中0問に回答しました（スキップ 12問）");
  });
});

describe("12問版: 振り返り、答え直し、政策比較へのリンク", () => {
  it("政策比較へのリンクは、6テーマに1つずつ、定義順に出し、スキップしたテーマにも出す", () => {
    start();
    // 地域交通の2問と、防災の2問をスキップ
    answerAll(["skip", "skip", ...MIXED_PLAN.slice(2, 8), "skip", "skip", "Aをやや重視", "Bを強く重視"]);
    const links = screen.getAllByRole("link", { name: /^この分野の政策を見る/u });
    expect(links).toHaveLength(6);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/comparison/TRANSPORT",
      "/comparison/EDUCATION_CHILDCARE",
      "/comparison/ECONOMY_EMPLOYMENT",
      "/comparison/HEALTHCARE_WELFARE",
      "/comparison/DISASTER_PREVENTION",
      "/comparison/POPULATION_REVITALIZATION",
    ]);
    const cards = themeCards();
    links.forEach((link, index) => {
      // リンクは、そのテーマのカードの中にあり、質問の行の中にはない。回答のしかたでリンクの形を変えない
      expect(link.closest("li[data-theme-id]")).toBe(cards[index]);
      expect(link.closest("[data-question-id]")).toBeNull();
      expect(within(cards[index] as HTMLElement).getAllByRole("link")).toHaveLength(1);
    });
    expect(new Set(links.map((link) => link.className)).size).toBe(1);
    // 回答、点数、順位をURLに入れない
    expect(links.every((link) => !/[?#]/u.test(link.getAttribute("href") ?? ""))).toBe(true);
    expect(document.body).not.toHaveTextContent(/一致率|マッチ|おすすめ|ランキング/u);
  });

  it("テーマカードの「この質問に答え直す」で、その質問に戻り、回答を残したまま変えて、結果画面に戻れる", () => {
    start();
    answerAll(MIXED_PLAN);
    const second = DEMO_DILEMMAS_12[6];
    if (second === undefined) {
      throw new Error("demo data is incomplete");
    }
    const row = document.querySelector<HTMLElement>(`[data-question-id='${second.questionId}']`);
    expect(row).toHaveAttribute("data-answer", "A_STRONG");
    fireEvent.click(
      within(row as HTMLElement).getByRole("button", { name: /この質問に答え直す（7問目・医療・福祉）/u }),
    );
    expect(progress()).toHaveTextContent("12問中 7問目");
    expect(screen.getByRole("radio", { name: /^Aを強く重視：/u })).toBeChecked();

    choose("Bを強く重視");
    // 残りの質問を通らずに、今の回答から計算し直した結果へ戻れる
    fireEvent.click(screen.getByRole("button", { name: "結果に戻る" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
    const after = document.querySelector<HTMLElement>(`[data-question-id='${second.questionId}']`);
    expect(after).toHaveAttribute("data-answer", "B_STRONG");
    // 変えなかった質問の回答は、そのまま残る
    const first = DEMO_DILEMMAS_12[0];
    expect(document.querySelector(`[data-question-id='${first?.questionId}']`)).toHaveAttribute(
      "data-answer",
      "A_STRONG",
    );
  });

  it("回答を変えると、レーダーと6つの考え方が、変えた後の回答で再計算される", () => {
    start();
    answerAll(uniformPlan("同程度"));
    const before = Array.from(document.querySelectorAll("[data-axis-card]")).map((card) =>
      card.getAttribute("data-axis-kind"),
    );
    expect(before).toEqual(Array.from({ length: 6 }, () => "BALANCED"));

    const target = DEMO_DILEMMAS_12[0];
    if (target === undefined) {
      throw new Error("demo data is incomplete");
    }
    const row = document.querySelector<HTMLElement>(`[data-question-id='${target.questionId}']`);
    fireEvent.click(within(row as HTMLElement).getByRole("button", { name: /この質問に答え直す/u }));
    choose("Aを強く重視");
    fireEvent.click(screen.getByRole("button", { name: "結果に戻る" }));
    const after = new Map(
      Array.from(document.querySelectorAll("[data-axis-card]")).map((card) => [
        card.getAttribute("data-axis-card"),
        card.getAttribute("data-axis-kind"),
      ]),
    );
    // 1問目は 公平性（A）と暮らしの安定（B）。「Aを強く重視」で、公平性は +50（やや）、暮らしの安定は −50
    expect(after.get(target.optionA.valueAxisId)).toBe("LEAN_THIS");
    expect(after.get(target.optionB.valueAxisId)).toBe("LEAN_OTHER");
    for (const axis of UI_VALUE_AXES) {
      if (axis.axisId !== target.optionA.valueAxisId && axis.axisId !== target.optionB.valueAxisId) {
        expect(after.get(axis.axisId), axis.axisId).toBe("BALANCED");
      }
    }
  });

  it("回答を、ブラウザの保存領域にも、通信にも出さない", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    const beaconSpy = vi.fn();
    Object.defineProperty(window.navigator, "sendBeacon", { configurable: true, value: beaconSpy });
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    start();
    answerAll(MIXED_PLAN);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(beaconSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
