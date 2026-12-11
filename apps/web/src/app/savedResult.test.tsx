// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { renderWithRouter } from "../../../../tests/harness/react-renderer.js";
import { clearSharedAnswers } from "../features/candidate-difference/sharedAnswers.js";
import { SAVED_RESULT_KEY } from "../features/values-v2/savedResult.js";
import { AppRoutes as AnalystRoutes } from "./analyst/routes.js";
import { AppRoutes as VisitorRoutes } from "./visitor/routes.js";

/*
 * 診断の結果を、利用者が選んだときだけこの端末に保存し、あとで結果画面と候補者一覧の「あなたとの相違点」で使う
 * （regional-values-map Requirement 9 の基準3〜5、11、12。records/candidate-difference-design.md の7）。
 * 割合の期待値は、すべて「Aを強く重視」のときの手計算の値（data/mock/candidateStances.test.ts）。
 */

beforeAll(() => {
  // jsdom は window.scrollTo と <dialog> の showModal / close を実装していないため、最小限の代わりを置く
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
  vi.restoreAllMocks();
  clearSharedAnswers();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function answerAll(choice: string) {
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
  for (let step = 0; step < 12; step += 1) {
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${choice}：`, "u") }));
    fireEvent.click(screen.getByRole("button", { name: /次の質問へ|結果を見る/u }));
  }
}

function percents(): Record<string, string | null> {
  return Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>("[data-candidate-difference]")].map((block) => [
      block.dataset["candidateDifference"],
      block.querySelector("[data-difference-percent]")?.getAttribute("data-difference-percent") ?? null,
    ]),
  );
}

describe.each([
  { mode: "visitor", Routes: VisitorRoutes },
  { mode: "analyst", Routes: AnalystRoutes },
] as const)("$mode モード: 結果の、この端末への保存", ({ Routes }) => {
  it("保存を選ばなければ、Web Storage に何も書かない。結果画面の上に、保存と比較がページの最後にあることを出す", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("Aを強く重視");
    expect(document.querySelector("[data-result-bottom-guide='true']")).toHaveTextContent(
      "このページの最後で、結果をこの端末に保存したり、候補者の立場と比べたりできます。",
    );
    expect(within(document.querySelector<HTMLElement>("[data-result-save='true']") as HTMLElement).getByRole("button", { name: /この端末に保存する/u })).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("「この端末に保存する」で保存すると、あとで開いたときに、候補者一覧と結果画面で使える", () => {
    const first = renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("Aを強く重視");
    fireEvent.click(screen.getByRole("button", { name: /この端末に保存する/u }));
    expect(window.localStorage.length).toBe(1);
    expect(window.localStorage.key(0)).toBe(SAVED_RESULT_KEY);
    expect(document.body).toHaveTextContent(/この端末に保存しました（\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}）。/u);
    expect(screen.queryByRole("button", { name: /この端末に保存する/u })).toBeNull();
    first.unmount();

    // あとで開いたとき（このタブのメモリーの回答はない）。候補者一覧は、保存した結果で比べる
    const second = renderWithRouter(<Routes />, { initialEntries: ["/candidates"] });
    const intro = screen.getByRole("region", { name: "あなたとの相違点（目安）" });
    expect(intro).toHaveTextContent(/この端末に\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}に保存した結果（12問中12問に回答）/u);
    expect(percents()).toEqual({ "seto-kaito": "45", "ishizuchi-sakura": "50", "dogo-kenichi": "60" });
    second.unmount();

    // 診断の開始画面から、保存した結果を開ける
    renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    const notice = screen.getByRole("region", { name: "この端末に保存した結果" });
    fireEvent.click(within(notice).getByRole("button", { name: /保存した結果を見る/u }));
    expect(screen.getByRole("heading", { level: 1, name: "あなたの価値観マップ" })).toBeInTheDocument();
    expect(screen.getAllByRole("status")[0]).toHaveTextContent("12問中12問に回答しました");
    expect(document.querySelector("[data-saved-result-status='current']")).toHaveTextContent("今の結果と同じです");
  });

  it("保存した結果は、結果画面・質問画面・候補者一覧のどこからでも1回の操作で消せる（Requirement 9.4、9.11）", () => {
    const first = renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("Aを強く重視");
    fireEvent.click(screen.getByRole("button", { name: /この端末に保存する/u }));
    fireEvent.click(within(document.querySelector<HTMLElement>("[data-result-save='true']") as HTMLElement).getByRole("button", { name: /保存した結果を消す/u }));
    expect(window.localStorage.length).toBe(0);
    expect(document.body).toHaveTextContent("保存した結果を消しました。");

    // 質問画面から
    fireEvent.click(screen.getByRole("button", { name: /この端末に保存する/u }));
    fireEvent.click(screen.getByRole("button", { name: "回答を見直す" }));
    const footer = document.querySelector<HTMLElement>("[data-saved-result-footer='true']");
    expect(footer).not.toBeNull();
    fireEvent.click(within(footer as HTMLElement).getByRole("button", { name: "保存した結果を消す" }));
    expect(window.localStorage.length).toBe(0);
    first.unmount();

    // 候補者一覧から
    const second = renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("Aを強く重視");
    fireEvent.click(screen.getByRole("button", { name: /この端末に保存する/u }));
    second.unmount();
    renderWithRouter(<Routes />, { initialEntries: ["/candidates"] });
    fireEvent.click(within(screen.getByRole("region", { name: "あなたとの相違点（目安）" })).getByRole("button", { name: /保存した結果を消す/u }));
    expect(window.localStorage.length).toBe(0);
    expect(document.querySelectorAll("[data-candidate-difference]")).toHaveLength(0);
    expect(screen.getByRole("region", { name: "あなたとの相違点（目安）" })).toHaveTextContent("保存した結果を消しました。");
  });

  it("版が違う保存は使わず、診断の前に使えないことと削除操作を出し、消すまで変えない（Requirement 9.5）", () => {
    const stale = JSON.stringify({
      format: "values-v2-saved-result",
      schemaVersion: 1,
      questionSetId: "demo-dilemmas",
      savedAt: "2026-12-01T03:00:00.000Z",
      answers: {},
    });
    window.localStorage.setItem(SAVED_RESULT_KEY, stale);
    const first = renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    const notice = screen.getByRole("region", { name: "この端末に保存した結果" });
    expect(notice).toHaveTextContent("質問の版が今と違うため使えません");
    expect(within(notice).queryByRole("button", { name: /保存した結果を見る/u })).toBeNull();
    expect(window.localStorage.getItem(SAVED_RESULT_KEY)).toBe(stale);
    first.unmount();

    renderWithRouter(<Routes />, { initialEntries: ["/candidates"] });
    expect(document.querySelectorAll("[data-candidate-difference]")).toHaveLength(0);
    const intro = screen.getByRole("region", { name: "あなたとの相違点（目安）" });
    expect(intro).toHaveTextContent("この端末に保存した結果は、質問の版が今と違うため使えません。");
    fireEvent.click(within(intro).getByRole("button", { name: /保存した結果を消す/u }));
    expect(window.localStorage.length).toBe(0);
  });

  it("保存に失敗しても、失敗を伝え、画面の結果はそのまま使える（Requirement 9.12）", () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("Bを強く重視");
    fireEvent.click(screen.getByRole("button", { name: /この端末に保存する/u }));
    expect(document.body).toHaveTextContent("保存できませんでした。");
    expect(screen.getByRole("heading", { level: 1, name: "あなたの価値観マップ" })).toBeInTheDocument();
    expect(window.localStorage.length).toBe(0);
  });
});
