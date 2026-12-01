import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { isPolicyThemeId, POLICY_THEME_IDS, POLICY_THEME_LABELS } from "../data/policyThemes.js";
import { resolveInitialTheme } from "./comparisonTheme.js";

/*
 * 政策比較の最初に選ぶテーマの決め方。診断の結果から渡されたテーマIDは、最初の選択にだけ使い、
 * 外から入る値は信用しない（6つのテーマIDだけを受け付ける）。
 */

const THEMES = POLICY_THEME_IDS.map((themeId) => POLICY_THEME_LABELS[themeId]);

describe("resolveInitialTheme", () => {
  it("テーマIDを受け取らないときは、先頭のテーマを選ぶ", () => {
    expect(resolveInitialTheme(THEMES, undefined)).toEqual({ selected: "地域交通", status: "NONE" });
    expect(resolveInitialTheme(THEMES, null)).toEqual({ selected: "地域交通", status: "NONE" });
  });

  it("6つのテーマIDのそれぞれで、対応するテーマを選ぶ", () => {
    for (const themeId of POLICY_THEME_IDS) {
      expect(resolveInitialTheme(THEMES, themeId)).toEqual({
        selected: POLICY_THEME_LABELS[themeId],
        status: "MATCHED",
      });
    }
  });

  it("データの順番が違っても、テーマ名で選ぶ（位置ではなく名前で対応する）", () => {
    const reversed = [...THEMES].reverse();
    expect(resolveInitialTheme(reversed, "TRANSPORT")).toEqual({ selected: "地域交通", status: "MATCHED" });
    expect(resolveInitialTheme(reversed, "DISASTER_PREVENTION").selected).toBe("防災");
  });

  it("6つのテーマIDのどれでもない値は無視し、先頭のテーマを選ぶ（大文字小文字も区別する）", () => {
    for (const bad of ["transport", "Transport", "TRANSPORT ", "", "UNKNOWN", "__proto__", "constructor", "<script>", 3, {}, []]) {
      expect(resolveInitialTheme(THEMES, bad), JSON.stringify(bad)).toEqual({
        selected: "地域交通",
        status: "UNKNOWN_ID",
      });
    }
  });

  it("テーマIDは正しいが、データに対応するテーマがないときは、先頭のテーマを選び、見つからなかったテーマ名を返す", () => {
    expect(resolveInitialTheme(["教育・子育て", "防災"], "TRANSPORT")).toEqual({
      selected: "教育・子育て",
      status: "NOT_PROVIDED",
      missingThemeLabel: "地域交通",
    });
  });

  it("データのテーマが1つもないときは、空文字を返す（推測で補わない）", () => {
    expect(resolveInitialTheme([], undefined).selected).toBe("");
    expect(resolveInitialTheme([], "TRANSPORT")).toMatchObject({ selected: "", status: "NOT_PROVIDED" });
  });

  it("どんな入力でも、選ぶのはデータのテーマか空文字だけで、同じ入力には同じ結果を返す", () => {
    fc.assert(
      fc.property(fc.array(fc.string(), { maxLength: 8 }), fc.anything(), (themes, themeId) => {
        const result = resolveInitialTheme(themes, themeId);
        expect([...themes, ""]).toContain(result.selected);
        expect(resolveInitialTheme(themes, themeId)).toEqual(result);
      }),
      { numRuns: 200 },
    );
  });
});

describe("isPolicyThemeId", () => {
  it("6つのテーマIDだけを受け付ける", () => {
    for (const themeId of POLICY_THEME_IDS) {
      expect(isPolicyThemeId(themeId)).toBe(true);
    }
    for (const bad of ["transport", "", " TRANSPORT", undefined, null, 1, {}]) {
      expect(isPolicyThemeId(bad)).toBe(false);
    }
  });
});
