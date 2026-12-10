// @vitest-environment jsdom

import { screen } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { renderWithRouter } from "../../../../tests/harness/react-renderer.js";
import { parseElectionRealData } from "../data/local/electionRealParse.js";
import type { ElectionRealData, RealFact } from "../data/local/electionRealTypes.js";
import { formatJapaneseDate } from "../services/dateLabel.js";
import { AppRoutes as AnalystRoutes } from "./analyst/routes.js";

/*
 * ローカルにある実データの書き出しファイル（data/real/election/export/election-real.json。Git 管理外）を、
 * 実際の読み込み経路（public/localElection.tsx）で読み込み、画面の値が書き出しファイルの値と一致することを確認する。
 * 書き出しファイルがない環境（CI など）では、このファイルのテストは実行されない（スキップ）。
 * 実データの値は、このテストに書かない。ファイルから読んだ値と、画面の値を比べる。
 */
vi.mock("../data/electionDataSource.js", () => ({ ELECTION_DATA_SOURCE: "LOCAL_REAL" }));
vi.mock("#local-election", () => import("./public/localElection.js"));

/** 書き出しファイルの本文（ファイルがなければ空）。画面の読み込みと同じ、ビルドツールの glob で読む */
const EXPORT_TEXTS = import.meta.glob<string>("../../../../data/real/election/export/election-real.json", {
  eager: true,
  import: "default",
  query: "?raw",
});
const EXPORT_TEXT: string | undefined = Object.values(EXPORT_TEXTS)[0];
const FORBIDDEN = /一致率|ランキング|おすすめ|推薦|推奨|[0-9０-９]+位|当選|落選|最多|圧勝/u;
const DECLARATION = "推薦・採点・ランキングはしません。";

beforeAll(() => {
  window.scrollTo = () => undefined;
});

function bodyText(): string {
  return (document.body.textContent ?? "").replaceAll(DECLARATION, "");
}

/** 画面に出る値の表記（日付は日本語の表記、数値は資料の表記に単位をつけたもの） */
function expectedValue(fact: RealFact): string {
  if (fact.valueDate !== null) {
    return formatJapaneseDate(fact.valueDate);
  }
  return fact.valueText;
}

describe.skipIf(EXPORT_TEXT === undefined)("実データの書き出しファイルがあるとき", () => {
  const raw: unknown = EXPORT_TEXT === undefined ? null : JSON.parse(EXPORT_TEXT);
  const parsed = parseElectionRealData(raw);
  const data: ElectionRealData | null = parsed.ok ? parsed.data : null;

  it("書き出しファイルは、画面側の検査に通る（形・参照・承認の条件）", () => {
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    expect(data?.policy.status).toBe("NOT_READY");
  });

  it("選挙日程と候補者の画面に、書き出しファイルの値が、承認の状態つきで出る", () => {
    expect(data).not.toBeNull();
    if (data === null) {
      return;
    }
    const shown = new Map<string, Element>();
    for (const path of ["/schedule", "/candidates"]) {
      const view = renderWithRouter(<AnalystRoutes />, { initialEntries: [path] });
      for (const element of document.querySelectorAll("[data-fact-id]")) {
        shown.set(element.getAttribute("data-fact-id") ?? "", element.cloneNode(true) as Element);
      }
      view.unmount();
    }

    // 画面に出るのは、項目ごとの最初の値（手入力の値があれば、その値が公式資料の値より先に並ぶ）
    const firstOfItem = data.facts.filter(
      (entry, index) =>
        data.facts.findIndex((other) => other.kind === entry.kind && other.candidateId === entry.candidateId) === index,
    );
    for (const fact of firstOfItem.filter((entry) => entry.kind !== "bulletin-notice")) {
      const element = shown.get(fact.factId);
      expect(element, `${fact.factId} が画面に出ていません`).toBeDefined();
      expect(element?.getAttribute("data-review-status")).toBe(fact.review.status);
      expect(element?.textContent).toContain(expectedValue(fact));
    }
  });

  it("候補者は、書き出しファイルの並びのまま出る。順位・当選・評価は出ず、政策は表示しない", () => {
    if (data === null) {
      return;
    }
    renderWithRouter(<AnalystRoutes />, { initialEntries: ["/candidates"] });

    const names = [...document.querySelectorAll("[data-candidate-card='true'] h3")].map((heading) => heading.textContent);
    expect(names).toEqual(data.candidates.map((candidate) => candidate.name));
    expect(bodyText()).not.toMatch(FORBIDDEN);
    expect(screen.getByRole("heading", { level: 2, name: "政策資料は表示できません" })).toBeInTheDocument();
  });

  it("会場閲覧は、取り込んだ資料のすべてを、利用条件と採用の状況つきで出す", () => {
    if (data === null) {
      return;
    }
    renderWithRouter(<AnalystRoutes />, { initialEntries: ["/venue"] });

    for (const material of data.materials) {
      const card = document.querySelector(`[data-material-id='${material.sourceId}']`);
      expect(card, `${material.sourceId} が画面に出ていません`).not.toBeNull();
      expect(card?.textContent).toContain(material.title);
      expect(card?.textContent).toContain(
        material.usage.status === "CONFIRMED" ? "利用条件 確認済み" : material.usage.status === "UNKNOWN" ? "利用条件 未確認" : "利用条件 制限あり",
      );
      expect(card?.textContent).toContain(material.adoptionDecision === "ADOPTED" ? "正式採用" : "候補として管理");
    }
  });

  it("政策比較は、NOT_READYの理由をすべて出し、比較表を出さない", () => {
    if (data === null) {
      return;
    }
    renderWithRouter(<AnalystRoutes />, { initialEntries: ["/comparison"] });

    const reasons = document.querySelector("[data-policy-reasons='true']");
    for (const reason of data.policy.reasons) {
      expect(reasons?.textContent).toContain(reason.code);
    }
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
