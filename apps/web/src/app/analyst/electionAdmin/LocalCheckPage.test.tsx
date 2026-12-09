// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { syntheticElectionRealExport } from "../../../../../../tests/harness/election-real/webExport.js";
import { parseElectionRealData } from "../../../data/local/electionRealParse.js";
import { createLocalElection } from "../../public/localElectionScreens.js";
import { LocalCheckView } from "./LocalCheckPage.js";

/*
 * ローカル確認画面: 架空の書き出しデータ（手入力の値を1つ含む）で、選挙の画面がこの画面の中に出ること、
 * 手入力の値が公式資料の値と区別されること、画面の中のリンクで通常の画面へ移らないことを確かめる。
 */

type Json = Record<string, unknown>;

function exportWithManualTurnout(): Json {
  const data = syntheticElectionRealExport();
  const materials = data["materials"] as Json[];
  const facts = data["facts"] as Json[];
  const manualSource = {
    ...materials[2],
    adoptionDecision: "EXCLUDED",
    issuer: "テスト用の手入力の発行元",
    sourceId: "manual-1",
    textLayer: "MANUAL",
    title: "テスト用の手入力の出典",
    usage: { checkedAt: "2099-04-12", evidence: "手入力の出典です", status: "UNKNOWN" },
  };
  const manualFact = {
    ...facts.find((fact) => fact["kind"] === "turnout-percent"),
    checks: ["管理画面の入力検査"],
    factId: "manual-1.turnout-percent",
    locator: { kind: "manual-entry" },
    quote: "41.00%",
    sourceId: "manual-1",
    valueNumber: 41,
    valueText: "41.00%",
  };
  const counts = data["counts"] as Json;
  return {
    ...data,
    counts: { ...counts, facts: facts.length + 1, materials: materials.length + 1, pendingFacts: Number(counts["pendingFacts"]) + 1 },
    facts: [manualFact, ...facts],
    materials: [...materials, manualSource],
  };
}

function LocationProbe() {
  return <p data-testid="location">{useLocation().pathname}</p>;
}

function renderCheck(data: Json | null) {
  const parsed = data === null ? null : parseElectionRealData(data);
  const localElection = parsed?.ok === true ? createLocalElection(parsed.data) : null;
  return render(
    <MemoryRouter initialEntries={["/analyst/local-check"]}>
      <LocalCheckView localElection={localElection} />
      <LocationProbe />
    </MemoryRouter>,
  );
}

beforeAll(() => {
  window.scrollTo = () => undefined;
});

afterEach(() => {
  cleanup();
});

describe("ローカル確認画面", () => {
  it("保存した内容の選挙日程を出し、手入力の値に「手入力」と出す", () => {
    renderCheck(exportWithManualTurnout());

    expect(screen.getByRole("heading", { level: 1, name: "ローカル確認画面" })).toBeDefined();
    const view = document.querySelector("[data-local-check-view='schedule']") as HTMLElement;
    const manual = view.querySelector("[data-fact-id='manual-1.turnout-percent']") as HTMLElement;
    expect(within(manual).getByText("41.00%")).toBeDefined();
    expect(within(manual).getByText("手入力")).toBeDefined();
    // 公式資料から読み取った値には「手入力」と出さない
    const official = view.querySelector("[data-fact-id='test-turnout.electorate']") as HTMLElement;
    expect(within(official).queryByText("手入力")).toBeNull();
    // 手入力を含むときは、公式資料だけから取り込んだという説明を出さない
    expect(view.textContent).toContain("手入力した値（「手入力」と表示）を含む");
    expect(view.textContent).not.toContain("愛媛県選挙管理委員会が公表した資料から取り込んだ");
  });

  it("画面の中のリンクは、この画面の中で切り替え、通常の画面へは移らない", () => {
    renderCheck(exportWithManualTurnout());

    fireEvent.click(screen.getByRole("button", { name: "候補者一覧" }));
    fireEvent.click(screen.getByRole("link", { name: "テスト 二郎の候補者詳細へ移動" }));

    expect(document.querySelector("[data-local-check-view='candidate']")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "テスト 二郎" })).toBeDefined();
    expect(screen.getByTestId("location").textContent).toBe("/analyst/local-check");
  });

  it("資料の一覧で、手入力の出典を公式資料と区別する", () => {
    renderCheck(exportWithManualTurnout());

    fireEvent.click(screen.getByRole("button", { name: "資料と確認の状況" }));

    const card = document.querySelector("[data-material-id='manual-1']") as HTMLElement;
    expect(within(card).getByText("手入力の出典")).toBeDefined();
    expect(card.textContent).toContain("出典のURL（手入力）");
    expect(document.querySelector("[data-material-id='test-count']")?.textContent).not.toContain("手入力");
  });

  it("確認用のデータがないときは、その旨だけを出す", () => {
    renderCheck(null);

    expect(screen.getByRole("heading", { level: 2, name: "確認用のデータがありません" })).toBeDefined();
  });
});
