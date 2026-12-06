import { describe, expect, it } from "vitest";
import { DEMO_DILEMMAS, UI_VALUE_AXES } from "./demoDilemmas.js";
import { DEMO_DILEMMAS_12 } from "./demoDilemmas12.js";
import { DEMO_QUESTION_SET_12, PUBLIC_QUESTION_SET, publicationIssuesOf, themesOf } from "./questionSets.js";
import type { UiValueAxisId } from "./uiTypes.js";

/*
 * 12問版（6テーマ×2問）の質問データの確認。
 * 質問の文面、A・Bの区分、軸との対応は暫定案（人の承認前）。ここでは、構造の条件（数、重複、軸の出方）を機械的に確かめる。
 */

const THEME_ORDER = [
  "TRANSPORT",
  "EDUCATION_CHILDCARE",
  "ECONOMY_EMPLOYMENT",
  "HEALTHCARE_WELFARE",
  "DISASTER_PREVENTION",
  "POPULATION_REVITALIZATION",
] as const;

const AXIS_IDS = UI_VALUE_AXES.map((axis) => axis.axisId);

describe("DEMO_DILEMMAS_12（質問データ）", () => {
  it("12問で、質問IDに重複がない", () => {
    expect(DEMO_DILEMMAS_12).toHaveLength(12);
    expect(new Set(DEMO_DILEMMAS_12.map((question) => question.questionId)).size).toBe(12);
  });

  it("6テーマが、定義順に、2問ずつ続けて並ぶ", () => {
    expect(DEMO_DILEMMAS_12.map((question) => question.themeId)).toEqual(
      THEME_ORDER.flatMap((themeId) => [themeId, themeId]),
    );
    for (const themeId of THEME_ORDER) {
      const labels = new Set(
        DEMO_DILEMMAS_12.filter((question) => question.themeId === themeId).map((question) => question.themeLabel),
      );
      expect(labels.size, themeId).toBe(1);
    }
  });

  it("各テーマの1問目は、6問版の質問そのもの（IDも内容も同じ）", () => {
    THEME_ORDER.forEach((themeId, index) => {
      const first = DEMO_DILEMMAS_12[index * 2];
      expect(first).toBe(DEMO_DILEMMAS.find((question) => question.themeId === themeId));
    });
  });

  it("考え方Aと考え方Bは、どの質問でも異なる軸", () => {
    for (const question of DEMO_DILEMMAS_12) {
      expect(question.optionA.valueAxisId, question.questionId).not.toBe(question.optionB.valueAxisId);
    }
  });

  it("6軸のどれも、考え方Aに2回、考え方Bに2回出る", () => {
    for (const axisId of AXIS_IDS) {
      const asA = DEMO_DILEMMAS_12.filter((question) => question.optionA.valueAxisId === axisId).length;
      const asB = DEMO_DILEMMAS_12.filter((question) => question.optionB.valueAxisId === axisId).length;
      expect([axisId, asA, asB]).toEqual([axisId, 2, 2]);
    }
  });

  it("A→Bの軸の組は12問ですべて異なり、軸の組の向きに偏りがない（同じ組の組合せは2回出ない）", () => {
    const ordered = DEMO_DILEMMAS_12.map((question) => `${question.optionA.valueAxisId}>${question.optionB.valueAxisId}`);
    expect(new Set(ordered).size).toBe(12);
    const unordered = DEMO_DILEMMAS_12.map((question) =>
      [question.optionA.valueAxisId, question.optionB.valueAxisId].sort().join("+"),
    );
    expect(new Set(unordered).size).toBe(12);
  });

  it("同じテーマの2問は、異なる軸の組を問う（同じテーマで同じ判断基準を繰り返さない）", () => {
    for (const themeId of THEME_ORDER) {
      const pairs = DEMO_DILEMMAS_12.filter((question) => question.themeId === themeId).map((question) =>
        [question.optionA.valueAxisId, question.optionB.valueAxisId].sort().join("+"),
      );
      expect(new Set(pairs).size, themeId).toBe(2);
    }
  });

  it("すべて架空のデモ用で、数字、年、地名、事実を書かない", () => {
    for (const question of DEMO_DILEMMAS_12) {
      expect(question.isDemo, question.questionId).toBe(true);
      expect(question.situation, question.questionId).toMatch(/^ある(町|地域)で/u);
      const texts = [question.situation, question.optionA.text, question.optionB.text].join("\n");
      expect(texts, question.questionId).not.toMatch(/[0-9０-９]/u);
      expect(texts, question.questionId).not.toMatch(/愛媛|松山|今治|新居浜|西条|宇和島|八幡浜|大洲|伊予|四国/u);
    }
  });

  it("AとBの文の長さが近い（どちらかだけが極端に長くならない）", () => {
    for (const question of DEMO_DILEMMAS_12) {
      const a = question.optionA.text.length;
      const b = question.optionB.text.length;
      expect(Math.abs(a - b), question.questionId).toBeLessThanOrEqual(14);
    }
  });
});

describe("12問版の質問セット", () => {
  it("DEMO_QUESTION_SET_12 は DEMO で、構造の誤りがない", () => {
    expect(DEMO_QUESTION_SET_12.questions).toBe(DEMO_DILEMMAS_12);
    expect(DEMO_QUESTION_SET_12.status).toBe("DEMO");
    expect(publicationIssuesOf(DEMO_QUESTION_SET_12)).toEqual([]);
  });

  it("公開の質問セットは12問で、6テーマを2問ずつ持つ", () => {
    expect(PUBLIC_QUESTION_SET.questions).toHaveLength(12);
    const themes = themesOf(PUBLIC_QUESTION_SET.questions);
    expect(themes.map((theme) => theme.themeId)).toEqual([...THEME_ORDER]);
    expect(themes.map((theme) => theme.count)).toEqual([2, 2, 2, 2, 2, 2]);
  });

  it("軸の出方の型（AxisId）を、6軸すべてが網羅している", () => {
    const seen = new Set<UiValueAxisId>();
    for (const question of DEMO_DILEMMAS_12) {
      seen.add(question.optionA.valueAxisId);
      seen.add(question.optionB.valueAxisId);
    }
    expect([...seen].sort()).toEqual([...AXIS_IDS].sort());
  });
});
