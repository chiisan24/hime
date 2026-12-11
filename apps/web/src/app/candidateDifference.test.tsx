// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { renderWithRouter } from "../../../../tests/harness/react-renderer.js";
import { ELECTION_MOCK_DATA } from "../data/mock/electionMockData.js";
import { clearSharedAnswers, getSharedAnswers } from "../features/candidate-difference/sharedAnswers.js";
import { AppRoutes as AnalystRoutes } from "./analyst/routes.js";
import { AppRoutes as VisitorRoutes } from "./visitor/routes.js";

/*
 * 候補者一覧の「あなたとの類似点」（records/candidate-difference-design.md）を、出荷するデモデータ（架空の選挙）で確かめる。
 * - 回答は、利用者が結果画面で「候補者との類似点を見る」を選んだときだけ、候補者の画面に渡る。URL と Web Storage には入らない。
 * - 候補者の並び順は回答で変わらない。どの候補者にも同じ見た目で、割合と内訳を出す。
 * - 推奨・順位・一致率の言葉を出さない。「回答を消す」と、診断の「最初からやり直す」で消える。
 * - 最初の版の「相違点」の言葉は、画面に残さない（2026-12-11 に利用者の指示で類似点に変えた）。
 * 割合の期待値は手計算（data/mock/candidateStances.test.ts と同じ値）。
 */

const FORBIDDEN = /一致率|ランキング|おすすめ|推薦|推奨|[0-9０-９]+位|最も近い|相性/u;
const candidates = ELECTION_MOCK_DATA.candidates ?? [];
const CANDIDATE_NAMES = candidates.map((candidate) => candidate.name);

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
  clearSharedAnswers();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</output>;
}

function currentUrl(): string {
  return screen.getByTestId("location").textContent ?? "";
}

function answerAll(choice: string) {
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
  for (let step = 0; step < 12; step += 1) {
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${choice}：`, "u") }));
    fireEvent.click(screen.getByRole("button", { name: /次の質問へ|結果を見る/u }));
  }
}

function cardNames(): string[] {
  return [...document.querySelectorAll("[data-candidate-card='true'] h3")].map((heading) => heading.textContent ?? "");
}

function percents(): Record<string, string | null> {
  return Object.fromEntries(
    [...document.querySelectorAll<HTMLElement>("[data-candidate-similarity]")].map((block) => [
      block.dataset["candidateSimilarity"],
      block.querySelector("[data-similarity-percent]")?.getAttribute("data-similarity-percent") ?? null,
    ]),
  );
}

describe.each([
  { mode: "visitor", Routes: VisitorRoutes },
  { mode: "analyst", Routes: AnalystRoutes },
] as const)("$mode モード: 候補者一覧の「あなたとの類似点」", ({ Routes }) => {
  it("診断の前は、候補者一覧に案内だけを出し、割合を出さない", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/candidates"] });
    const intro = screen.getByRole("region", { name: "あなたとの類似点（目安）" });
    expect(within(intro).getByRole("link", { name: /地域価値観診断へ/u })).toHaveAttribute("href", "/values");
    expect(document.querySelectorAll("[data-candidate-similarity]")).toHaveLength(0);
    expect(document.body.textContent).not.toMatch(/[0-9０-９]+%/u);
    expect(cardNames()).toEqual(CANDIDATE_NAMES);
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
    expect(document.body.textContent).not.toMatch(/相違点/u);
  });

  it("結果画面で選んだときだけ回答が渡り、各候補者のカードに割合と、考え方が近かった場面が出る", () => {
    renderWithRouter(
      <>
        <Routes />
        <LocationProbe />
      </>,
      { initialEntries: ["/values"] },
    );
    answerAll("Aを強く重視");
    // 結果画面を開いただけでは、回答を渡さない
    expect(getSharedAnswers()).toBeNull();
    expect(document.body.textContent).not.toMatch(/相違点/u);
    const nextStep = document.querySelector<HTMLElement>("[data-result-next-step='true']");
    expect(nextStep).not.toBeNull();
    fireEvent.click(within(nextStep as HTMLElement).getByRole("link", { name: /候補者との類似点を見る/u }));

    // 回答の値は URL に入らない
    expect(currentUrl()).toBe("/candidates");
    expect(screen.getByRole("heading", { level: 1, name: "候補者一覧" })).toBeInTheDocument();
    expect(cardNames()).toEqual(CANDIDATE_NAMES);
    expect(percents()).toEqual({ "seto-kaito": "55", "ishizuchi-sakura": "50", "dogo-kenichi": "40" });

    const first = screen.getByRole("group", { name: `${CANDIDATE_NAMES[0]}とあなたの類似点` });
    expect(first).toHaveTextContent("比べた10場面のうち、考え方が近かった場面: 4（地域交通、医療・福祉、防災、人口減少・地域活性化）");
    expect(first).toHaveTextContent("候補者の立場の記載がない場面 2");
    expect(first.querySelectorAll("[data-comparison-relation]")).toHaveLength(10);

    // どの候補者も同じ見た目（最も大きい割合などを目立たせない）
    const blocks = [...document.querySelectorAll<HTMLElement>("[data-candidate-similarity]")];
    expect(blocks).toHaveLength(candidates.length);
    expect(new Set(blocks.map((block) => block.className)).size).toBe(1);
    expect(new Set(blocks.map((block) => block.querySelector("[data-similarity-percent]")?.className)).size).toBe(1);

    const intro = screen.getByRole("region", { name: "あなたとの類似点（目安）" });
    expect(intro).toHaveTextContent("12問中12問に回答");
    expect(intro).toHaveTextContent("割合が大きい候補者ほどよい、という意味ではなく、特定の候補者を勧めるものでもありません");
    expect(document.body.textContent).not.toMatch(FORBIDDEN);
    expect(document.body.textContent).not.toMatch(/相違点/u);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("回答を変えても、候補者の並び順は変わらない（すべて「Bを強く重視」）", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("Bを強く重視");
    fireEvent.click(screen.getByRole("link", { name: /候補者との類似点を見る/u }));
    expect(cardNames()).toEqual(CANDIDATE_NAMES);
    expect(percents()).toEqual({ "seto-kaito": "45", "ishizuchi-sakura": "50", "dogo-kenichi": "60" });
  });

  it("「回答を消す」で割合が消え、案内に戻る", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("同程度");
    fireEvent.click(screen.getByRole("link", { name: /候補者との類似点を見る/u }));
    expect(percents()).toEqual({ "seto-kaito": "75", "ishizuchi-sakura": "75", "dogo-kenichi": "75" });

    fireEvent.click(screen.getByRole("button", { name: "回答を消す" }));
    expect(getSharedAnswers()).toBeNull();
    expect(document.querySelectorAll("[data-candidate-similarity]")).toHaveLength(0);
    expect(within(screen.getByRole("region", { name: "あなたとの類似点（目安）" })).getByRole("link", { name: /地域価値観診断へ/u })).toBeInTheDocument();
  });

  it("診断の「最初からやり直す」で、候補者の画面に渡した回答も消える", () => {
    const first = renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("同程度");
    fireEvent.click(screen.getByRole("link", { name: /候補者との類似点を見る/u }));
    expect(getSharedAnswers()).not.toBeNull();
    first.unmount();

    renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    answerAll("Aをやや重視");
    fireEvent.click(screen.getByRole("button", { name: "最初からやり直す" }));
    fireEvent.click(screen.getByRole("button", { name: "回答を消して最初から" }));
    expect(getSharedAnswers()).toBeNull();
  });

  it("5段階で答えた場面がないときは、候補者の画面へ進む案内を出さない", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/values"] });
    fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
    for (let step = 0; step < 12; step += 1) {
      fireEvent.click(screen.getByRole("button", { name: "スキップ" }));
    }
    const nextStep = document.querySelector<HTMLElement>("[data-result-next-step='true']");
    expect(nextStep).toHaveTextContent("5段階で答えた場面がないため、類似点は出せません。");
    expect(within(nextStep as HTMLElement).queryByRole("link")).toBeNull();
  });
});
