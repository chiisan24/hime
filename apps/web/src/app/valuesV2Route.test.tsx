// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// 過去の選挙（2022年）の既存の表示を確認するテスト。
// 選挙データの設定を PAST_REAL にして、既存の期待値を変えずに検証する。
// 既定の設定（MOCK）の表示は electionDataDefault.test.tsx と electionDataMock.test.tsx で確認する。
vi.mock("../data/electionDataSource.js", () => ({ ELECTION_DATA_SOURCE: "PAST_REAL" }));

import { renderWithRouter } from "../../../../tests/harness/react-renderer.js";
import { AppRoutes as AnalystAppRoutes } from "./analyst/routes.js";
import { AppRoutes as VisitorAppRoutes } from "./visitor/routes.js";

/*
 * 地域価値観診断（v2 を基盤に統合した、ただ1つの価値観診断）のルート
 * （2026-11-30 の統合。regional-values-map の records/values-diagnosis-integration.md）。
 * - /values が正式な入口、/values/v2 は同じ画面の互換ルート。v1 の画面はルートから外した。
 * - どちらでも、2022年選挙専用の表示（過去選挙表示・データ種別・フッター）を出さない。
 *   ローカル限定表示、共通ナビ（5項目）、戻る操作は保つ。共通ナビに診断の項目は足さない。
 * - 公開の質問セットは、承認（A5〜A7）までは架空の DEMO。架空のデモ用の質問であることと、中立性の点検前であることを出す。
 * - ホームの入口カードは1枚で、/values へ移る。結果画面で、回答から計算した六角形の価値観レーダーを見られる。
 * - 結果画面の「この分野の政策を見る」リンク（PR #22）は、/values と /values/v2 のどちらにも出す。
 */

const LOCAL_ONLY_TEXT = "デモ版・コンテスト審査用の試作アプリです";
const PAST_ELECTION_TEXT =
  "2022年に終了した過去選挙です。現在または将来の投票所判断には使えません";
const FOOTER_NOT_READY_TEXT = "政策解析準備状態: NOT_READY";
const DEMO_DATA_TEXT = "デモ用の架空データです";
const VISITOR_NAV_HREFS = ["/", "/schedule", "/candidates", "/comparison", "/venue"];
const BACK_CONTROL_NAME = "前の画面に戻る。履歴がない場合はホームへ移動";
const VALUES_PATH = "/values";
const COMPAT_PATH = "/values/v2";
const DIAGNOSIS_HEADING = "地域価値観診断";
const HOME_CARD_NAME = "地域価値観診断をはじめる";
const HOME_LINK = "診断をはじめる";

const MODES = [
  { mode: "visitor", Routes: VisitorAppRoutes },
  { mode: "analyst", Routes: AnalystAppRoutes },
] as const;

/** 2つのモードと、正式な入口・互換ルートの組み合わせ */
const MODE_PATHS = MODES.flatMap(({ mode, Routes }) =>
  [VALUES_PATH, COMPAT_PATH].map((path) => ({ mode, path, Routes })),
);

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
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function sharedNavigation(): HTMLElement {
  return screen.getByRole("navigation", { name: "共通ナビゲーション" });
}

function navigationHrefs(): (string | null)[] {
  return within(sharedNavigation())
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));
}

function currentNavigationHrefs(): (string | null)[] {
  return within(sharedNavigation())
    .getAllByRole("link")
    .filter((link) => link.getAttribute("aria-current") === "page")
    .map((link) => link.getAttribute("href"));
}

function expectElectionIndependentShell() {
  expect(screen.getByText(LOCAL_ONLY_TEXT)).toBeInTheDocument();
  expect(screen.queryByText(PAST_ELECTION_TEXT)).not.toBeInTheDocument();
  expect(document.querySelectorAll("[data-kind]")).toHaveLength(0);
  expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
  expect(document.body).not.toHaveTextContent(FOOTER_NOT_READY_TEXT);
  expect(screen.getByRole("note")).toHaveTextContent(DEMO_DATA_TEXT);
  expect(screen.getByRole("link", { name: "本文へ移動" })).toHaveAttribute("href", "#main-content");
  expect(screen.getByRole("button", { name: BACK_CONTROL_NAME })).toBeInTheDocument();
}

function expectElectionShell() {
  expect(screen.getByText(LOCAL_ONLY_TEXT)).toBeInTheDocument();
  expect(screen.getByText(PAST_ELECTION_TEXT)).toBeInTheDocument();
  expect(document.querySelectorAll("[data-kind='REAL_AI']")).toHaveLength(1);
  expect(screen.getByRole("contentinfo")).toHaveTextContent(FOOTER_NOT_READY_TEXT);
}

/** 架空のデモ用の質問であることと、中立性の点検前であることの表示 */
function expectDemoAndNeutralityLabels() {
  expect(screen.getByRole("note")).toHaveTextContent(DEMO_DATA_TEXT);
  expect(within(screen.getByRole("main")).getByText("デモ版")).toBeInTheDocument();
  expect(document.querySelector("[data-provisional-axes='true']")).toHaveTextContent("中立性の点検前");
}

function choose(labelStart: string) {
  fireEvent.click(screen.getByRole("radio", { name: new RegExp(`^${labelStart}：`, "u") }));
}

function nextButton() {
  return screen.getByRole("button", { name: /次の質問へ|結果を見る/u });
}

describe("地域価値観診断のルート（/values と互換ルートの /values/v2）", () => {
  it.each(MODE_PATHS)("$mode モードの $path に診断の開始画面を出し、選挙専用の表示を出さない", ({ path, Routes }) => {
    renderWithRouter(<Routes />, { initialEntries: [path] });

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1, name: DIAGNOSIS_HEADING })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /診断をはじめる/u })).toBeInTheDocument();
    expectElectionIndependentShell();
    expectDemoAndNeutralityLabels();
    expect(screen.getByText(/画面を確かめるための架空のデモ用の質問です/u)).toBeInTheDocument();
    // v1 の画面（価値観マップ）は出さない
    expect(screen.queryByRole("heading", { level: 1, name: "価値観マップ" })).not.toBeInTheDocument();
    // 共通ナビは既存の項目のまま（/values と /values/v2 の項目は足さない）。どの項目も現在地にしない
    expect(navigationHrefs().slice(0, 5)).toEqual(VISITOR_NAV_HREFS);
    expect(navigationHrefs()).not.toContain(VALUES_PATH);
    expect(navigationHrefs()).not.toContain(COMPAT_PATH);
    expect(currentNavigationHrefs()).toEqual([]);
  });

  it.each(MODES)("$mode モードの /values と /values/v2 は、同じ画面（同じ質問の数・扱うテーマ・説明）を出す", ({ Routes }) => {
    const shapeOf = (path: string) => {
      const view = renderWithRouter(<Routes />, { initialEntries: [path] });
      const shape = {
        heading: screen.getByRole("heading", { level: 1 }).textContent,
        lead: document.querySelector("[data-start-lead='true']")?.textContent,
        themes: Array.from(document.querySelectorAll<HTMLElement>("[data-start-theme]")).map(
          (chip) => chip.dataset.startTheme,
        ),
      };
      view.unmount();
      return shape;
    };
    const official = shapeOf(VALUES_PATH);
    expect(official.themes).toHaveLength(6);
    expect(shapeOf(COMPAT_PATH)).toEqual(official);
  });

  it.each(["/values/", "/Values", "/VALUES/", "/values/v2/", "/Values/V2", "/VALUES/v2/"])(
    "%s も React Router と同じ規則で、地域価値観診断の画面として扱う",
    (path) => {
      renderWithRouter(<VisitorAppRoutes />, { initialEntries: [path] });
      expect(screen.getByRole("heading", { level: 1, name: DIAGNOSIS_HEADING })).toBeInTheDocument();
      expectElectionIndependentShell();
    },
  );

  it.each(["/values/extra", "/values/v2/extra", "/values/v3"])("%s は、選挙の表示を保った404にする", (path) => {
    renderWithRouter(<VisitorAppRoutes />, { initialEntries: [path] });
    expect(
      screen.getByRole("heading", { level: 1, name: "ページが見つかりません" }),
    ).toBeInTheDocument();
    expectElectionShell();
  });
});

describe("ホーム画面の地域価値観診断の入口（1枚）", () => {
  it("メインメニューより前に入口カードを1枚だけ置き、/values へ移る。既存のメニューと共通ナビは変えない", () => {
    renderWithRouter(<VisitorAppRoutes />, { initialEntries: ["/"] });

    const card = screen.getByRole("region", { name: HOME_CARD_NAME });
    expect(within(card).getByRole("link", { name: HOME_LINK })).toHaveAttribute("href", VALUES_PATH);
    expect(within(card).getAllByRole("link")).toHaveLength(1);
    expect(within(card).getByText("デモ版")).toBeInTheDocument();
    expect(within(card).getByText("中立性の点検前")).toBeInTheDocument();
    expect(card).toHaveTextContent("質問は架空のデモ用です。");
    expect(card).toHaveTextContent("六角形の価値観レーダー");
    // 価値観診断の入口は1つだけ（v1 と v2 の2枚のカードを1枚にした）
    const diagnosisLinks = screen
      .getAllByRole("link")
      .filter((link) => (link.getAttribute("href") ?? "").startsWith(VALUES_PATH));
    expect(diagnosisLinks).toEqual([within(card).getByRole("link", { name: HOME_LINK })]);
    expect(document.querySelector("[data-values-v2-demo]")).toBeNull();

    const menu = screen.getByRole("region", { name: "会場閲覧のP0画面" });
    // 文書の順序: 診断の入口カード → メインメニュー
    expect(card.compareDocumentPosition(menu) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(menu).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/schedule",
      "/candidates",
      "/candidates/nakamura-tokihiro",
      "/candidates/hayashi-noriko",
      "/comparison",
      "/venue",
    ]);
    expect(navigationHrefs()).toEqual(VISITOR_NAV_HREFS);
    // ホームは選挙の表示を保つ
    expectElectionShell();
  });

  it("入口カードから診断を始め、12問に答えると、回答から計算した六角形の価値観レーダーを表示する", () => {
    renderWithRouter(<VisitorAppRoutes />, { initialEntries: ["/"] });

    fireEvent.click(screen.getByRole("link", { name: HOME_LINK }));
    expect(screen.getByRole("heading", { level: 1, name: DIAGNOSIS_HEADING })).toBeInTheDocument();
    expectElectionIndependentShell();

    fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
    // 12問の回答（質問の並びは、地域交通2問、教育・子育て2問、…、人口減少・地域活性化2問）。
    // 公平性は4問とも公平性の側を強く選ぶので +2、暮らしの安定は4問とも比べた相手の側を強く選ぶので −2、
    // 将来への投資は2問を強く選び2問を同程度で +1、公共基盤の充実は2問で比べた相手の側を強く選び2問を同程度で −1、
    // 個人の可能性と地域のつながりは、選んだ方向が分かれて 0
    const plan = [
      "Aを強く重視", "Aを強く重視", "Bを強く重視", "同程度", "同程度", "Aを強く重視",
      "Bを強く重視", "Bを強く重視", "同程度", "Aを強く重視", "Bを強く重視", "Bを強く重視",
    ] as const;
    plan.forEach((step, index) => {
      expect(screen.getByText(/12問中/u)).toHaveTextContent(`12問中 ${index + 1}問目`);
      choose(step);
      fireEvent.click(nextButton());
    });

    expect(
      screen.getByRole("heading", { level: 1, name: "あなたの価値観マップ" }),
    ).toBeInTheDocument();
    expectDemoAndNeutralityLabels();
    const radar = screen.getByRole("region", { name: "価値観レーダー" });
    const figure = radar.querySelector("figure");
    expect(figure).toHaveAttribute("data-radar-mode", "analysis");
    expect(figure?.querySelectorAll("polygon[data-level]")).toHaveLength(5);
    expect(figure?.querySelectorAll("circle")).toHaveLength(6);
    expect(radar.querySelector("[data-axis-description='FAIRNESS']")).toHaveTextContent(
      "この考え方の側を選ぶことが多かった",
    );
    expect(radar.querySelector("[data-axis-description='STABILITY']")).toHaveTextContent(
      "もう一方の考え方を選ぶことが多かった",
    );
    expect(radar.querySelector("[data-axis-description='OPPORTUNITY']")).toHaveTextContent(
      "差し引きで0になった（中立という意味ではない）",
    );
    // 0 でない軸があるので、傾き0の注記は出さない
    expect(radar.querySelector("[data-radar-all-zero]")).toBeNull();
    expect(radar).not.toHaveTextContent(/準備中|サンプル|見本/u);
    expect(document.body).not.toHaveTextContent("同じくらい");
    expect(document.body).not.toHaveTextContent(/一致率|ランキング|[0-9０-９]+位/u);
    expectElectionIndependentShell();

    // 回答はブラウザーの保存領域に書き込まない
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("診断の画面から戻る操作で、選挙の表示があるホームに戻る", () => {
    renderWithRouter(<VisitorAppRoutes />, { initialEntries: ["/"] });
    fireEvent.click(screen.getByRole("link", { name: HOME_LINK }));
    expect(screen.getByRole("heading", { level: 1, name: DIAGNOSIS_HEADING })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: BACK_CONTROL_NAME }));
    expect(screen.getByRole("heading", { level: 1, name: "えひめ投票ナビ" })).toBeInTheDocument();
    expectElectionShell();
  });
});

/*
 * 診断結果から政策比較へのリンク（PR #22）。リンクは、ルートを組み立てる側（visitor・analyst の routes.tsx）が AppLink で作って渡す。
 * 行き先は /comparison/<ThemeId>（診断の ThemeId を、パスの一部として渡す）。政策比較画面側で、そのテーマを最初に選ぶ処理は electionDemoData.test.tsx で確かめる。
 * ここで確かめるのは、リンクの行き先と、押すと政策比較の画面へ移ること。
 * 統合の後は、正式な入口の /values にも、互換ルートの /values/v2 と同じリンクを出す。
 */
const POLICY_THEME_LINKS = [
  ["TRANSPORT", "地域交通"],
  ["EDUCATION_CHILDCARE", "教育・子育て"],
  ["ECONOMY_EMPLOYMENT", "地域経済・雇用"],
  ["HEALTHCARE_WELFARE", "医療・福祉"],
  ["DISASTER_PREVENTION", "防災"],
  ["POPULATION_REVITALIZATION", "人口減少・地域活性化"],
] as const;

function answerAllQuestions(plan: readonly string[]) {
  fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
  for (const step of plan) {
    if (step === "skip") {
      fireEvent.click(screen.getByRole("button", { name: "スキップ" }));
    } else {
      choose(step);
      fireEvent.click(nextButton());
    }
  }
}

function policyLinkShape(): readonly (readonly [string | null, string])[] {
  return screen
    .getAllByRole("link", { name: /^この分野の政策を見る/u })
    .map((link) => [link.getAttribute("href"), link.textContent ?? ""] as const);
}

describe("診断結果から政策比較へのリンク", () => {
  it.each(MODE_PATHS)("$mode モードの $path の結果画面に、6テーマの政策比較へのリンクを、定義順で1つずつ出す", ({ path, Routes }) => {
    renderWithRouter(<Routes />, { initialEntries: [path] });
    answerAllQuestions(["Aを強く重視", "skip", "同程度", "Bをやや重視", "Aをやや重視", "Bを強く重視", "Aをやや重視", "Bを強く重視", "同程度", "skip", "Aを強く重視", "Bをやや重視"]);

    const links = screen.getAllByRole("link", { name: /^この分野の政策を見る/u });
    expect(links).toHaveLength(6);
    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      POLICY_THEME_LINKS.map(([themeId]) => `/comparison/${themeId}`),
    );
    POLICY_THEME_LINKS.forEach(([, label], index) => {
      expect(links[index]).toHaveAccessibleName(`この分野の政策を見る（${label}）`);
    });
    expect(document.querySelector("[data-policy-links-note='true']")).toHaveTextContent(
      "6つの分野を、回答に関係なく同じ順番・同じ形で並べています。",
    );
    // 共通ナビの項目と、既存のルートの一覧は変えない（リンクを足しても、ナビには診断も比較のテーマも増えない）
    expect(navigationHrefs().slice(0, 5)).toEqual(VISITOR_NAV_HREFS);
    expect(document.body).not.toHaveTextContent(/一致率|ランキング|おすすめ|[0-9０-９]+位/u);
  });

  it.each(MODES)("$mode モード: 正式な入口の /values と互換ルートの /values/v2 で、リンクの行き先・順番・名前は同じ", ({ Routes }) => {
    const shapes = [VALUES_PATH, COMPAT_PATH].map((path) => {
      const view = renderWithRouter(<Routes />, { initialEntries: [path] });
      answerAllQuestions(Array.from({ length: 12 }, () => "同程度"));
      const shape = policyLinkShape();
      view.unmount();
      return shape;
    });
    expect(shapes[0]).toHaveLength(6);
    expect(shapes[1]).toEqual(shapes[0]);
  });

  it.each(MODE_PATHS)("$mode モードの $path: リンクを押すと、政策比較の画面（/comparison/<ThemeId>）へ移る", ({ path, Routes }) => {
    renderWithRouter(<Routes />, { initialEntries: [path] });
    answerAllQuestions(Array.from({ length: 12 }, () => "同程度"));

    fireEvent.click(screen.getByRole("link", { name: "この分野の政策を見る（防災）" }));
    expect(screen.getByRole("heading", { level: 1, name: "政策比較" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { level: 1, name: "あなたの価値観マップ" })).not.toBeInTheDocument();
  });

  it.each([VALUES_PATH, COMPAT_PATH])("%s の診断の開始画面と質問の画面には、政策比較へのリンクを出さない", (path) => {
    renderWithRouter(<VisitorAppRoutes />, { initialEntries: [path] });
    expect(screen.queryByRole("link", { name: /この分野の政策を見る/u })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
    expect(screen.queryByRole("link", { name: /この分野の政策を見る/u })).not.toBeInTheDocument();
    expect(screen.queryAllByRole("link").filter((link) => (link.getAttribute("href") ?? "").startsWith("/comparison/"))).toEqual(
      [],
    );
  });
});
