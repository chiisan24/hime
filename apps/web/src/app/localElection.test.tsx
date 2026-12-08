// @vitest-environment jsdom

import { fireEvent, screen, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { SYNTHETIC_CANDIDATE_NAMES } from "../../../../tests/harness/election-real/webExport.js";
import { renderWithRouter } from "../../../../tests/harness/react-renderer.js";
import {
  getActiveLocalElection,
  getActivePastElection,
  getElectionDataSource,
  isElectionPageAvailable,
  listActiveCandidates,
} from "../services/electionData.js";
import { AppRoutes as AnalystRoutes } from "./analyst/routes.js";
import { AppRoutes as VisitorRoutes } from "./visitor/routes.js";

/*
 * ローカル検証用の実データ（設定 LOCAL_REAL）の画面を、架空の書き出しデータで確認する。
 * 実データの画面は、分析者モードのビルドだけに含まれる（#local-election）。ここでは、そのビルドと同じ組み合わせ
 * （#local-election が、書き出しデータから作った画面）にして、画面の動きを確認する。
 * 公開ビルドに実データが入らないことは config/buildBoundary.test.ts と check:build-boundary で確認する。
 */
vi.mock("../data/electionDataSource.js", () => ({ ELECTION_DATA_SOURCE: "LOCAL_REAL" }));
vi.mock("#local-election", async () => {
  const { parseElectionRealData } = await import("../data/local/electionRealParse.js");
  const { createLocalElection } = await import("./public/localElectionScreens.js");
  const { syntheticElectionRealExport: synthetic } = await import(
    "../../../../tests/harness/election-real/webExport.js"
  );
  const parsed = parseElectionRealData(synthetic());
  if (!parsed.ok) {
    throw new Error(parsed.errors.join("\n"));
  }
  return { LOCAL_ELECTION: createLocalElection(parsed.data) };
});

const PAST_ELECTION_DATA = /2022|令和4年|第20回|中村|林紀子|nakamura|hayashi|過去選挙/iu;
/** 評価・推薦・順位付け・当選の表示。実データの画面には出さない */
const FORBIDDEN = /一致率|ランキング|おすすめ|推薦|推奨|[0-9０-９]+位|当選|落選|最多|圧勝/u;
/** 政策比較の見出しの説明にある、推薦などを「しない」と宣言する固定文。禁止の宣言であり、表示ではない */
const DECLARATION = "推薦・採点・ランキングはしません。";

function bodyTextWithoutDeclaration(): string {
  return (document.body.textContent ?? "").replaceAll(DECLARATION, "");
}

beforeAll(() => {
  window.scrollTo = () => undefined;
});

describe("設定 LOCAL_REAL（実データの画面を含むビルド）", () => {
  it("実データを使い、すべての選挙関連ページが表示できる", () => {
    expect(getElectionDataSource()).toBe("LOCAL_REAL");
    expect(getActiveLocalElection()).not.toBeNull();
    expect(getActivePastElection()).toBeNull();
    expect(listActiveCandidates().map((candidate) => candidate.name)).toEqual([...SYNTHETIC_CANDIDATE_NAMES]);
    for (const page of ["schedule", "candidates", "comparison", "venue"] as const) {
      expect(isElectionPageAvailable(page)).toBe(true);
    }
  });

  it("共通の枠に、ローカル検証用であることと、データ種別、対象の選挙を出す", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/"] });

    expect(screen.getByText(/ローカル検証用の実データです。公開版には含まれません/u)).toBeInTheDocument();
    expect(document.querySelector("[data-kind]")).toHaveTextContent("公式資料の実データ・ローカル検証");
    expect(screen.getByRole("contentinfo")).toHaveTextContent("対象: 架空県知事選挙（テスト）");
  });

  it("価値観診断の画面には、実データの表示を出さない", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/values"] });

    expect(screen.queryByText(/ローカル検証用の実データです/u)).not.toBeInTheDocument();
    expect(screen.queryByRole("contentinfo")).not.toBeInTheDocument();
    expect(document.querySelectorAll("[data-kind]")).toHaveLength(0);
  });

  it("ホームは、実データの入口（候補者ごとを含む）と、承認の件数、政策のNOT_READYを出す", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/"] });

    const menu = screen.getByRole("region", { name: "会場閲覧のP0画面" });
    expect(within(menu).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual([
      "/schedule",
      "/candidates",
      "/candidates/test-a",
      "/candidates/test-b",
      "/candidates/test-c",
      "/comparison",
      "/venue",
    ]);
    expect(within(menu).queryByText("開発中")).not.toBeInTheDocument();
    expect(within(menu).getByText("準備中")).toBeInTheDocument();

    const summary = screen.getByRole("region", { name: "選挙情報" });
    expect(summary).toHaveTextContent("架空県知事選挙（テスト）");
    expect(summary).toHaveTextContent("2099年4月5日");
    expect(summary).toHaveTextContent("取り込んだ事実 17 件のうち、承認済み 7 件、未承認 10 件");
    expect(screen.getByRole("heading", { level: 2, name: "政策の情報は準備中です" })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(PAST_ELECTION_DATA);
    expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);
  });

  it("選挙日程は、値ごとに承認の状態と、利用条件が未確認であることを出し、根拠を開いて確認できる", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/schedule"] });

    expect(screen.getByRole("heading", { level: 1, name: "選挙日程" })).toBeInTheDocument();
    const electionDay = document.querySelector("[data-fact-id='test-schedule.election-date']");
    expect(electionDay).not.toBeNull();
    expect(electionDay).toHaveAttribute("data-review-status", "PENDING");
    expect(electionDay).toHaveTextContent("2099年4月5日");
    expect(electionDay).toHaveTextContent("未承認");
    expect(electionDay).toHaveTextContent("利用条件 未確認");

    // 利用条件が確認済みで、承認済みの値には、承認済みと出し、利用条件の未確認は出さない
    const valid = document.querySelector("[data-fact-id='test-count.valid-votes']");
    expect(valid).toHaveAttribute("data-review-status", "APPROVED");
    expect(valid).toHaveTextContent("承認済み");
    expect(valid).not.toHaveTextContent("利用条件 未確認");

    // 根拠（出典・該当箇所・原文・機械による確認・備考）
    const turnout = document.querySelector("[data-fact-id='test-turnout.turnout-percent']");
    expect(turnout).toHaveTextContent("40.00%");
    fireEvent.click(within(turnout as HTMLElement).getByText("根拠を見る"));
    expect(turnout).toHaveTextContent("テスト用の投票率の表（架空県選挙管理委員会）");
    expect(turnout).toHaveTextContent("PDF 1ページ");
    expect(turnout).toHaveTextContent("「テスト資料の原文 40.00%」");
    expect(turnout).toHaveTextContent("テスト用の備考です。");

    // 取り込んでいない項目は、推測で補わず、取り込んでいないと出す
    expect(screen.getByText(/投票時間、期日前投票の期間、投票所の公式情報は、取り込んでいません/u)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(PAST_ELECTION_DATA);
    expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);
  });

  it("候補者一覧は、資料の並びのまま出し、得票数の順に並べ替えず、順位・当選を出さない", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/candidates"] });

    const cards = document.querySelectorAll("[data-candidate-card='true']");
    expect([...cards].map((card) => card.querySelector("h3")?.textContent)).toEqual([...SYNTHETIC_CANDIDATE_NAMES]);
    // 並び（一郎、二郎、三郎）は、得票数の多い順（二郎、三郎、一郎）ではない
    expect(cards[0]).toHaveTextContent("2,100票");
    expect(cards[1]).toHaveTextContent("9,300票");
    expect(cards[2]).toHaveTextContent("4,500票");
    for (const card of cards) {
      expect(card).toHaveTextContent("承認済み");
    }
    expect(screen.getByText(/得票数の順ではなく、優劣を表すものではありません/u)).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "政策資料は表示できません" })).toBeInTheDocument();
    expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);
  });

  it("候補者詳細は、同じ項目で出し、政策は表示しない。存在しないIDは案内を出す", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/candidates/test-b"] });

    expect(screen.getByRole("heading", { level: 2, name: "テスト 二郎" })).toBeInTheDocument();
    expect(screen.getByText("テスト 二郎、テスト二郎")).toBeInTheDocument();
    expect(document.querySelector("[data-fact-id='test-count.candidate-votes.test-b']")).toHaveTextContent("9,300票");
    expect(screen.getByRole("heading", { level: 2, name: "政策の情報は表示できません" })).toBeInTheDocument();
    expect(screen.getByText(/本文は画像のため、文字を読み取れていません/u)).toBeInTheDocument();
    expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);
  });

  it("存在しない候補者IDは、案内を出す", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/candidates/hayashi-noriko"] });

    expect(screen.getByText(/この候補者IDに対応する候補者はいません/u)).toBeInTheDocument();
    expect(document.querySelectorAll("[data-fact-id]")).toHaveLength(0);
  });

  it("政策比較は、NOT_READYとその理由を出し、政策の要約や比較表を出さない", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/comparison"] });

    expect(screen.getByRole("heading", { level: 2, name: "政策比較は表示できません" })).toBeInTheDocument();
    const reasons = document.querySelector("[data-policy-reasons='true']");
    expect(reasons).toHaveTextContent("BULLETIN_BODY_NOT_IN_TEXT_LAYER");
    expect(reasons).toHaveTextContent("BULLETIN_USAGE_NOT_CONFIRMED");
    expect(document.querySelectorAll("[data-comparison-candidate='true']")).toHaveLength(3);
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "比べるテーマ" })).not.toBeInTheDocument();
    expect(bodyTextWithoutDeclaration()).not.toMatch(FORBIDDEN);
  });

  it("会場閲覧は、取り込んだ資料と利用条件・採用の状況、取り込みの件数を出す", () => {
    renderWithRouter(<VisitorRoutes />, { initialEntries: ["/venue"] });

    expect(screen.getByRole("heading", { level: 1, name: "会場閲覧" })).toBeInTheDocument();
    const region = screen.getByRole("region", { name: "取り込みの状況" });
    expect(region).toHaveTextContent("4 件（利用条件が確認済み 1 件）");
    expect(region).toHaveTextContent("承認済み7 件");
    expect(region).toHaveTextContent("未承認10 件");

    const materials = document.querySelectorAll("[data-material-id]");
    expect(materials).toHaveLength(4);
    const schedule = document.querySelector("[data-material-id='test-schedule']");
    expect(schedule).toHaveTextContent("利用条件 未確認");
    expect(schedule).toHaveTextContent("候補として管理");
    const count = document.querySelector("[data-material-id='test-count']");
    expect(count).toHaveTextContent("利用条件 確認済み");
    expect(count).toHaveTextContent("正式採用");
    expect(document.querySelector("[data-material-id='test-bulletin']")).toHaveTextContent(
      "本文は画像で、文字を読み取れていません",
    );
  });

  it("分析者向けの画面でも、同じ実データの画面を表示する", () => {
    renderWithRouter(<AnalystRoutes />, { initialEntries: ["/candidates"] });

    expect(document.querySelectorAll("[data-candidate-card='true']")).toHaveLength(3);
    expect(document.querySelector("[data-kind]")).toHaveTextContent("公式資料の実データ・ローカル検証");
  });
});
