// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import "../../../../../../tests/harness/react-renderer.js";
import { UI_VALUE_AXES } from "../demoDilemmas.js";
import type { UiQuestionSet } from "../questionSets.js";
import type { UiPolicyLinkRenderer } from "../uiTypes.js";
import { ValuesDiagnosisV2 } from "../ValuesDiagnosisV2.js";
import { DRAFT_REGIONAL_DILEMMAS, REGIONAL_DRAFT_QUESTION_SET } from "./regionalDilemmas.draft.js";

/*
 * 地域課題に基づく v2 の質問の下書き（未承認。質問セットの状態は DRAFT）を、地域価値観診断の画面に、質問セットの引数
 * （questionSet）で渡したときの接続の確認。計算と公開の画面の質問（DEMO）は変えていない。
 * 公開の画面への反映は、承認（A5〜A7）の記録をつけた APPROVED のセットにしてから行う。
 */

const DRAFT = DRAFT_REGIONAL_DILEMMAS;
const DRAFT_SET = REGIONAL_DRAFT_QUESTION_SET;
const DRAFT_THEME_LABELS = ["人口減少・地域活性化", "防災", "教育・子育て"] as const;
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

/** テスト用の「この分野の政策を見る」リンク（ルーターを使わない。行き先の形は PR #22 と同じ） */
const renderPolicyLink: UiPolicyLinkRenderer = ({ themeId, className, children }) => (
  <a className={className} data-policy-link={themeId} href={`/comparison?theme=${themeId}`}>
    {children}
  </a>
);

function start(
  set: UiQuestionSet = DRAFT_SET,
  options: Readonly<{ policyLinks?: boolean }> = {},
) {
  const view = render(
    <ValuesDiagnosisV2 questionSet={set} renderPolicyLink={options.policyLinks === true ? renderPolicyLink : undefined} />,
  );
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

describe("下書きの質問セット（DRAFT）を地域価値観診断の画面に渡したときの接続（計算は変えていない）", () => {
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
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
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

  it("下書き（DRAFT）では、下書きであることを出し、架空のデモの表示は出さない。APPROVED の状態の写しでは、どちらも出ない", () => {
    const draft = start();
    expect(screen.getByRole("note")).toHaveTextContent("未承認の下書きの質問です（ローカルでの確認専用）");
    expect(screen.queryByText("デモ用の架空データです")).not.toBeInTheDocument();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    expect(screen.getByText("未承認の下書き")).toBeInTheDocument();
    expect(screen.queryByText("デモ版")).not.toBeInTheDocument();
    draft.unmount();

    // 表示の確かめだけのための写し（承認の記録はないので、公開の画面には使えない。questionSets.test.ts を参照）
    start({ ...DRAFT_SET, status: "APPROVED", questions: DRAFT.map((question) => ({ ...question, isDemo: false })) });
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    expect(screen.queryByText("デモ版")).not.toBeInTheDocument();
    expect(screen.queryByText("未承認の下書き")).not.toBeInTheDocument();
  });
});

describe("同じテーマの質問が2問あるとき（クイック版の3テーマ×2問）の表示", () => {
  it("開始画面は、テーマ名を1回ずつ、質問の数とともに出し、説明の文は質問セットのテーマだけを挙げる（地域交通などを出さない）", () => {
    render(<ValuesDiagnosisV2 questionSet={DRAFT_SET} />);
    const chips = Array.from(document.querySelectorAll<HTMLElement>("[data-start-theme]"));
    expect(chips.map((chip) => chip.dataset.startTheme)).toEqual([
      "POPULATION_REVITALIZATION",
      "DISASTER_PREVENTION",
      "EDUCATION_CHILDCARE",
    ]);
    expect(chips.map((chip) => chip.textContent)).toEqual(DRAFT_THEME_LABELS.map((label) => `${label}（2問）`));
    const lead = document.querySelector("[data-start-lead='true']");
    expect(lead).toHaveTextContent("3つの地域課題（人口減少・地域活性化、防災、教育・子育て）について");
    expect(lead?.textContent ?? "").not.toMatch(/交通|医療|経済/u);
    expect(screen.getByText("6問・約2分")).toBeInTheDocument();
  });

  it("結果画面の「この質問に答え直す」は、読み上げ名に問番号を含み、6問とも別の名前になる", () => {
    start();
    answerAll(Array.from({ length: 6 }, () => "同程度"));
    const names = DRAFT.map((question, index) => `この質問に答え直す（${index + 1}問目・${question.themeLabel}）`);
    for (const [index, name] of names.entries()) {
      const question = DRAFT[index];
      if (question === undefined) {
        throw new Error("the draft is incomplete");
      }
      expect(within(mapItem(question.questionId)).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(new Set(names).size).toBe(6);

    // 名前で選んだ2問目（同じテーマの2問目）から答え直すと、2問目に戻る
    fireEvent.click(screen.getByRole("button", { name: "この質問に答え直す（2問目・人口減少・地域活性化）" }));
    expect(screen.getByText(/6問中/u)).toHaveTextContent("6問中 2問目");
    expect(screen.getByText(DRAFT[1]?.situation ?? "")).toBeInTheDocument();
  });

  it("政策比較へのリンクは分野ごとに1つで、そのテーマのカードに出し、説明の文は実際の分野の数を書く", () => {
    start(DRAFT_SET, { policyLinks: true });
    answerAll(["Aを強く重視", "skip", "同程度", "Bをやや重視", "skip", "Aをやや重視"]);

    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[data-policy-link]"));
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/comparison?theme=POPULATION_REVITALIZATION",
      "/comparison?theme=DISASTER_PREVENTION",
      "/comparison?theme=EDUCATION_CHILDCARE",
    ]);
    expect(screen.getAllByRole("link", { name: /^この分野の政策を見る/u }).map((link) => link.textContent)).toEqual(
      DRAFT_THEME_LABELS.map((label) => `この分野の政策を見る（${label}）`),
    );
    // 質問ごとの欄には、リンクを出さない。テーマごとのカード（3枚）に、リンクが1つずつあり、そのテーマの2問がある。
    // スキップした質問でも、回答によらず同じ
    for (const question of DRAFT) {
      expect(within(mapItem(question.questionId)).queryAllByRole("link", { name: /^この分野の政策を見る/u }), question.questionId).toHaveLength(0);
    }
    const cards = Array.from(document.querySelectorAll<HTMLElement>("[data-theme-id]"));
    expect(cards.map((card) => card.dataset.themeId)).toEqual(["POPULATION_REVITALIZATION", "DISASTER_PREVENTION", "EDUCATION_CHILDCARE"]);
    for (const card of cards) {
      expect(within(card).getAllByRole("link", { name: /^この分野の政策を見る/u })).toHaveLength(1);
      expect(card.querySelectorAll("[data-question-id]")).toHaveLength(2);
    }
    const note = document.querySelector("[data-policy-links-note='true']");
    expect(note).toHaveTextContent("3つの分野を、回答に関係なく同じ順番・同じ形で並べています。");
    expect(note).toHaveTextContent("政策比較のデータは架空です。");
    expect(note?.textContent ?? "").not.toContain("6つの分野");
  });
});
