// @vitest-environment jsdom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import "../../../../../../tests/harness/react-renderer.js";
import { QuestionBasisNote, RegionalEvidencePanel } from "../components/RegionalEvidence.js";
import { DRAFT_REGIONAL_DILEMMAS, REGIONAL_DRAFT_QUESTION_SET } from "../drafts/regionalDilemmas.draft.js";
import { FICTIONAL_SCENE_LABEL, LOCAL_REGIONAL_EVIDENCE_URL, parseRegionalEvidence, REGIONAL_EVIDENCE_EXPORT_COMMAND } from "../regionalEvidence.js";
import type { UiEvidenceFact, UiEvidenceIssue, UiRegionalEvidence } from "../regionalEvidence.js";
import { ValuesDiagnosisV2 } from "../ValuesDiagnosisV2.js";
import { loadLocalEvidence, RegionalEvidencePreview } from "./RegionalEvidencePreview.js";
import type { EvidenceLoadResult } from "./RegionalEvidencePreview.js";

/*
 * ローカル専用のプレビューの #regional-evidence（下書き12問に実データの根拠をつないだ試作）の確認。中身は架空（実データではない）。
 * - 質問画面: テーマの根拠（公式データのある分野か、仮想的な判断場面か）を出し、数値と事実の文は出さない。
 * - 結果画面: 回答から計算したレーダーの下に、テーマごとの事実（人の確認の状態つき）とAIの候補（AIの提案と明記）を出す。
 */

const FACT: UiEvidenceFact = {
  factId: "fact-hospitals",
  sentence: "架空市の病院の数は、2025年に37施設です。",
  amount: 37,
  unit: "施設",
  area: "架空市",
  surveyDate: 2025,
  verified: false,
  source: { title: "架空の医療施設調査", publisher: "架空省", url: "https://example.org/medical" },
};

const ISSUE: UiEvidenceIssue = {
  draftId: "a".repeat(64),
  status: "PENDING",
  humanEdited: false,
  title: "病院までの距離",
  statement: "架空市では、病院までの移動に時間がかかる地域がある可能性があります。",
  factSummary: [FACT.sentence],
  basisFactIds: [FACT.factId],
  notDeterminable: ["地域ごとの移動時間は、この資料からは判断できません。"],
  additionalChecks: ["地域ごとの病院までの距離を確かめる必要があります。"],
  decisionScenes: ["通院の手段を選ぶ場面"],
  modelId: "jp.anthropic.claude-haiku-5-5",
  generatedAt: "2026-12-08T01:00:00.000Z",
};

function evidenceOf(healthcare: Readonly<{ facts?: readonly UiEvidenceFact[]; issues?: readonly UiEvidenceIssue[] }> = {}): UiRegionalEvidence {
  return {
    generatedAt: "2026-12-08T01:00:00.000Z",
    themes: [
      { themeId: "TRANSPORT", facts: [], issues: [] },
      { themeId: "HEALTHCARE_WELFARE", facts: healthcare.facts ?? [FACT], issues: healthcare.issues ?? [ISSUE] },
    ],
  };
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

afterEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe("質問画面のテーマの根拠（QuestionBasisNote）", () => {
  it("公式データのない分野は、仮想的な判断場面と書く", () => {
    const { container } = render(<QuestionBasisNote basis={{ kind: "FICTIONAL" }} />);
    expect(container.querySelector("[data-question-basis='FICTIONAL']")).toHaveTextContent(FICTIONAL_SCENE_LABEL);
  });

  it("公式データのある分野は、事実の件数と人の確認前の件数だけを書き、数値と事実の文は出さない", () => {
    const { container } = render(<QuestionBasisNote basis={{ kind: "OFFICIAL", facts: [FACT], issues: [ISSUE] }} />);
    const note = container.querySelector("[data-question-basis='OFFICIAL']");
    expect(note).toHaveTextContent("公式データのある分野");
    expect(note).toHaveTextContent("統計の事実 1件。うち1件は人の確認前");
    expect(note).toHaveTextContent("質問の場面は統計から作ったものではありません");
    expect(note?.textContent ?? "").not.toContain("37");
    expect(note?.textContent ?? "").not.toContain(FACT.sentence);
    expect(note?.textContent ?? "").not.toContain(ISSUE.title);
  });
});

describe("結果画面の根拠（RegionalEvidencePanel）", () => {
  it("テーマを質問の順に並べ、公式データのない5テーマを仮想的な判断場面と書く", () => {
    const { container } = render(<RegionalEvidencePanel evidence={evidenceOf()} questions={DRAFT_REGIONAL_DILEMMAS} />);
    expect(screen.getByRole("heading", { level: 2, name: "この診断の根拠（ローカルでの確認用）" })).toBeInTheDocument();
    const themes = Array.from(container.querySelectorAll<HTMLElement>("[data-evidence-theme]"));
    expect(themes.map((item) => item.dataset.evidenceTheme)).toEqual(["FICTIONAL", "FICTIONAL", "FICTIONAL", "FICTIONAL", "FICTIONAL", "OFFICIAL"]);
    expect(themes.map((item) => within(item).getByRole("heading", { level: 3 }).textContent)).toEqual([
      "人口減少・地域活性化（問1〜問2）",
      "防災（問3〜問4）",
      "教育・子育て（問5〜問6）",
      "地域交通（問7〜問8）",
      "地域経済・雇用（問9〜問10）",
      "医療・福祉（問11〜問12）",
    ]);
    for (const item of themes.slice(0, 5)) {
      expect(item).toHaveTextContent(FICTIONAL_SCENE_LABEL);
    }
  });

  it("事実は人の確認の状態と出典つきで、AIの候補は提案（事実ではない）と人の確認の状態つきで出す", () => {
    const { container } = render(<RegionalEvidencePanel evidence={evidenceOf()} questions={DRAFT_REGIONAL_DILEMMAS} />);
    const fact = container.querySelector<HTMLElement>("[data-evidence-fact='fact-hospitals']");
    if (fact === null) {
      throw new Error("the fact was expected");
    }
    expect(fact).toHaveTextContent("人の確認前");
    expect(fact).toHaveTextContent("架空市・2025・37施設");
    expect(fact).toHaveTextContent(FACT.sentence);
    expect(within(fact).getByRole("link", { name: /架空の医療施設調査（架空省）/u })).toHaveAttribute("href", "https://example.org/medical");

    const issue = container.querySelector<HTMLElement>("[data-evidence-issue='PENDING']");
    if (issue === null) {
      throw new Error("the candidate was expected");
    }
    expect(issue).toHaveTextContent("AIの提案（事実ではありません）");
    expect(issue).toHaveTextContent("人の確認前");
    expect(issue).toHaveTextContent(`仮説: ${ISSUE.statement}`);
    expect(issue).toHaveTextContent(ISSUE.notDeterminable[0] ?? "");
    expect(issue).toHaveTextContent(ISSUE.additionalChecks[0] ?? "");
  });

  it("人が採用した候補は、採用と公開が未決定であることを出し、人が確かめた事実は確認済みと出す", () => {
    const evidence = evidenceOf({ facts: [{ ...FACT, verified: true }], issues: [{ ...ISSUE, status: "ADOPTED", humanEdited: true }] });
    const { container } = render(<RegionalEvidencePanel evidence={evidence} questions={DRAFT_REGIONAL_DILEMMAS} />);
    expect(container.querySelector("[data-evidence-fact='fact-hospitals']")).toHaveTextContent("人の確認済み");
    expect(container.querySelector("[data-evidence-issue='ADOPTED']")).toHaveTextContent("人が採用（人が修正）・公開は未決定");
  });

  it("候補のない公式データの分野は、候補がまだないと書く", () => {
    const { container } = render(<RegionalEvidencePanel evidence={evidenceOf({ issues: [] })} questions={DRAFT_REGIONAL_DILEMMAS} />);
    expect(container.querySelector("[data-evidence-theme='OFFICIAL']")).toHaveTextContent("候補はまだありません");
  });
});

const LOADED = (): Promise<EvidenceLoadResult> => Promise.resolve({ kind: "LOADED", evidence: evidenceOf() });
const MISSING = (): Promise<EvidenceLoadResult> => Promise.resolve({ kind: "MISSING" });
const INVALID = (): Promise<EvidenceLoadResult> => Promise.resolve({ kind: "INVALID" });

describe("プレビューの #regional-evidence（RegionalEvidencePreview）", () => {
  it("下書き12問で診断を通し、質問画面にテーマの根拠を、結果画面のレーダーの下に根拠の一覧を出す", async () => {
    const { container } = render(<RegionalEvidencePreview load={LOADED} questionSet={REGIONAL_DRAFT_QUESTION_SET} />);
    expect(await screen.findByText(/公式データのある分野の質問は2問、仮想的な判断場面の質問は10/u)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
    DRAFT_REGIONAL_DILEMMAS.forEach((question, index) => {
      const basis = container.querySelector<HTMLElement>("[data-question-basis]");
      expect(basis?.dataset.questionBasis, question.questionId).toBe(question.themeId === "HEALTHCARE_WELFARE" ? "OFFICIAL" : "FICTIONAL");
      expect(screen.getByText(/12問中/u)).toHaveTextContent(`12問中 ${index + 1}問目`);
      fireEvent.click(screen.getByRole("radio", { name: /^同程度：/u }));
      fireEvent.click(screen.getByRole("button", { name: /次の質問へ|結果を見る/u }));
    });

    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("あなたの価値観マップ");
    expect(container.querySelector("figure[data-radar-mode='analysis']")).not.toBeNull();
    const extra = container.querySelector<HTMLElement>("[data-result-extra='true']");
    expect(extra).not.toBeNull();
    expect(within(extra as HTMLElement).getByRole("heading", { level: 2, name: "この診断の根拠（ローカルでの確認用）" })).toBeInTheDocument();
    // 根拠の一覧は、レーダーより後ろ（下）に出る
    const radar = container.querySelector("figure[data-radar-mode='analysis']");
    expect(radar !== null && extra !== null && (radar.compareDocumentPosition(extra) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0).toBe(true);
  });

  it("公開の画面と同じく質問の補足を渡さないと、質問画面に何も足さない", () => {
    const { container } = render(<ValuesDiagnosisV2 questionSet={REGIONAL_DRAFT_QUESTION_SET} />);
    fireEvent.click(screen.getByRole("button", { name: /診断をはじめる/u }));
    expect(screen.getByText(/12問中/u)).toHaveTextContent("12問中 1問目");
    expect(container.querySelector("[data-question-extra]")).toBeNull();
    expect(container.querySelector("[data-question-basis]")).toBeNull();
  });

  it("根拠のファイルがないとき、読めないときは、作り方を案内し、診断を出さない", async () => {
    const missing = render(<RegionalEvidencePreview load={MISSING} questionSet={REGIONAL_DRAFT_QUESTION_SET} />);
    expect(await screen.findByText(/地域の根拠のファイルがまだありません/u)).toHaveTextContent(REGIONAL_EVIDENCE_EXPORT_COMMAND);
    expect(screen.queryByRole("button", { name: /診断をはじめる/u })).toBeNull();
    missing.unmount();

    render(<RegionalEvidencePreview load={INVALID} questionSet={REGIONAL_DRAFT_QUESTION_SET} />);
    expect(await screen.findByText(/地域の根拠のファイルを読めませんでした/u)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /診断をはじめる/u })).toBeNull();
  });
});

type FakeResponse = Readonly<{ status: number; ok: boolean; json: () => Promise<unknown> }>;

function fetcherOf(response: FakeResponse | Error): { calls: string[]; fetcher: (url: string, init: RequestInit) => Promise<Response> } {
  const calls: string[] = [];
  return {
    calls,
    fetcher: (url) => {
      calls.push(url);
      return response instanceof Error ? Promise.reject(response) : Promise.resolve(response as unknown as Response);
    },
  };
}

describe("loadLocalEvidence", () => {
  const raw = {
    schemaVersion: 1,
    dataKind: "REAL_AI",
    generatedAt: "2026-12-08T01:00:00.000Z",
    themes: [{ themeId: "HEALTHCARE_WELFARE", facts: [FACT], issues: [ISSUE] }],
  };

  it("開発サーバーの決まった場所だけを読み、形の正しいファイルを読む", async () => {
    const { calls, fetcher } = fetcherOf({ status: 200, ok: true, json: () => Promise.resolve(raw) });
    expect(await loadLocalEvidence(fetcher)).toEqual({ kind: "LOADED", evidence: parseRegionalEvidence(raw) });
    expect(calls).toEqual([LOCAL_REGIONAL_EVIDENCE_URL]);
  });

  it("ないとき（404）は MISSING、ほかの失敗と形の違うファイルは INVALID", async () => {
    expect(await loadLocalEvidence(fetcherOf({ status: 404, ok: false, json: () => Promise.resolve({}) }).fetcher)).toEqual({ kind: "MISSING" });
    expect(await loadLocalEvidence(fetcherOf({ status: 500, ok: false, json: () => Promise.resolve({}) }).fetcher)).toEqual({ kind: "INVALID" });
    expect(await loadLocalEvidence(fetcherOf({ status: 200, ok: true, json: () => Promise.resolve({ ...raw, schemaVersion: 2 }) }).fetcher)).toEqual({ kind: "INVALID" });
    expect(await loadLocalEvidence(fetcherOf({ status: 200, ok: true, json: () => Promise.reject(new SyntaxError("not json")) }).fetcher)).toEqual({ kind: "INVALID" });
    expect(await loadLocalEvidence(fetcherOf(new Error("offline")).fetcher)).toEqual({ kind: "INVALID" });
  });
});
