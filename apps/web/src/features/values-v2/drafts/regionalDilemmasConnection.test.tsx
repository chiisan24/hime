// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import "../../../../../../tests/harness/react-renderer.js";
import { UI_VALUE_AXES } from "../demoDilemmas.js";
import type { UiDilemmaQuestion } from "../uiTypes.js";
import { ValuesDiagnosisV2 } from "../ValuesDiagnosisV2.js";
import { DRAFT_REGIONAL_DILEMMAS } from "./regionalDilemmas.draft.js";

/*
 * 地域課題に基づく v2 の質問の下書き（未承認）を、今の v2 の画面に、質問を差し替える引数（questions）で渡したときの接続の確認。
 * v2 の画面、計算、デモの質問は変えていない。下書きを正式に反映するかは、承認（A5、A6）の後に決める。
 * 最後の describe は、正式に反映する前に決めることの「現状の記録」で、望ましい振る舞いとして固定するものではない。
 */

const DRAFT = DRAFT_REGIONAL_DILEMMAS;
const AXIS_LABEL_PATTERN = new RegExp(UI_VALUE_AXES.map((axis) => axis.label).join("|"), "u");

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

function start(questions: readonly UiDilemmaQuestion[] = DRAFT) {
  const view = render(<ValuesDiagnosisV2 questions={questions} />);
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
  return view;
}

/** 6問に順に答える。"skip" はスキップ、それ以外は5段階の表示名 */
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

function mapItem(questionId: string): HTMLElement {
  const item = document.querySelector<HTMLElement>(`[data-question-id='${questionId}']`);
  if (item === null) {
    throw new Error(`missing map item ${questionId}`);
  }
  return item;
}

/** 「6つの考え方」の各軸の分析の文 */
function axisTexts(): Record<string, string> {
  return Object.fromEntries(
    UI_VALUE_AXES.map((axis) => [axis.axisId, document.querySelector(`[data-axis-result='${axis.axisId}']`)?.textContent ?? ""]),
  );
}

function radarDots(): Element[] {
  return Array.from(document.querySelectorAll("figure[data-radar-mode='analysis'] svg circle[data-axis]"));
}

describe("下書きの質問を今の v2 の画面に渡したときの接続（v2 は変えていない）", () => {
  it("6問を渡した順に1問ずつ出し、状況文と考え方A・Bを表示する。質問の画面には軸の名前を出さない", () => {
    start();
    DRAFT.forEach((question, index) => {
      expect(screen.getByText(/6問中/u)).toHaveTextContent(`6問中 ${index + 1}問目`);
      expect(screen.getByText(question.situation)).toBeInTheDocument();
      expect(screen.getByText(question.optionA.text)).toBeInTheDocument();
      expect(screen.getByText(question.optionB.text)).toBeInTheDocument();
      const section = screen.getByRole("region", { name: `質問 6問中${index + 1}問目` });
      expect(section.textContent ?? "").not.toMatch(AXIS_LABEL_PATTERN);
      choose("同程度");
      fireEvent.click(nextButton());
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの地域課題マップ");
  });

  it("全問「Aを強く重視」では、6軸とも2問から傾き0になり、傾き0の注記が出る。各軸に、A側とB側の質問が1問ずつ対応する", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "Aを強く重視"));

    expect(document.querySelector("figure")).toHaveAttribute("data-radar-mode", "analysis");
    expect(radarDots()).toHaveLength(6);
    expect(document.querySelector("[data-radar-all-zero='true']")).not.toBeNull();
    const trace = screen.getByRole("region", { name: "6つの考え方（価値観の軸）" });
    for (const axis of UI_VALUE_AXES) {
      expect(axisTexts()[axis.axisId], axis.axisId).toContain("差し引きで0になった");
      const links = Array.from(trace.querySelectorAll<HTMLElement>(`[data-axis-trace='${axis.axisId}'] [data-trace-question]`));
      // 結果画面の説明「どの軸も2つの質問に、1回は考え方A、1回は考え方Bとして出てきます」が、下書きでも成り立つ
      expect(links.map((link) => link.dataset.traceSide).sort(), axis.axisId).toEqual(["A", "B"]);
      const expected = DRAFT.filter(
        (question) => question.optionA.valueAxisId === axis.axisId || question.optionB.valueAxisId === axis.axisId,
      ).map((question) => question.questionId);
      expect(links.map((link) => link.dataset.traceQuestion), axis.axisId).toEqual(expected);
    }
  });

  it("結果から1問を答え直すと、計算し直した結果に戻り、その質問の2つの軸だけが変わる", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "Aを強く重視"));
    const before = axisTexts();
    const [services] = DRAFT;
    if (services === undefined) {
      throw new Error("the draft is empty");
    }

    // 人口（サービスの置き方。A: 公共基盤の充実、B: 公平性）を「Bを強く重視」に答え直す
    fireEvent.click(within(mapItem(services.questionId)).getByRole("button", { name: /この質問に答え直す/u }));
    choose("Bを強く重視");
    fireEvent.click(screen.getByRole("button", { name: "結果に戻る" }));

    expect(mapItem(services.questionId)).toHaveAttribute("data-answer", "B_STRONG");
    const after = axisTexts();
    // 公共基盤の充実は −2 + (−2) = −4 → −2、公平性は +2 + (+2) = +4 → +2。ほかの4軸は変わらない
    expect(after.INFRASTRUCTURE).toContain("もう一方の考え方を選ぶことが多かった");
    expect(after.FAIRNESS).toContain("この考え方の側を選ぶことが多かった");
    for (const axisId of ["FUTURE", "STABILITY", "OPPORTUNITY", "COMMUNITY"]) {
      expect(after[axisId], axisId).toBe(before[axisId]);
    }
    expect(document.querySelector("[data-radar-all-zero]")).toBeNull();
  });

  it("全問「同程度」では6軸とも傾き0、全問スキップでは6軸とも分析できない（0として描かない）", () => {
    const first = start();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    expect(radarDots()).toHaveLength(6);
    expect(document.querySelector("[data-radar-all-zero='true']")).toHaveTextContent("「同程度」を選んだ場合も同じ0になる");
    first.unmount();

    start();
    answerAll(Array.from({ length: 6 }, () => "skip"));
    expect(radarDots()).toHaveLength(0);
    expect(document.querySelectorAll("figure svg line[data-undetermined='true']")).toHaveLength(6);
    for (const axis of UI_VALUE_AXES) {
      expect(axisTexts()[axis.axisId], axis.axisId).toContain("分析できません（この考え方が出てくる質問をスキップしました）");
    }
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("6問中0問に回答しました");
  });

  it("下書きは isDemo のままなので「デモ用の架空データです」と「デモ版」が出る。isDemo を外した写しでは、どちらも出ない", () => {
    const demo = start();
    expect(screen.getByText("デモ用の架空データです")).toBeInTheDocument();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    expect(screen.getByText("デモ版")).toBeInTheDocument();
    demo.unmount();

    start(DRAFT.map((question) => ({ ...question, isDemo: false })));
    expect(screen.queryByText("デモ用の架空データです")).not.toBeInTheDocument();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    expect(screen.queryByText("デモ版")).not.toBeInTheDocument();
  });
});

describe("（現状の記録）同じテーマの質問が2問あるときの表示。正式に反映する前に、表示の方法を決める", () => {
  it("開始画面の「扱うテーマ」には、質問ごとにテーマ名を出すため、同じテーマ名が2回ずつ並ぶ", () => {
    render(<ValuesDiagnosisV2 questions={DRAFT} />);
    for (const label of ["人口減少・地域活性化", "防災", "教育・子育て"]) {
      expect(screen.getAllByText(label), label).toHaveLength(2);
    }
  });

  it("結果画面の「この質問に答え直す」は、読み上げ名がテーマ名で区別されるため、同じテーマの2問で同じ名前になる", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    for (const label of ["人口減少・地域活性化", "防災", "教育・子育て"]) {
      expect(screen.getAllByRole("button", { name: `この質問に答え直す（${label}）` }), label).toHaveLength(2);
    }
  });
});
