import { describe, expect, it } from "vitest";

import type { AdminElection, AdminManualElection } from "./adminApi.js";
import { decodeImportBytes, parseImportText, type ImportContext, type ImportResult } from "./importFile.js";
import { IMPORT_TEMPLATE, importTemplateText } from "./importTemplate.js";

/* 架空の選挙だけを使う。 */

const SAVED: AdminElection = {
  candidates: [
    { candidateId: "sample-a", name: "見本 一郎", nameForms: ["見本 一郎"] },
    { candidateId: "sample-b", name: "例示 花子", nameForms: ["例示 花子"] },
  ],
  electionDate: "2026-04-26",
  electionId: "sample-mayor-2026",
  name: "架空市長選挙（記入例）",
  status: "PAST",
};

const SAVED_MANUAL: AdminManualElection = {
  electionId: "sample-mayor-2026",
  entries: [{ candidateId: "sample-b", kind: "candidate-votes", note: null, sourceId: "manual-1", valueDate: null, valueNumber: 10 }],
  sources: [],
};

const EMPTY: ImportContext = { elections: [], manual: [], reservedElectionIds: new Set(["tracked-current"]) };

function issuesOf(result: ImportResult) {
  return result.ok ? [] : result.issues;
}

function fileWith(change: (election: Record<string, unknown>) => void): string {
  const data = JSON.parse(importTemplateText()) as { elections: Record<string, unknown>[] };
  const election = data.elections[0];
  if (election !== undefined) {
    change(election);
  }
  return JSON.stringify(data);
}

describe("取り込みファイルの検査", () => {
  it("記入例（テンプレート）は、そのまま取り込める", () => {
    const result = parseImportText(importTemplateText(), EMPTY);

    expect(issuesOf(result)).toEqual([]);
    if (!result.ok) {
      return;
    }
    const [imported] = result.elections;
    expect(imported?.update).toBe(false);
    expect(imported?.election).toMatchObject({
      electionDate: "2026-04-26",
      electionId: "election-2026-04-26",
      name: IMPORT_TEMPLATE.elections[0].name,
      status: "PAST",
    });
    expect(imported?.election.candidates.map((candidate) => candidate.candidateId)).toEqual(["candidate-1", "candidate-2"]);
    expect(imported?.manual?.sources.map((source) => source.sourceId)).toEqual(["manual-1", "manual-2", "manual-3"]);
    // 投票日の出典 + 告示日・任期満了日 + 投票情報11項目 + 得票数2人
    expect(imported?.manual?.entries).toHaveLength(16);
    expect(imported?.manual?.entries.find((entry) => entry.kind === "turnout-percent")).toEqual({
      candidateId: null,
      kind: "turnout-percent",
      note: null,
      sourceId: "manual-3",
      valueDate: null,
      valueNumber: 55,
    });
    expect(imported?.manual?.entries.find((entry) => entry.kind === "election-date")?.valueDate).toBe("2026-04-26");
  });

  it("以前の形式（選挙と候補者だけ）も取り込め、登録済みのIDのときはその選挙を更新する", () => {
    const old = JSON.stringify({
      elections: [{ ...SAVED, name: "架空市長選挙（修正）" }],
      schemaVersion: 1,
    });

    const result = parseImportText(old, { ...EMPTY, elections: [SAVED], manual: [SAVED_MANUAL] });

    expect(issuesOf(result)).toEqual([]);
    expect(result.ok && result.elections[0]).toMatchObject({ election: { electionId: "sample-mayor-2026" }, manual: null, update: true });
    expect(result.ok && result.notes[0]).toContain("保存済みの日程・投票情報・出典はそのまま使います");
  });

  it("IDを省略しても、同じ選挙名と投票日の登録済みの選挙を更新し、同じ氏名の候補者のIDを引き継ぐ", () => {
    const text = JSON.stringify({
      elections: [{ candidates: [{ name: "見本 一郎" }, { name: "新人 三郎" }], electionDate: SAVED.electionDate, name: SAVED.name, status: "PAST" }],
      schemaVersion: 1,
    });

    const result = parseImportText(text, { ...EMPTY, elections: [SAVED], manual: [SAVED_MANUAL] });

    expect(result.ok && result.elections[0]?.election.electionId).toBe("sample-mayor-2026");
    expect(result.ok && result.elections[0]?.election.candidates.map((candidate) => candidate.candidateId)).toEqual([
      "sample-a",
      "candidate-1",
    ]);
    // 例示 花子の得票数は、候補者がファイルにないので外れる（黙って消さずに知らせる）
    expect(result.ok && result.notes[0]).toContain("ファイルにない候補者の得票数（1件）は外れます");
  });

  it.each([
    ["候補者がない", (election: Record<string, unknown>) => delete election["candidates"], "必須の項目「candidates」"],
    ["候補者が配列でない", (election: Record<string, unknown>) => (election["candidates"] = { name: "見本 一郎" }), "配列（[ ]）ではなく"],
    [
      "nameForms が配列でない",
      (election: Record<string, unknown>) => (election["candidates"] = [{ name: "見本 一郎", nameForms: "見本 一郎" }]),
      "「nameForms」（資料上の氏名の書き方）が配列（[ ]）ではなく",
    ],
    ["status が CURRENT", (election: Record<string, unknown>) => (election["status"] = "CURRENT"), "CURRENT（現在の選挙）は使えません"],
    ["status が未知の値", (election: Record<string, unknown>) => (election["status"] = "FINISHED"), "「FINISHED」は使えません"],
    ["知らない項目がある", (election: Record<string, unknown>) => (election["memo"] = "x"), "使えない項目 「memo」"],
    ["投票日が実在しない", (election: Record<string, unknown>) => (election["electionDate"] = "2026-02-30"), "日付「2026-02-30」が正しくありません"],
    [
      "数値が文字列",
      (election: Record<string, unknown>) => (election["voting"] = { turnoutPercent: "55.5%" }),
      "投票率（turnoutPercent）が数値ではなく、文字列",
    ],
    [
      "出典の名前が sources にない",
      (election: Record<string, unknown>) => (election["voting"] = { voters: { value: 1, sourceId: "nothing" } }),
      "出典「nothing」が sources にありません",
    ],
    [
      "候補者IDが重なる",
      (election: Record<string, unknown>) => (election["candidates"] = [{ candidateId: "x", name: "A" }, { candidateId: "x", name: "B" }]),
      "候補者ID「x」が、ほかの候補者と同じです",
    ],
    ["現在の選挙のID", (election: Record<string, unknown>) => (election["electionId"] = "tracked-current"), "変更できない現在の選挙のID"],
  ])("%s ファイルは、例外を出さずに理由と直し方を返す", (_label, change, expected) => {
    const result = parseImportText(fileWith(change), EMPTY);

    expect(result.ok).toBe(false);
    const issue = issuesOf(result).find((entry) => entry.problem.includes(expected));
    expect(issue, JSON.stringify(issuesOf(result))).toBeDefined();
    expect(issue?.place).toContain("1件目の選挙");
    expect(issue?.fix.length).toBeGreaterThan(0);
  });

  it("最上位の知らない項目や、形式の版がないことも知らせる", () => {
    const result = parseImportText(JSON.stringify({ elections: [], extra: 1 }), EMPTY);

    expect(issuesOf(result).map((issue) => issue.problem).join("\n")).toMatch(/「extra」[\s\S]*schemaVersion[\s\S]*選挙が0件/u);
  });

  it("JSONの書き方の誤りは、行と文字の位置を知らせる", () => {
    const result = parseImportText('{\n  "schemaVersion": 1,\n  "elections": [\n}', EMPTY);

    expect(issuesOf(result)[0]?.problem).toMatch(/JSONの書き方に誤りがあります（4行目・1文字目のあたり）/u);
  });
});

describe("文字コードの検査", () => {
  it("UTF-8（BOMつきを含む）は読み込む", () => {
    const bytes = new TextEncoder().encode(`\uFEFF${importTemplateText()}`);

    expect(decodeImportBytes(bytes)).toEqual({ ok: true, text: importTemplateText() });
  });

  it("Shift_JIS で保存したファイルは取り込まない", () => {
    // 「選挙」を Shift_JIS で表したバイト列
    const bytes = new Uint8Array([0x7b, 0x22, 0x91, 0x49, 0x8b, 0x93, 0x22, 0x7d]);

    const result = decodeImportBytes(bytes);

    expect(result.ok ? "" : result.issues[0]?.problem).toContain("文字コードがUTF-8ではありません");
  });

  it.each([
    ["置き換え文字", '{"name": "見本\uFFFD一郎"}'],
    ["文字化けの文字", '{"name": "繝・せ繝・"}'],
  ])("%s を含むファイルは取り込まない", (_label, text) => {
    const result = decodeImportBytes(new TextEncoder().encode(text));

    expect(result.ok ? "" : result.issues[0]?.problem).toContain("文字化け");
  });
});
