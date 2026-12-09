import { describe, expect, it } from "vitest";

import { DRAFT_REGIONAL_DILEMMAS } from "./drafts/regionalDilemmas.draft.js";
import { basisCountsOf, formatAmount, parseRegionalEvidence, themeBasisOf } from "./regionalEvidence.js";

/*
 * 地域の根拠（実データ）のファイルの読み方と、質問のテーマとの対応の確認。中身は架空（実データではない）。
 * 形の違うファイルは、一部だけを読まずに丸ごと読まない（欠けた根拠を、そろった根拠に見せないため）。
 */

const FACT = {
  factId: "fact-hospitals",
  sentence: "架空市の病院の数は、2025年に37施設です。",
  amount: 37,
  unit: "施設",
  area: "架空市",
  surveyDate: 2025,
  verified: false,
  source: { title: "架空の医療施設調査", publisher: "架空省", url: "https://example.org/medical" },
};

const ISSUE = {
  draftId: "a".repeat(64),
  status: "PENDING",
  humanEdited: false,
  title: "病院までの距離",
  statement: "架空市では、病院までの移動に時間がかかる地域がある可能性があります。",
  factSummary: ["架空市の病院の数は、2025年に37施設です。"],
  basisFactIds: ["fact-hospitals"],
  notDeterminable: ["地域ごとの移動時間は、この資料からは判断できません。"],
  additionalChecks: ["地域ごとの病院までの距離を確かめる必要があります。"],
  decisionScenes: [],
  modelId: "jp.anthropic.claude-haiku-5-5",
  generatedAt: "2026-12-08T01:00:00.000Z",
};

function evidence(over: Record<string, unknown> = {}, healthcare: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: 1,
    dataKind: "REAL_AI",
    generatedAt: "2026-12-08T01:00:00.000Z",
    themes: [
      { themeId: "TRANSPORT", facts: [], issues: [] },
      { themeId: "EDUCATION_CHILDCARE", facts: [], issues: [] },
      { themeId: "ECONOMY_EMPLOYMENT", facts: [], issues: [] },
      { themeId: "HEALTHCARE_WELFARE", facts: [FACT], issues: [ISSUE], ...healthcare },
      { themeId: "DISASTER_PREVENTION", facts: [], issues: [] },
      { themeId: "POPULATION_REVITALIZATION", facts: [], issues: [] },
    ],
    ...over,
  };
}

describe("parseRegionalEvidence", () => {
  it("読めるファイルは、事実の確認の状態と候補の状態をそのまま持って読む", () => {
    const parsed = parseRegionalEvidence(evidence());
    expect(parsed?.generatedAt).toBe("2026-12-08T01:00:00.000Z");
    expect(parsed?.themes).toHaveLength(6);
    expect(parsed?.themes.find((theme) => theme.themeId === "HEALTHCARE_WELFARE")).toEqual({ themeId: "HEALTHCARE_WELFARE", facts: [FACT], issues: [ISSUE] });
  });

  it("形の違うファイルは丸ごと読まない（版、データの種類、テーマ、事実、候補のどれが違っても）", () => {
    const wrong: readonly (readonly [string, unknown])[] = [
      ["null", null],
      ["配列", []],
      ["版が違う", evidence({ schemaVersion: 2 })],
      ["架空データ", evidence({ dataKind: "FIXTURE" })],
      ["作成日時がない", evidence({ generatedAt: undefined })],
      ["テーマが配列でない", evidence({ themes: {} })],
      ["知らないテーマ", evidence({ themes: [{ themeId: "TOURISM", facts: [], issues: [] }] })],
      ["同じテーマが2つ", evidence({ themes: [{ themeId: "TRANSPORT", facts: [], issues: [] }, { themeId: "TRANSPORT", facts: [], issues: [] }] })],
      ["事実に出典がない", evidence({}, { facts: [{ ...FACT, source: undefined }] })],
      ["事実の数値が文字", evidence({}, { facts: [{ ...FACT, amount: "37" }] })],
      ["事実の確認の状態がない", evidence({}, { facts: [{ ...FACT, verified: undefined }] })],
      ["却下された候補", evidence({}, { issues: [{ ...ISSUE, status: "REJECTED" }] })],
      ["候補の判断できないことが文字の並びでない", evidence({}, { issues: [{ ...ISSUE, notDeterminable: [1] }] })],
    ];
    for (const [name, raw] of wrong) {
      expect(parseRegionalEvidence(raw), name).toBeNull();
    }
  });
});

describe("質問のテーマの根拠", () => {
  it("事実項目のあるテーマは公式データ、事実項目のないテーマと、ファイルにないテーマは仮想的な判断場面", () => {
    // 前の4テーマだけのファイル（防災と人口減少・地域活性化がない）
    const firstFour = (evidence().themes as unknown[]).slice(0, 4);
    const parsed = parseRegionalEvidence(evidence({ themes: firstFour }));
    if (parsed === null) {
      throw new Error("the evidence was expected to be read");
    }
    expect(themeBasisOf(parsed, "HEALTHCARE_WELFARE")).toMatchObject({ kind: "OFFICIAL", facts: [{ factId: "fact-hospitals" }], issues: [{ title: "病院までの距離" }] });
    expect(themeBasisOf(parsed, "TRANSPORT")).toEqual({ kind: "FICTIONAL" });
    // ファイルにないテーマ（防災）
    expect(themeBasisOf(parsed, "DISASTER_PREVENTION")).toEqual({ kind: "FICTIONAL" });
  });

  it("下書き12問のうち、公式データのあるテーマ（医療・福祉）の2問と、残りの10問を数える", () => {
    const parsed = parseRegionalEvidence(evidence());
    if (parsed === null) {
      throw new Error("the evidence was expected to be read");
    }
    expect(basisCountsOf(parsed, DRAFT_REGIONAL_DILEMMAS)).toEqual({ official: 2, fictional: 10 });
  });

  it("事実の数値は桁を区切って、単位をそのまま付ける", () => {
    expect(formatAmount({ amount: 123456, unit: "人" })).toBe("123,456人");
    expect(formatAmount({ amount: 37, unit: "施設" })).toBe("37施設");
  });
});
