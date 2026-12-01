import { CitationSchema, StructuredPolicySchema, type StructuredPolicy } from "@ehime-vote-navigator/contracts";
import { describe, expect, it } from "vitest";

import { ELECTION_MOCK_DATA } from "./electionMockData.js";
import type { ComparisonContentField } from "./types.js";

/*
 * 政策比較の記載（entries の fields）と、AI による抽出の契約（packages/contracts の StructuredPolicy）の対応の確認。
 *
 * 将来、AI が原文から抽出して人が承認した結果（StructuredPolicy）を、この画面のデータへ写すときに、
 * 項目が過不足なく対応することを確かめる。ここでは AI は使わず、契約の形だけを見る（Bedrock を呼ばない）。
 *
 * 対応: 対象 = target、内容 = content、条件 = conditions、例外 = exceptions、否定 = negation、
 *       実施段階 = implementationStage、期限 = deadline。
 *       根拠（evidenceQuote・locator）は、画面では出典（sources）の側に持つ。
 */

/** 画面の項目名と、契約の項目名の対応（画面の内容の項目 7 つ） */
const FIELD_TO_CONTRACT: Readonly<Record<ComparisonContentField, keyof StructuredPolicy>> = {
  対象: "target",
  内容: "content",
  条件: "conditions",
  例外: "exceptions",
  否定: "negation",
  実施段階: "implementationStage",
  期限: "deadline",
};

describe("政策比較の項目と、StructuredPolicy の対応", () => {
  it("画面の内容の項目7つは、契約の StructuredPolicy の項目に、重複なく1対1で対応する", () => {
    const contractKeys = Object.keys(StructuredPolicySchema.shape);
    const mapped = Object.values(FIELD_TO_CONTRACT);
    expect(new Set(mapped).size).toBe(mapped.length);
    for (const key of mapped) {
      expect(contractKeys, key).toContain(key);
    }
    // 契約にあって画面の内容の項目にないものは、根拠（引用と位置）だけ。画面では出典の側に持つ
    expect(contractKeys.filter((key) => !(mapped as string[]).includes(key)).sort()).toEqual(["evidenceQuote", "locator"]);
  });

  it("画面のデータが使う項目は、すべて対応のある項目で、契約にない項目を作っていない", () => {
    const known = new Set(Object.keys(FIELD_TO_CONTRACT));
    const used = new Set(
      (ELECTION_MOCK_DATA.comparison?.entries ?? []).flatMap((entry) => Object.keys(entry.fields ?? {})),
    );
    for (const field of used) {
      expect(known.has(field), field).toBe(true);
    }
  });

  it("実施段階の表示は、契約の5段階（構想・検討・計画・実施中・完了）のどれかに当たる", () => {
    const labels: Readonly<Record<string, string>> = {
      CONCEPT: "構想",
      CONSIDERING: "検討",
      PLANNED: "計画",
      IN_PROGRESS: "実施中",
      COMPLETED: "完了",
    };
    const allowed = new Set(Object.values(labels));
    for (const entry of ELECTION_MOCK_DATA.comparison?.entries ?? []) {
      expect(allowed.has(entry.fields?.実施段階 ?? ""), `${entry.candidateId}/${entry.theme}`).toBe(true);
    }
  });

  it("契約は、根拠の引用（evidenceQuote）と位置（locator）を必須の組として持つ（原文との整合を検査する足場）", () => {
    expect(Object.keys(CitationSchema.shape)).toEqual(expect.arrayContaining(["quote", "locator", "policyUnitId"]));
    // 抽出の結果の例（架空）。根拠が null のままでは、契約を通っても、公開できない（公開の条件は別の検査）
    const parsed = StructuredPolicySchema.safeParse({
      target: "県内の路線バス",
      content: "既存の路線を維持する",
      conditions: null,
      exceptions: null,
      negation: null,
      implementationStage: "PLANNED",
      deadline: "任期中",
      evidenceQuote: null,
      locator: null,
    });
    expect(parsed.success).toBe(true);
    expect(StructuredPolicySchema.safeParse({ content: "未知の項目を含む", extra: 1 }).success).toBe(false);
  });
});
