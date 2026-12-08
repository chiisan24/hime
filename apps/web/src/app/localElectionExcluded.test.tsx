// @vitest-environment jsdom

import { screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { renderWithRouter } from "../../../../tests/harness/react-renderer.js";
import {
  getActiveLocalElection,
  getElectionDataSource,
  isElectionPageAvailable,
  listActiveCandidates,
} from "../services/electionData.js";
import { AppRoutes as VisitorRoutes } from "./visitor/routes.js";

/*
 * 利用者向けの公開ビルドと同じ組み合わせ（#local-election が、実データを含まない差し替えの
 * public/localElectionExcluded.ts）での表示を確認する。公開ビルドに実データが入らないことは
 * config/buildBoundary.test.ts でビルドの成果物を調べて確認し、ここでは画面の動きを確認する。
 * 設定を LOCAL_REAL に書き換えても、実データの画面と、共通の枠のローカル検証用の表示
 * （帯・データ種別・フッター）を出さず、モックデータ（未提供）の画面を表示する。
 */
vi.mock("../data/electionDataSource.js", () => ({ ELECTION_DATA_SOURCE: "LOCAL_REAL" }));
vi.mock("#local-election", () => import("./public/localElectionExcluded.js"));
// モックデータが未提供の状態にする。このファイルは「実データが入らないこと」を確かめるもの
vi.mock("../data/mock/electionMockData.js", () => ({ ELECTION_MOCK_DATA: {} }));

const LOCAL_REAL_DATA = /ローカル検証|公式資料の実データ|取り込んだ|承認済み|未承認|利用条件/u;
const ELECTION_PAGES = [
  { path: "/schedule", heading: "選挙日程" },
  { path: "/candidates", heading: "候補者一覧" },
  { path: "/candidates/test-a", heading: "候補者詳細" },
  { path: "/comparison", heading: "政策比較" },
  { path: "/venue", heading: "会場閲覧" },
] as const;

beforeAll(() => {
  window.scrollTo = () => undefined;
});

function expectNoLocalRealData() {
  expect(document.body.textContent).not.toMatch(LOCAL_REAL_DATA);
  expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
  expect(document.querySelectorAll("[data-kind]")).toHaveLength(0);
  expect(document.querySelectorAll("[data-fact-id]")).toHaveLength(0);
}

describe("実データを含まないビルドで、設定を LOCAL_REAL にしたとき", () => {
  it("実データは使えず、モックデータを使う", () => {
    expect(getActiveLocalElection()).toBeNull();
    expect(getElectionDataSource()).toBe("MOCK");
    expect(listActiveCandidates()).toEqual([]);
    expect(isElectionPageAvailable("schedule")).toBe(false);
  });

  it.each(ELECTION_PAGES)("$path は、モックデータが未設定の空状態を表示し、実データを表示しない", ({ path, heading }) => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: [path] });

    expect(screen.getByRole("heading", { level: 1, name: heading })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "表示できる情報はまだありません" })).toBeInTheDocument();
    expectNoLocalRealData();
  });

  it("ホームは、選挙関連の4つの入口に「開発中」と示し、実データの情報を出さない", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/"] });

    const menu = screen.getByRole("region", { name: "会場閲覧のP0画面" });
    expect(within(menu).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/schedule",
      "/candidates",
      "/comparison",
      "/venue",
    ]);
    expect(within(menu).getAllByText("開発中")).toHaveLength(4);
    expectNoLocalRealData();
  });
});
