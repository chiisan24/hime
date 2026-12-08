// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../../../tests/harness/react-renderer.js";
import { REGIONAL_DRAFT_QUESTION_SET } from "../values-v2/drafts/regionalDilemmas.draft.js";
import { AxisCardsExtraRendererContext } from "../values-v2/resultSlots.js";
import type { UiPolicyLinkRenderer } from "../values-v2/uiTypes.js";
import { ValuesDiagnosisV2 } from "../values-v2/ValuesDiagnosisV2.js";
import { SURVEY_RECORD_KEYS, SURVEY_COLLECTION_APPROVED } from "./surveyContract.js";
import { SurveyPanel } from "./SurveyPanel.js";

/*
 * 【試作】地域の未来を考えるアンケート（任意・匿名）の、結果画面での配置と表示の確認。
 * - 診断の結果画面の「6つの考え方」のカードのすぐ後ろ（詳しい分析の前）に出る。差し込み口は values-v2/resultSlots.ts。
 *   公開の画面は何も提供しないので、出ない。
 * - 協力する／しない を選べる。年代・性別の欄は、「協力する」を選んだときだけ出る。
 * - 結果の閲覧を妨げない（ポップアップを使わない）。通信も、ブラウザーへの保存もしない。
 */

const SET = REGIONAL_DRAFT_QUESTION_SET;

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const fetchSpy = vi.fn();
const beaconSpy = vi.fn();
const xhrSpy = vi.fn();

class RecordingXhr {
  constructor() {
    xhrSpy();
  }
}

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

beforeEach(() => {
  fetchSpy.mockReset();
  beaconSpy.mockReset();
  xhrSpy.mockReset();
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
  globalThis.XMLHttpRequest = RecordingXhr as unknown as typeof XMLHttpRequest;
  Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: beaconSpy });
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  globalThis.XMLHttpRequest = originalXhr;
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function expectNothingSentOrStored() {
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(beaconSpy).not.toHaveBeenCalled();
  expect(xhrSpy).not.toHaveBeenCalled();
  expect(window.localStorage.length).toBe(0);
  expect(window.sessionStorage.length).toBe(0);
}

const renderPolicyLink: UiPolicyLinkRenderer = ({ themeId, className, children }) => (
  <a className={className} data-policy-link={themeId} href={`/comparison/${themeId}`}>
    {children}
  </a>
);

/** 診断を12問すべて答えて、結果画面にする。withSurvey が true のときだけ、差し込み口にアンケートを提供する */
function reachResult(withSurvey: boolean) {
  const diagnosis = <ValuesDiagnosisV2 questionSet={SET} renderPolicyLink={renderPolicyLink} />;
  render(
    withSurvey ? (
      <AxisCardsExtraRendererContext.Provider value={({ answers }) => <SurveyPanel answers={answers} questionSet={SET} />}>
        {diagnosis}
      </AxisCardsExtraRendererContext.Provider>
    ) : (
      diagnosis
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
  for (let index = 0; index < SET.questions.length; index += 1) {
    fireEvent.click(screen.getByRole("radio", { name: /^Aをやや重視：/u }));
    fireEvent.click(screen.getByRole("button", { name: /次の質問へ|結果を見る/u }));
  }
  expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
}

function panel(): HTMLElement {
  const element = document.querySelector<HTMLElement>("[data-survey-panel]");
  if (element === null) {
    throw new Error("the survey panel is missing");
  }
  return element;
}

const follows = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("アンケートの配置（結果画面）", () => {
  it("6つの考え方のカードの直後、詳しい分析・回答の振り返り・政策比較リンクの前に出る", () => {
    reachResult(true);
    const radar = document.querySelector("figure[data-radar-mode]");
    const cards = Array.from(document.querySelectorAll("[data-axis-card]"));
    const lastCard = cards[cards.length - 1];
    const survey = panel();
    const detailed = document.querySelector("[data-detailed-analysis]");
    const review = screen.getByRole("heading", { level: 2, name: "地域課題ごとの回答の振り返り" });
    const policyLink = screen.getAllByRole("link", { name: /^この分野の政策を見る/u })[0];
    if (radar === null || lastCard === undefined || detailed === null || policyLink === undefined) {
      throw new Error("the result page is incomplete");
    }
    expect(cards).toHaveLength(6);
    // 順番: 結果の見出し → レーダー → 6軸のカード → アンケート → 詳しい分析 → 回答の振り返り → 政策比較リンク
    expect(follows(screen.getByRole("heading", { level: 1 }), radar)).toBe(true);
    expect(follows(radar, cards[0] as Element)).toBe(true);
    expect(follows(lastCard, survey)).toBe(true);
    expect(follows(survey, detailed)).toBe(true);
    expect(follows(detailed, review)).toBe(true);
    expect(follows(review, policyLink)).toBe(true);
    // 6軸のカードの区画の外に、独立した枠として出る（カードの中に入り込まない）
    expect(survey.closest("[data-axis-card]")).toBeNull();
    // 政策比較リンクは、テーマごとのカードの中（1テーマ1つ）に残る
    const links = screen.getAllByRole("link", { name: /^この分野の政策を見る/u });
    expect(links).toHaveLength(6);
    for (const link of links) {
      expect(link.closest("li[data-theme-id]")).not.toBeNull();
    }
  });

  it("差し込み口に何も提供しないとき（公開の画面）は、アンケートは出ず、詳しい分析は6つの考え方の区画に残る", () => {
    reachResult(false);
    expect(document.querySelector("[data-survey-panel]")).toBeNull();
    const detailed = document.querySelector("[data-detailed-analysis]");
    const firstCard = document.querySelector("[data-axis-card]");
    expect(detailed).not.toBeNull();
    // 詳しい分析は、6つの考え方のカードと同じ区画（section）の中にある（これまでと同じ構造）
    expect(firstCard?.closest("section")?.contains(detailed)).toBe(true);
    expect(screen.queryByText("地域の未来を考えるアンケート")).not.toBeInTheDocument();
  });

  it("アンケートを出すときも、6つの考え方のカードと詳しい分析の内容は同じ（アンケートの有無で結果が変わらない）", () => {
    reachResult(true);
    const withSurvey = Array.from(document.querySelectorAll("[data-axis-card]")).map((card) => card.textContent);
    document.body.innerHTML = "";
    reachResult(false);
    const without = Array.from(document.querySelectorAll("[data-axis-card]")).map((card) => card.textContent);
    expect(withSurvey).toEqual(without);
  });
});

describe("アンケートの表示（最初の状態）", () => {
  it("見出し、説明、任意・試作版、4つのお知らせ、2つの選択肢を出し、年代・性別の欄は出さない", () => {
    reachResult(true);
    const survey = within(panel());
    expect(survey.getByRole("heading", { level: 2, name: "地域の未来を考えるアンケート" })).toBeInTheDocument();
    expect(survey.getByText("任意")).toBeInTheDocument();
    expect(survey.getByText("試作版")).toBeInTheDocument();
    expect(survey.getByText("あなたの回答を、地域の課題や住民の考え方を知るための参考にする仕組みを検討しています。")).toBeInTheDocument();
    const points = Array.from(panel().querySelectorAll("[data-survey-points] li")).map((item) => item.textContent);
    expect(points).toEqual([
      "任意です。協力しなくても、診断の結果はそのまま見られます。",
      "使いみち。地域の課題や、住民の考え方を知るための参考です。",
      "試作版です。いまは、画面を確かめるための試作です。",
      "送信・保存なし。回答は、送信も保存もしません。",
    ]);
    expect(survey.getByRole("button", { name: "アンケートに協力する" })).toBeInTheDocument();
    expect(survey.getByRole("button", { name: "今回は協力しない" })).toBeInTheDocument();
    // 協力する場合だけ、年代・性別の欄を出す
    expect(survey.queryByRole("radio")).not.toBeInTheDocument();
    expect(survey.queryByText("年代")).not.toBeInTheDocument();
    expect(survey.queryByText("性別")).not.toBeInTheDocument();
    // 詳しい説明は、折りたたみに入っていて、同意の説明の下書き（既存の説明の文）を使う
    expect(panel().querySelector("[data-survey-consent]")).toHaveTextContent("目的");
    expect(panel().querySelector("[data-survey-consent]")).toHaveTextContent("対象と任意であること");
    expectNothingSentOrStored();
  });
});

describe("アンケートの操作", () => {
  it("「アンケートに協力する」で、年代・性別の欄が出る。選択肢は既存の試作のまま（どちらも「回答しない」がある）", () => {
    reachResult(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "アンケートに協力する" }));
    const age = within(panel()).getByRole("group", { name: "年代" });
    const gender = within(panel()).getByRole("group", { name: "性別" });
    expect(within(age).getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual([
      "18〜29歳",
      "30代",
      "40代",
      "50代",
      "60代",
      "70歳以上",
      "回答しない",
    ]);
    expect(within(gender).getAllByRole("radio").map((radio) => radio.closest("label")?.textContent)).toEqual([
      "男性",
      "女性",
      "その他",
      "回答しない",
    ]);
    // 初期状態は、どれも選ばれていない
    expect(within(panel()).getAllByRole("radio").every((radio) => !(radio as HTMLInputElement).checked)).toBe(true);
    // 協力しない選択肢は、この段階でも選べる
    expect(within(panel()).getByRole("button", { name: "協力をやめる" })).toBeInTheDocument();
    expectNothingSentOrStored();
  });

  it("年代・性別が未選択のまま「回答する」を押すと、選ぶよう案内する（「回答しない」も選べる）", () => {
    reachResult(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "アンケートに協力する" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "回答する" }));
    expect(within(panel()).getByRole("alert")).toHaveTextContent("年代と性別を、それぞれ1つ選んでください（「回答しない」も選べます）。");
    expect(panel()).toHaveAttribute("data-survey-step", "answer");
  });

  it("年代・性別の両方で「回答しない」を選んで回答でき、記録は決まった項目だけで、どこにも送らない", () => {
    reachResult(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "アンケートに協力する" }));
    fireEvent.click(within(within(panel()).getByRole("group", { name: "年代" })).getByRole("radio", { name: "回答しない" }));
    fireEvent.click(within(within(panel()).getByRole("group", { name: "性別" })).getByRole("radio", { name: "回答しない" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "回答する" }));
    expect(panel()).toHaveAttribute("data-survey-step", "done");
    expect(within(panel()).getByRole("status")).toHaveTextContent("回答はどこにも送っていません（保存もしていません）");
    const record = JSON.parse(panel().querySelector("[data-survey-record]")?.textContent ?? "{}") as Record<string, unknown>;
    expect(Object.keys(record).sort()).toEqual([...SURVEY_RECORD_KEYS].sort());
    expect(record["ageBand"]).toBe("NO_ANSWER");
    expect(record["gender"]).toBe("NO_ANSWER");
    expect(record["questionSetId"]).toBe(SET.setId);
    expect(Object.keys(record["answers"] as object)).toHaveLength(12);
    expectNothingSentOrStored();
  });

  it("年代と性別を選んで回答でき、選び直せる", () => {
    reachResult(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "アンケートに協力する" }));
    fireEvent.click(within(within(panel()).getByRole("group", { name: "年代" })).getByRole("radio", { name: "30代" }));
    fireEvent.click(within(within(panel()).getByRole("group", { name: "性別" })).getByRole("radio", { name: "女性" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "回答する" }));
    expect(panel().querySelector("[data-survey-confirm]")).toHaveTextContent("30代");
    expect(panel().querySelector("[data-survey-confirm]")).toHaveTextContent("女性");
    fireEvent.click(within(panel()).getByRole("button", { name: "選び直す" }));
    expect(panel()).toHaveAttribute("data-survey-step", "answer");
    expect(within(within(panel()).getByRole("group", { name: "年代" })).getByRole("radio", { name: "30代" })).toBeChecked();
    expectNothingSentOrStored();
  });

  it("「今回は協力しない」で、何も尋ねずに閉じ、選び直せる。診断の結果はそのまま見られる", () => {
    reachResult(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "今回は協力しない" }));
    expect(panel()).toHaveAttribute("data-survey-step", "declined");
    expect(within(panel()).getByRole("status")).toHaveTextContent("今回は協力しないことにしました。何も送っていません。");
    expect(within(panel()).queryByRole("radio")).not.toBeInTheDocument();
    // 診断の結果は、変わらず見られる
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
    expect(document.querySelectorAll("[data-axis-card]")).toHaveLength(6);
    fireEvent.click(within(panel()).getByRole("button", { name: "やっぱり選び直す" }));
    expect(panel()).toHaveAttribute("data-survey-step", "choose");
    expectNothingSentOrStored();
  });

  it("途中で「協力をやめる」を選ぶと、協力しないことになり、選んだ内容は送られない", () => {
    reachResult(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "アンケートに協力する" }));
    fireEvent.click(within(within(panel()).getByRole("group", { name: "年代" })).getByRole("radio", { name: "40代" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "協力をやめる" }));
    expect(panel()).toHaveAttribute("data-survey-step", "declined");
    expectNothingSentOrStored();
  });
});

describe("診断結果の閲覧を妨げない", () => {
  it("どの段階でも、ポップアップ（ダイアログ）を出さず、診断の結果（レーダー、6軸、振り返り、政策比較リンク）が残る", () => {
    reachResult(true);
    const assertResultStillThere = () => {
      expect(document.querySelector("dialog[open], [role='dialog'], [aria-modal='true']")).toBeNull();
      expect(document.querySelector("figure[data-radar-mode]")).not.toBeNull();
      expect(document.querySelectorAll("[data-axis-card]")).toHaveLength(6);
      expect(document.querySelectorAll("li[data-theme-id]")).toHaveLength(6);
      expect(screen.getAllByRole("link", { name: /^この分野の政策を見る/u })).toHaveLength(6);
    };
    assertResultStillThere();
    fireEvent.click(within(panel()).getByRole("button", { name: "アンケートに協力する" }));
    assertResultStillThere();
    fireEvent.click(within(within(panel()).getByRole("group", { name: "年代" })).getByRole("radio", { name: "回答しない" }));
    fireEvent.click(within(within(panel()).getByRole("group", { name: "性別" })).getByRole("radio", { name: "回答しない" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "回答する" }));
    assertResultStillThere();
    fireEvent.click(within(panel()).getByRole("button", { name: "選び直す" }));
    fireEvent.click(within(panel()).getByRole("button", { name: "協力をやめる" }));
    assertResultStillThere();
  });

  it("結果画面から答え直して結果に戻っても、アンケートは配置を保ち、診断の回答は変わらない", () => {
    reachResult(true);
    fireEvent.click(within(panel()).getByRole("button", { name: "今回は協力しない" }));
    const firstEdit = screen.getAllByRole("button", { name: /この質問に答え直す/u })[0];
    if (firstEdit === undefined) {
      throw new Error("missing the edit button");
    }
    fireEvent.click(firstEdit);
    fireEvent.click(screen.getByRole("radio", { name: /^Bを強く重視：/u }));
    fireEvent.click(screen.getByRole("button", { name: "結果に戻る" }));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
    const cards = Array.from(document.querySelectorAll("[data-axis-card]"));
    const lastCard = cards[cards.length - 1];
    expect(lastCard && follows(lastCard, panel())).toBe(true);
    expect(follows(panel(), document.querySelector("[data-detailed-analysis]") as Element)).toBe(true);
  });
});

describe("公開版への接続", () => {
  it("受付は承認されておらず、このアンケートは差し込み口を提供したときだけ出る（公開の画面は提供しない）", () => {
    expect(SURVEY_COLLECTION_APPROVED).toBe(false);
    reachResult(false);
    expect(document.querySelector("[data-survey-panel]")).toBeNull();
    expectNothingSentOrStored();
  });
});
