// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import "../../../../../tests/harness/react-renderer.js";
import { DEMO_DILEMMAS, UI_VALUE_AXES } from "./demoDilemmas.js";
import { DEMO_QUESTION_SET } from "./questionSets.js";
import { ValuesDiagnosisV2 } from "./ValuesDiagnosisV2.js";

/*
 * 結果画面の「6つの考え方」のカード（名前、短い定義、分析結果の短い見出し、回答に基づく簡潔な説明）の表示の確認。
 * 文の組み立ては axisNarrative.test.ts。ここでは、画面での表示と、回答の変更での更新を確かめる。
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
});

function nextButton() {
  return screen.getByRole("button", { name: /次の質問へ|結果を見る/u });
}

function choose(labelStart: string) {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${labelStart}：`, "u") }));
}

function start() {
  render(<ValuesDiagnosisV2 questionSet={DEMO_QUESTION_SET} />);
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

function card(axisId: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(`[data-axis-card='${axisId}']`);
  if (element === null) {
    throw new Error(`missing card ${axisId}`);
  }
  return element;
}

const detailOf = (axisId: string) => card(axisId).querySelector(`[data-axis-detail='${axisId}']`)?.textContent;
const strongOf = (axisId: string) =>
  Array.from(card(axisId).querySelectorAll("[data-axis-detail] strong")).map((element) => element.textContent);
const MIXED = ["Aを強く重視", "skip", "同程度", "Bをやや重視", "Aをやや重視", "Bを強く重視"];

describe("結果画面の「6つの考え方」のカード", () => {
  it("各カードは、名前、短い定義、区切り線、回答に基づく分析文の順に出す（共通の見出しは置かない）", () => {
    start();
    answerAll(MIXED);
    expect(document.querySelectorAll("[data-axis-card]")).toHaveLength(6);
    const item = card("FAIRNESS");
    expect(Array.from(item.children).map((child) => child.tagName)).toEqual(["H3", "P", "DIV"]);
    expect(item.querySelector("h3")).toHaveTextContent("公平性");
    expect(item.querySelector("[data-axis-meaning]")).toHaveTextContent("誰もが公平にサービスを利用できること");
    // 区切り線の下には、分析文の段落だけを置く
    const result = item.children[2];
    expect(result?.className).toContain("border-t");
    expect(Array.from(result?.children ?? []).map((child) => child.getAttribute("data-axis-detail"))).toEqual(["FAIRNESS"]);
    expect(item.querySelector("[data-axis-headline]")).toBeNull();
    // 優先した内容は太字にする
    expect(strongOf("FAIRNESS")).toEqual(["公平な利用機会"]);
    expect(item.querySelector("[data-axis-detail] strong")?.className).toContain("font-bold");
    // カードに、内部の計算の言い回し（「この考え方の側」「もう一方」「差し引き」）と、専門的な名前を出さない
    for (const element of Array.from(document.querySelectorAll<HTMLElement>("[data-axis-card] [data-axis-detail]"))) {
      expect(element.textContent).not.toMatch(/この考え方の側|もう一方|差し引き|比べたときに|「/u);
    }
    // 計算の根拠の表現（従来の分析の文）と正式な定義は、折りたたみの「詳しい分析」に残る
    const detailed = document.querySelector("[data-detailed-analysis]");
    expect(detailed?.querySelector("[data-axis-result='FAIRNESS']")).toHaveTextContent(
      "分析：比べたときに、この考え方の側を選ぶことが多かった",
    );
    expect(detailed).toHaveTextContent("定義：住む場所や事情にかかわらず");
  });

  it("5段階の回答の例: 実際の回答に応じた、日常の言葉の文が出る", () => {
    start();
    answerAll(MIXED);
    // 強さの違う回答（強く・やや）は、同じ強さにまとめず、書き分ける
    expect(detailOf("FAIRNESS")).toBe("地域交通では、公平な利用機会を強く、医療・福祉ではやや優先しました。");
    // 暮らしの安定は、教育・子育てをスキップしたので、地域交通の1問だけが根拠（回答不足）
    expect(card("STABILITY")).toHaveAttribute("data-axis-kind", "STRONG_OTHER");
    expect(detailOf("STABILITY")).toBe(
      "地域交通では、暮らしの安定よりも公平な利用機会を強く優先しました。この結果は、地域交通の1問だけに基づくため、参考程度です。",
    );
    expect(strongOf("STABILITY")).toEqual(["公平な利用機会", "1問だけ"]);
    expect(detailOf("OPPORTUNITY")).toContain("1問だけに基づくため、参考程度です");
    expect(detailOf("INFRASTRUCTURE")).toBe(
      "今回の質問では、地域の施設や設備の充実よりも、公平な利用機会と住民や地元事業者のつながりをやや優先しました。",
    );
    // 同程度の回答と、優先した回答が混ざるときは、その両方の事実を述べる
    expect(detailOf("FUTURE")).toBe(
      "人口減少・地域活性化では、地域の将来への投資を強く優先しました。地域経済・雇用では、どちらの選択肢も同程度と回答しました。",
    );
  });

  it("全問「同程度」では、「同程度と回答」とし、中立やバランスとは書かない", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    for (const axis of UI_VALUE_AXES) {
      expect(card(axis.axisId)).toHaveAttribute("data-axis-kind", "BALANCED");
      expect(detailOf(axis.axisId)).toMatch(/では、どちらの選択肢も同程度と回答しました。$/u);
      expect(strongOf(axis.axisId)).toEqual(["同程度と回答"]);
    }
    expect(document.querySelector("[data-axis-card]")?.textContent).not.toMatch(/中立|バランス/u);
    // 打ち消し合いの説明は出ない
    expect(document.querySelector("[data-axis-offset-note]")).toBeNull();
  });

  it("全問「Aを強く重視」では、6軸とも、各テーマで優先したものを述べ、質問によって方向が分かれたと述べる", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "Aを強く重視"));
    for (const axis of UI_VALUE_AXES) {
      expect(card(axis.axisId)).toHaveAttribute("data-axis-kind", "OFFSET");
      expect(detailOf(axis.axisId)).toMatch(/では、.+を強く優先しました。一方、.+では、.+を強く優先しました。質問によって選んだ方向が分かれています。$/u);
    }
    expect(detailOf("FAIRNESS")).toBe(
      "地域交通では、公平な利用機会を強く優先しました。一方、医療・福祉では、地域の施設や設備の充実を強く優先しました。質問によって選んだ方向が分かれています。",
    );
    expect(strongOf("FAIRNESS")).toEqual(["公平な利用機会", "地域の施設や設備の充実"]);
    expect(detailOf("FAIRNESS")).not.toMatch(/同程度|中立|打ち消し/u);
    // 打ち消し合う仕組みと、テーマごとの内訳（強さ）は、折りたたみの詳しい分析に出る
    const detailed = document.querySelector("[data-detailed-analysis]");
    expect(detailed?.querySelectorAll("[data-axis-offset-note]")).toHaveLength(6);
    const breakdown = detailed?.querySelector("[data-axis-trace='FAIRNESS'] [data-axis-breakdown]");
    expect(breakdown).toHaveTextContent("地域交通：「暮らしの安定」より「公平性」を強く選んだ");
    expect(breakdown).toHaveTextContent("医療・福祉：「公平性」より「公共基盤の充実」を強く選んだ");
    expect(breakdown).toHaveTextContent("差し引くと傾きが0になりました");
  });

  it("全問スキップでは、6軸とも、スキップした質問を理由として、分析できないと述べる", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "skip"));
    for (const axis of UI_VALUE_AXES) {
      expect(card(axis.axisId)).toHaveAttribute("data-axis-kind", "UNDETERMINED");
      expect(detailOf(axis.axisId)).toMatch(/の質問をスキップしたため、分析できません。$/u);
      expect(strongOf(axis.axisId)).toEqual(["分析できません"]);
    }
    expect(detailOf("FAIRNESS")).toBe("地域交通や医療・福祉の質問をスキップしたため、分析できません。");
  });

  it("詳しい分析の、軸ごとの内訳は、テーマごとの短い行で、使わなかった質問も示す", () => {
    start();
    answerAll(MIXED);
    const rows = Array.from(
      document.querySelectorAll("[data-detailed-analysis] [data-axis-trace='STABILITY'] [data-axis-breakdown] li"),
    ).map((row) => row.textContent);
    expect(rows).toEqual([
      "地域交通：「暮らしの安定」より「公平性」を強く選んだ",
      "教育・子育て：スキップしたため、計算に入れていません",
    ]);
  });

  it("回答を変更して結果に戻ると、分析文も更新される", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    expect(detailOf("FAIRNESS")).toBe("地域交通や医療・福祉では、どちらの選択肢も同程度と回答しました。");

    const [transport] = DEMO_DILEMMAS;
    const item = document.querySelector(`[data-question-id='${transport?.questionId ?? ""}']`);
    const button = item?.querySelector("button");
    if (button === null || button === undefined) {
      throw new Error("missing the edit button");
    }
    fireEvent.click(button);
    choose("Aを強く重視");
    for (let step = 0; step < 6; step += 1) {
      fireEvent.click(nextButton());
    }
    // 地域交通を「Aを強く重視」（公平性 +2）、医療・福祉は同程度（0）
    expect(card("FAIRNESS")).toHaveAttribute("data-axis-kind", "LEAN_THIS");
    expect(detailOf("FAIRNESS")).toBe(
      "地域交通では、公平な利用機会を強く優先しました。医療・福祉では、どちらの選択肢も同程度と回答しました。",
    );
    // 暮らしの安定は、地域交通で比べた相手（公平性）を選び（−2）、教育・子育ては同程度（0）
    expect(card("STABILITY")).toHaveAttribute("data-axis-kind", "LEAN_OTHER");
    expect(detailOf("STABILITY")).toBe(
      "地域交通では、暮らしの安定よりも公平な利用機会を強く優先しました。教育・子育てでは、どちらの選択肢も同程度と回答しました。",
    );
  });

  it("同じ回答からは、同じ文を出す", () => {
    const read = () => {
      const { unmount } = render(<ValuesDiagnosisV2 questionSet={DEMO_QUESTION_SET} />);
      fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
      answerAll(MIXED);
      const text = Array.from(document.querySelectorAll("[data-axis-card]")).map((element) => element.textContent);
      unmount();
      return text;
    };
    expect(read()).toEqual(read());
  });
});