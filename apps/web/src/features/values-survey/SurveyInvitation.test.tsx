// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import "../../../../../tests/harness/react-renderer.js";
import { REGIONAL_DRAFT_QUESTION_SET } from "../values-v2/drafts/regionalDilemmas.draft.js";
import { ValuesDiagnosisV2 } from "../values-v2/ValuesDiagnosisV2.js";
import { SURVEY_RECORD_KEYS } from "./surveyContract.js";
import { SurveyInvitation } from "./SurveyInvitation.js";

/*
 * 【試作】地域の傾向調査（任意・匿名）の協力のお願いの流れの確認。
 * - 診断の結果画面の下にだけ出す（公開の画面は出さない。渡さないと出ない）。
 * - 説明を読んで同意した人だけが、年代と性別を選び、送る内容を確かめる。どこでやめても何も送らない。
 * - 試作では、最後まで進んでも、通信もブラウザーへの保存もしない。
 */

const SET = REGIONAL_DRAFT_QUESTION_SET;
const TITLE = "地域の傾向調査への協力のお願い（任意）";

const originalFetch = globalThis.fetch;
const originalXhr = globalThis.XMLHttpRequest;
const fetchSpy = vi.fn();
const beaconSpy = vi.fn();
const xhrSpy = vi.fn();

/** 作られたら記録するだけの XMLHttpRequest の代わり（通信はしない） */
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
  expect(document.cookie).toBe("");
}

function choose(labelStart: string) {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${labelStart}：`, "u") }));
}

/** 下書きの12問に答える（スキップを3問含む）。onEachQuestion は、質問の画面ごとに呼ぶ */
function answerDiagnosis(onEachQuestion: () => void = () => undefined) {
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
  SET.questions.forEach((_, index) => {
    onEachQuestion();
    if (index % 4 === 3) {
      fireEvent.click(screen.getByRole("button", { name: "スキップ" }));
      return;
    }
    choose(index % 2 === 0 ? "Aをやや重視" : "Bを強く重視");
    fireEvent.click(screen.getByRole("button", { name: /次の質問へ|結果を見る/u }));
  });
}

function surveySection(): HTMLElement {
  return screen.getByRole("region", { name: /地域の傾向調査|調査の説明と同意|年代と性別|送る内容の確認|ご協力ありがとうございました/u });
}

function renderWithSurvey() {
  return render(
    <ValuesDiagnosisV2
      questionSet={SET}
      renderResultExtra={({ questionSet, answers }) => <SurveyInvitation answers={answers} questionSet={questionSet} />}
    />,
  );
}

describe("地域の傾向調査の協力のお願い（試作）", () => {
  it("診断の開始画面と質問の画面には出さず、結果画面の下にだけ、診断とは別のカードとして出す", () => {
    renderWithSurvey();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    let questionScreens = 0;
    answerDiagnosis(() => {
      questionScreens += 1;
      expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    });
    expect(questionScreens).toBe(12);
    const section = surveySection();
    expect(section).toHaveTextContent(TITLE);
    expect(section).toHaveTextContent("試作（送信しません）");
    expect(section).toHaveTextContent("協力しなくても、診断の結果はそのまま見られます。");
    // 結果画面（見出しは PR #25 で「あなたの価値観マップ」になった）のあとに出る
    const heading = screen.getByRole("heading", { level: 1, name: "あなたの価値観マップ" });
    expect(heading.compareDocumentPosition(section) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expectNothingSentOrStored();
  });

  it("公開の画面と同じく、渡さないときは結果画面に何も足さない", () => {
    render(<ValuesDiagnosisV2 questionSet={SET} />);
    answerDiagnosis();
    expect(screen.getByRole("heading", { level: 1, name: "あなたの価値観マップ" })).toBeInTheDocument();
    expect(screen.queryByText(TITLE)).not.toBeInTheDocument();
    expect(document.querySelector("[data-result-extra]")).toBeNull();
  });

  it("説明には、目的、送るものと送らないもの、集計の使い方、取り消せないこと、対象と任意であることを出す。協力しないを選べる", () => {
    renderWithSurvey();
    answerDiagnosis();
    fireEvent.click(screen.getByRole("button", { name: "説明を読む" }));
    const consent = document.querySelector("[data-survey-consent='true']");
    expect(consent).toHaveTextContent("目的");
    expect(consent).toHaveTextContent("年代別・性別に参考として知るために使います");
    expect(consent).toHaveTextContent("この診断の12問の回答（スキップを含みます）");
    expect(consent).toHaveTextContent("氏名、連絡先、住所や住んでいる市町、自由に書いた文、6つの考え方の結果は送りません");
    expect(consent).toHaveTextContent("1件ずつの回答は渡しません。10人に満たない区分の数は出しません。");
    expect(consent).toHaveTextContent("候補者や政党の支持はたずねず");
    expect(consent).toHaveTextContent("送った後で、自分の回答だけを取り消したり消したりすることはできません");
    expect(consent).toHaveTextContent("18歳以上の方が対象です");
    expect(consent).toHaveTextContent("決まっていません（試作）");

    fireEvent.click(screen.getByRole("button", { name: "協力しない" }));
    expect(surveySection()).toHaveTextContent("協力しないことにしました。何も送っていません。");
    // やめても、診断の結果はそのまま
    expect(screen.getByRole("heading", { level: 1, name: "あなたの価値観マップ" })).toBeInTheDocument();
    expectNothingSentOrStored();
  });

  it("同意したあと、年代と性別をそれぞれ選ぶまで先へ進まない（「回答しない」も選べる）。確認の画面に送る内容をすべて出す", () => {
    renderWithSurvey();
    answerDiagnosis();
    fireEvent.click(screen.getByRole("button", { name: "説明を読む" }));
    fireEvent.click(screen.getByRole("button", { name: "同意して回答する" }));

    const age = screen.getByRole("group", { name: "年代" });
    const gender = screen.getByRole("group", { name: "性別" });
    expect(within(age).getAllByRole("radio").map((radio) => (radio as HTMLInputElement).checked)).not.toContain(true);
    expect(within(gender).getByRole("radio", { name: "回答しない" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "送る内容を確かめる" }));
    expect(screen.getByRole("alert")).toHaveTextContent("年代と性別を、それぞれ1つ選んでください");

    fireEvent.click(within(age).getByRole("radio", { name: "30代" }));
    fireEvent.click(within(gender).getByRole("radio", { name: "回答しない" }));
    fireEvent.click(screen.getByRole("button", { name: "送る内容を確かめる" }));

    const confirm = document.querySelector("[data-survey-confirm='true']");
    expect(confirm).toHaveTextContent("年代30代");
    expect(confirm).toHaveTextContent("性別回答しない");
    expect(confirm).toHaveTextContent("12問（回答9問、スキップ3問）");
    expect(confirm).toHaveTextContent(SET.setId);
    expect(surveySection()).toHaveTextContent(
      "試作のため、送信しません（質問がまだ承認されていません。回答を受け付ける仕組みと、その承認がまだありません）。",
    );

    // 戻って直すと、選んだ内容は残る
    fireEvent.click(screen.getByRole("button", { name: "戻って直す" }));
    expect((within(screen.getByRole("group", { name: "年代" })).getByRole("radio", { name: "30代" }) as HTMLInputElement).checked).toBe(true);
    expectNothingSentOrStored();
  });

  it("「この内容で送る」を押しても、試作では通信も保存もしない。送る予定だった記録は、決めた6項目だけ", () => {
    renderWithSurvey();
    answerDiagnosis();
    fireEvent.click(screen.getByRole("button", { name: "説明を読む" }));
    fireEvent.click(screen.getByRole("button", { name: "同意して回答する" }));
    fireEvent.click(within(screen.getByRole("group", { name: "年代" })).getByRole("radio", { name: "70歳以上" }));
    fireEvent.click(within(screen.getByRole("group", { name: "性別" })).getByRole("radio", { name: "女性" }));
    fireEvent.click(screen.getByRole("button", { name: "送る内容を確かめる" }));
    fireEvent.click(screen.getByRole("button", { name: "この内容で送る（試作のため送信しません）" }));

    expect(surveySection()).toHaveTextContent("これは試作のため、回答はどこにも送っていません。");
    const record = JSON.parse(document.querySelector("[data-survey-record='true']")?.textContent ?? "{}") as Record<string, unknown>;
    expect(Object.keys(record).sort()).toEqual([...SURVEY_RECORD_KEYS].sort());
    expect(record).toMatchObject({ ageBand: "AGE_70_PLUS", gender: "FEMALE", questionSetId: SET.setId });
    expect(Object.keys(record["answers"] as Record<string, unknown>)).toHaveLength(12);
    expectNothingSentOrStored();
  });

  it("段階が変わるたびに、その段階の見出しへフォーカスを移す", () => {
    renderWithSurvey();
    answerDiagnosis();
    fireEvent.click(screen.getByRole("button", { name: "説明を読む" }));
    expect(document.activeElement).toHaveTextContent("調査の説明と同意");
    fireEvent.click(screen.getByRole("button", { name: "同意して回答する" }));
    expect(document.activeElement).toHaveTextContent("年代と性別");
  });
});
