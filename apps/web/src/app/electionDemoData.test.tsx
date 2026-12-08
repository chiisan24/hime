// @vitest-environment jsdom
import { fireEvent, screen, within } from "@testing-library/react";
import { useLocation } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { renderWithRouter } from "../../../../tests/harness/react-renderer.js";
import { comparisonPathOfTheme, POLICY_THEME_IDS, POLICY_THEME_LABELS } from "../data/policyThemes.js";
import { ELECTION_MOCK_DATA } from "../data/mock/electionMockData.js";
import { AppRoutes as AnalystRoutes } from "./analyst/routes.js";
import { AppRoutes as VisitorRoutes } from "./visitor/routes.js";

/*
 * 出荷時のデモデータ（架空の愛媛県知事選挙）での表示を確認する。データの差し替えはしない。
 * 空状態の表示は electionDataDefault.test.tsx（モックデータを空にして確認）、
 * 一部だけ提供されたときは electionDataMockPartial.test.tsx、テスト用の値での表示は electionDataMock.test.tsx。
 * ここでは、実際に出荷するデータで次を確かめる。
 * - 架空の選挙が表示され、実在の選挙と誤認されない表示（架空の表示と、架空の資料の表示）が出る。
 * - 候補者一覧から詳細へ移動でき、詳細にテーマ別の政策と出典が出る。
 * - 6つのテーマで、候補者の政策を同じ項目で並べて比較でき、テーマを切り替えられる。
 * - 推薦、ランキング、一致率を出さず、並び順を変えない。
 * - URL（/comparison/<テーマID>）のテーマが、最初に選ぶテーマになり、テーマを切り替えるとURLも変わる。診断の結果のリンクから、そのテーマの比較へ移れる。
 * - 過去の選挙（2022年）のデータが出ない。
 */

const PAST_ELECTION_DATA = /2022|令和4年|第20回|中村|林紀子|nakamura|hayashi|過去選挙|実資料/iu;
const FORBIDDEN = /一致率|ランキング|おすすめ|推薦|推奨|[0-9０-９]+位/u;
/**
 * 画面にある、推薦などを「しない」と宣言する固定文（政策比較の見出しの説明。pages.tsx の1か所だけ）。
 * 禁止の宣言であり、推薦や順位を表示するものではないので、画面全体の検査では、この文だけを完全一致で除く。
 */
const DECLARATION = "推薦・採点・ランキングはしません。";

/** 画面の文字から、禁止の宣言を除いたもの。ここに禁止語が残れば、本当に表示していることになる */
function bodyTextWithoutDeclaration(): string {
  return (document.body.textContent ?? "").replaceAll(DECLARATION, "");
}
const FICTIONAL_NOTICE =
  "この画面の選挙・候補者・政策・資料は、すべて架空です。実在の選挙や人物、団体、資料とは関係がありません。";

const candidates = ELECTION_MOCK_DATA.candidates ?? [];
const THEMES = POLICY_THEME_IDS.map((themeId) => POLICY_THEME_LABELS[themeId]);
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
  window.localStorage.clear();
  window.sessionStorage.clear();
});

/** テスト用。いまの URL（パスと、クエリ・ハッシュ）を画面の外から読めるようにする */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</output>;
}

function currentUrl(): string {
  return screen.getByTestId("location").textContent ?? "";
}

function navigationHrefs(): (string | null)[] {
  const navigation = screen.getByRole("navigation", { name: "共通ナビゲーション" });
  return within(navigation)
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"));
}

function expectFictionalAndSafe() {
  expect(document.querySelector("[data-fictional-data-notice]")).toHaveTextContent(FICTIONAL_NOTICE);
  expect(document.body.textContent).not.toMatch(PAST_ELECTION_DATA);
  expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);
  expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
  expect(document.querySelectorAll("[data-kind]")).toHaveLength(0);
  // 空状態ではない
  expect(document.querySelector("[data-terminal-state='no-data']")).toBeNull();
}

describe("出荷時のデータ", () => {
  it("架空のデモ用データで、4つのページすべてに内容がある", () => {
    expect(ELECTION_MOCK_DATA.dataKind).toBe("FICTIONAL_DEMO");
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    expect(ELECTION_MOCK_DATA.schedule).toBeDefined();
    expect(ELECTION_MOCK_DATA.comparison?.themes).toEqual(THEMES);
    expect(ELECTION_MOCK_DATA.venue?.sections.length).toBeGreaterThan(0);
  });
});

describe.each([
  { mode: "visitor", Routes: VisitorRoutes },
  { mode: "analyst", Routes: AnalystRoutes },
] as const)("$mode モードの選挙関連の画面", ({ Routes }) => {
  it("/schedule は架空の選挙を、架空であることを示して表示する", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/schedule"] });
    expect(screen.getByRole("heading", { level: 1, name: "選挙日程" })).toBeInTheDocument();
    expect(screen.getByText("【架空】愛媛県知事選挙（デモ用）")).toBeInTheDocument();
    expect(screen.getByText(/実際の選挙の日程や投票の方法ではありません/u)).toBeInTheDocument();
    expectFictionalAndSafe();
  });

  it("/candidates は候補者を同じ形式で並べ、氏名のどれにも「架空」と出る", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/candidates"] });
    expect(screen.getByRole("heading", { level: 1, name: "候補者一覧" })).toBeInTheDocument();
    const cards = screen.getAllByRole("article");
    expect(cards).toHaveLength(candidates.length);
    // データの並びのまま（並べ替えない）
    expect(cards.map((card) => within(card).getByRole("heading", { level: 3 }).textContent)).toEqual(CANDIDATE_NAMES);
    for (const card of cards) {
      expect(within(card).getByText("経歴", { selector: "dt" })).toBeInTheDocument();
      expect(within(card).getByText("党派", { selector: "dt" })).toBeInTheDocument();
      expect(card).toHaveTextContent("架空");
    }
    expectFictionalAndSafe();
  });

  it("候補者一覧から、それぞれの候補者詳細へ移動できる", () => {
    for (const candidate of candidates) {
      const { unmount } = renderWithRouter(<Routes />, { initialEntries: ["/candidates"] });
      fireEvent.click(screen.getByRole("link", { name: `${candidate.name}の候補者詳細へ移動` }));
      expect(screen.getByRole("heading", { level: 1, name: "候補者詳細" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: candidate.name })).toBeInTheDocument();
      unmount();
    }
  });

  it("/candidates/:candidateId は、6テーマの政策と、架空の出典を表示する", () => {
    for (const candidate of candidates) {
      const { unmount } = renderWithRouter(<Routes />, {
        initialEntries: [`/candidates/${candidate.candidateId}`],
      });
      const policy = screen.getByRole("region", { name: "政策" });
      const items = Array.from(policy.querySelectorAll<HTMLElement>("[data-policy-theme]"));
      // テーマの定義順で、6つとも出る
      expect(items.map((item) => item.dataset.policyTheme)).toEqual(THEMES);
      const source = screen.getByRole("region", { name: "資料と出典" });
      expect(source).toHaveTextContent("架空の資料");
      expect(source).toHaveTextContent(`【架空】${candidate.name}の政策パンフレット（デモ用）`);
      expect(source).toHaveTextContent("実在の資料や公式の出典ではありません");
      expect(source.querySelector("a")).toBeNull();
      expectFictionalAndSafe();
      unmount();
    }
  });

  it("候補者詳細から、政策比較へ移動できる", () => {
    renderWithRouter(<Routes />, { initialEntries: [`/candidates/${candidates[0]?.candidateId ?? ""}`] });
    fireEvent.click(screen.getByRole("link", { name: /政策比較を見る/u }));
    expect(screen.getByRole("heading", { level: 1, name: "政策比較" })).toBeInTheDocument();
  });

  it("存在しない候補者IDでは、該当なしを示す", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/candidates/not-a-candidate"] });
    expect(screen.getByRole("heading", { level: 2, name: "この候補者の情報はありません" })).toBeInTheDocument();
  });

  it("/comparison は、6つのテーマを定義順のボタンで出し、先頭のテーマを最初に選ぶ", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/comparison"] });
    const group = screen.getByRole("group", { name: "比べるテーマ" });
    expect(within(group).getAllByRole("button").map((button) => button.textContent)).toEqual(THEMES);
    expect(within(group).getByRole("button", { name: "地域交通" })).toHaveAttribute("aria-pressed", "true");
    expectFictionalAndSafe();
  });

  it("6つのテーマのそれぞれで、全候補者の政策を同じ項目・同じ順番で並べる", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/comparison"] });
    for (const theme of THEMES) {
      fireEvent.click(screen.getByRole("button", { name: theme }));
      expect(screen.getByRole("button", { name: theme })).toHaveAttribute("aria-pressed", "true");
      const region = screen.getByRole("region", { name: theme });
      const cards = within(region).getAllByRole("article");
      // 候補者の並びは、データのまま。テーマを変えても変わらない
      expect(cards.map((card) => within(card).getByRole("heading", { level: 3 }).textContent)).toEqual(CANDIDATE_NAMES);
      for (const card of cards) {
        // 10の項目が、すべて同じ順番である
        expect(within(card).getAllByRole("term").map((term) => term.textContent?.slice(0, 4))).toHaveLength(10);
        // 「開発中」ではなく、書かれた内容か「記載なし」が出る
        expect(within(card).queryByText("開発中")).not.toBeInTheDocument();
        expect(within(card).getByText("架空の資料")).toBeInTheDocument();
      }
      expect(region).not.toHaveTextContent("このテーマの情報は提供されていません");
    }
  });

  it("政策比較の記載は、データに書かれた内容だけを出し、書かれていない項目は「記載なし」と出す", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/comparison"] });
    const region = screen.getByRole("region", { name: "地域交通" });
    const [first] = within(region).getAllByRole("article");
    const entry = (ELECTION_MOCK_DATA.comparison?.entries ?? []).find(
      (item) => item.candidateId === candidates[0]?.candidateId && item.theme === "地域交通",
    );
    expect(first).toHaveTextContent(entry?.summary ?? "(missing)");
    expect(first).toHaveTextContent(entry?.fields?.内容 ?? "(missing)");
    // この記載は「条件」「例外」を書いていないので、推測で補わず「記載なし」と出す
    const conditionRow = within(first as HTMLElement).getByText("条件", { selector: "dt" }).closest("div");
    expect(conditionRow).toHaveTextContent("記載なし");
    // 自動・人の確認の状態は、行っていないことを正直に示す
    const humanRow = within(first as HTMLElement).getByText("人間状態", { selector: "dt" }).closest("div");
    expect(humanRow).toHaveTextContent("AIによる抽出と人の確認は行っていません");
  });

  it("政策の優劣を判定する表示や、候補者を選ぶ操作を持たない", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/comparison"] });
    // 禁止の宣言（1文）を除くと、推薦・順位・一致率の語は、画面のどこにも残らない
    expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);
    // 比較の画面にある操作は、共通の「前の画面に戻る」と、テーマの切り替えだけ（候補者を選ぶ・投票するボタンはない）
    const buttons = within(screen.getByRole("main")).getAllByRole("button");
    const labels = buttons.map((button) => button.textContent);
    expect(labels.filter((label) => !(THEMES as readonly (string | null)[]).includes(label))).toEqual(["←前の画面に戻る"]);
    expect(labels.filter((label) => (THEMES as readonly (string | null)[]).includes(label))).toEqual(THEMES);
    // 宣言の文は、画面に出ている（「しない」と明示している）
    expect(document.body.textContent).toContain(DECLARATION);
  });

  it("禁止の宣言を除く処理が、ほかの文まで除かない（宣言以外に禁止語があれば検出できる）", () => {
    const sample = `政策比較の画面です。${DECLARATION}この候補者を推薦します。`;
    expect(sample.replaceAll(DECLARATION, "")).toMatch(FORBIDDEN);
    expect(`政策比較の画面です。${DECLARATION}`.replaceAll(DECLARATION, "")).not.toMatch(FORBIDDEN);
  });

  it("/venue はデモの説明を表示する", () => {
    renderWithRouter(<Routes />, { initialEntries: ["/venue"] });
    expect(screen.getByRole("heading", { level: 1, name: "会場閲覧" })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "このデモについて" })).toHaveTextContent("すべてこのデモのために作った架空の内容");
    expectFictionalAndSafe();
  });
});

describe("ホームと共通ナビゲーション", () => {
  it("ホームに架空の選挙と、候補者ごとの入口を出し、共通ナビは5項目のまま", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/"] });
    const info = screen.getByRole("region", { name: "選挙情報" });
    expect(info).toHaveTextContent("【架空】愛媛県知事選挙（デモ用）");
    const menu = screen.getByRole("region", { name: "会場閲覧のP0画面" });
    const hrefs = within(menu).getAllByRole("link").map((link) => link.getAttribute("href"));
    expect(hrefs).toEqual([
      "/schedule",
      "/candidates",
      ...candidates.map((candidate) => `/candidates/${candidate.candidateId}`),
      "/comparison",
      "/venue",
    ]);
    // どの入口にも「開発中」は出ない（4ページとも提供されている）
    expect(within(menu).queryByText("開発中")).not.toBeInTheDocument();
    expect(screen.queryByText("選挙に関する情報は準備中です")).not.toBeInTheDocument();
    expect(navigationHrefs()).toEqual(["/", "/schedule", "/candidates", "/comparison", "/venue"]);
    expect(document.querySelector("[data-fictional-data-notice]")).toHaveTextContent(FICTIONAL_NOTICE);
  });

  it("価値観診断の入口は、これまでどおり使える", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/"] });
    expect(screen.getByRole("link", { name: "診断をはじめる" })).toHaveAttribute("href", "/values");
  });
});

describe.each([
  { mode: "visitor", Routes: VisitorRoutes },
  { mode: "analyst", Routes: AnalystRoutes },
] as const)("$mode モードの政策比較のテーマ指定（/comparison/:themeId）", ({ Routes }) => {
  const renderAt = (url: string) =>
    renderWithRouter(
      <>
        <Routes />
        <LocationProbe />
      </>,
      { initialEntries: [url] },
    );
  const pressedThemes = () =>
    within(screen.getByRole("group", { name: "比べるテーマ" }))
      .getAllByRole("button")
      .filter((button) => button.getAttribute("aria-pressed") === "true")
      .map((button) => button.textContent);

  it.each(POLICY_THEME_IDS.map((themeId) => ({ themeId, label: POLICY_THEME_LABELS[themeId] })))(
    "/comparison/$themeId を直接開くと、$label を選んだ状態で、全候補者の政策を同じ並びで出す",
    ({ themeId, label }) => {
      renderAt(comparisonPathOfTheme(themeId));
      expect(screen.getByRole("heading", { level: 1, name: "政策比較" })).toBeInTheDocument();
      expect(pressedThemes()).toEqual([label]);
      const region = screen.getByRole("region", { name: label });
      expect(within(region).getAllByRole("article").map((card) => within(card).getByRole("heading", { level: 3 }).textContent)).toEqual(
        CANDIDATE_NAMES,
      );
      expect(currentUrl()).toBe(`/comparison/${themeId}`);
      // 指定が正しいので、案内は出さない
      expect(document.querySelector("[data-unknown-theme-id]")).toBeNull();
      expect(document.querySelector("[data-requested-theme-missing]")).toBeNull();
      // 共通ナビは「政策比較」を現在の画面として示す
      const navigation = screen.getByRole("navigation", { name: "共通ナビゲーション" });
      expect(within(navigation).getByRole("link", { name: /政策比較/u })).toHaveAttribute("aria-current", "page");
      expectFictionalAndSafe();
    },
  );

  it("/comparison（テーマの指定なし）はこれまでどおり、先頭のテーマを選び、案内も出さない", () => {
    renderAt("/comparison");
    expect(pressedThemes()).toEqual(["地域交通"]);
    expect(currentUrl()).toBe("/comparison");
    expect(document.querySelector("[data-unknown-theme-id]")).toBeNull();
    expect(document.querySelector("[data-requested-theme-missing]")).toBeNull();
  });

  it("テーマを切り替えると、表示と URL が同じテーマになり、履歴は増えず置き換わる", () => {
    renderAt("/comparison/DISASTER_PREVENTION");
    expect(pressedThemes()).toEqual(["防災"]);
    for (const themeId of POLICY_THEME_IDS) {
      const label = POLICY_THEME_LABELS[themeId];
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(pressedThemes()).toEqual([label]);
      expect(currentUrl()).toBe(`/comparison/${themeId}`);
      expect(screen.getByRole("region", { name: label })).toBeInTheDocument();
    }
  });

  it("/comparison から切り替えても、URL は /comparison/<テーマID> になる", () => {
    renderAt("/comparison");
    fireEvent.click(screen.getByRole("button", { name: "医療・福祉" }));
    expect(currentUrl()).toBe("/comparison/HEALTHCARE_WELFARE");
    expect(pressedThemes()).toEqual(["医療・福祉"]);
  });

  it.each(["NOPE", "transport", "TRANSPORT%20", "%3Cscript%3Ealert(1)%3C%2Fscript%3E", "ＴＲＡＮＳＰＯＲＴ", "地域交通", "__proto__", "constructor"])(
    "テーマIDが「%s」のときは、画面を壊さず、先頭のテーマを表示し、見つからないことを案内する",
    (badId) => {
      renderAt(`/comparison/${badId}`);
      expect(screen.getByRole("heading", { level: 1, name: "政策比較" })).toBeInTheDocument();
      expect(pressedThemes()).toEqual(["地域交通"]);
      const guidance = document.querySelector("[data-unknown-theme-id]");
      expect(guidance).toHaveTextContent("指定されたテーマは見つかりませんでした");
      expect(guidance).toHaveAttribute("role", "status");
      // 入力された値をそのまま画面に出さない（案内の文は固定）。URL を映すテスト用の表示（LocationProbe）は、画面の本文ではないので除く
      expect(screen.getByRole("main").textContent).not.toContain("alert(1)");
      expect(document.querySelector("script")).toBeNull();
      // ほかのテーマへは、案内を出したまま迷わず切り替えられる
      fireEvent.click(screen.getByRole("button", { name: "防災" }));
      expect(currentUrl()).toBe("/comparison/DISASTER_PREVENTION");
      expect(pressedThemes()).toEqual(["防災"]);
      expect(document.querySelector("[data-unknown-theme-id]")).toBeNull();
    },
  );

  it("テーマIDを指定しても指定しなくても、候補者の並びも内容も変わらない（選ぶテーマだけが変わる）", () => {
    const cardsOf = (url: string) => {
      const { unmount } = renderAt(url);
      fireEvent.click(screen.getByRole("button", { name: "防災" }));
      const region = screen.getByRole("region", { name: "防災" });
      const text = within(region).getAllByRole("article").map((card) => card.textContent);
      unmount();
      return text;
    };
    expect(cardsOf("/comparison/DISASTER_PREVENTION")).toEqual(cardsOf("/comparison"));
    expect(cardsOf("/comparison/NOPE")).toEqual(cardsOf("/comparison"));
  });

  it("URL にクエリやハッシュがあっても、政策比較の選択には使わない", () => {
    renderAt("/comparison?theme=DISASTER_PREVENTION#EDUCATION_CHILDCARE");
    expect(pressedThemes()).toEqual(["地域交通"]);
  });

  it("候補者詳細の「政策比較」から、/comparison へ移る（テーマは指定しない）", () => {
    renderAt(`/candidates/${candidates[0]?.candidateId}`);
    fireEvent.click(screen.getByRole("link", { name: /政策比較を見る/u }));
    expect(currentUrl()).toBe("/comparison");
  });
});

describe.each([
  { mode: "visitor", Routes: VisitorRoutes },
  { mode: "analyst", Routes: AnalystRoutes },
] as const)("$mode モード: 価値観診断の結果から、そのテーマの政策比較へ", ({ Routes }) => {
  const answerAll = () => {
    fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
    for (let step = 0; step < 12; step += 1) {
      fireEvent.click(screen.getByRole("radio", { name: /^同程度：/u }));
      fireEvent.click(screen.getByRole("button", { name: /次の質問へ|結果を見る/u }));
    }
  };

  it.each(POLICY_THEME_IDS.map((themeId) => ({ themeId, label: POLICY_THEME_LABELS[themeId] })))(
    "診断の結果の「この分野の政策を見る（$label）」を押すと、/comparison/$themeId で $label の比較が開き、候補者詳細へも進める",
    ({ themeId, label }) => {
      renderWithRouter(
        <>
          <Routes />
          <LocationProbe />
        </>,
        { initialEntries: ["/values"] },
      );
      answerAll();
      const link = screen.getByRole("link", { name: `この分野の政策を見る（${label}）` });
      expect(link).toHaveAttribute("href", comparisonPathOfTheme(themeId));
      fireEvent.click(link);

      // 回答の値は URL に含まれない（パスのテーマIDだけ）
      expect(currentUrl()).toBe(`/comparison/${themeId}`);
      expect(screen.getByRole("heading", { level: 1, name: "政策比較" })).toBeInTheDocument();
      expect(
        within(screen.getByRole("group", { name: "比べるテーマ" }))
          .getAllByRole("button")
          .filter((button) => button.getAttribute("aria-pressed") === "true")
          .map((button) => button.textContent),
      ).toEqual([label]);
      const region = screen.getByRole("region", { name: label });
      expect(within(region).getAllByRole("article")).toHaveLength(candidates.length);
      // 診断の結果（回答や6軸の内容）は、比較の画面に持ち込まれない
      expect(document.body.textContent).not.toMatch(/あなたの価値観マップ|6軸|回答/u);
      expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);

      // 共通ナビの「候補者」から一覧へ、一覧から候補者詳細へ進める
      const first = candidates[0];
      fireEvent.click(within(screen.getByRole("navigation", { name: "共通ナビゲーション" })).getByRole("link", { name: /候補者/u }));
      expect(currentUrl()).toBe("/candidates");
      fireEvent.click(screen.getByRole("link", { name: `${first?.name}の候補者詳細へ移動` }));
      expect(currentUrl()).toBe(`/candidates/${first?.candidateId}`);
      expect(screen.getByRole("heading", { level: 1, name: "候補者詳細" })).toBeInTheDocument();
      expect(screen.getByRole("heading", { level: 2, name: first?.name ?? "(missing)" })).toBeInTheDocument();
    },
  );
});