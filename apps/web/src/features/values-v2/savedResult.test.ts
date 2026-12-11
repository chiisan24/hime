// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { PUBLIC_QUESTION_SET } from "./questionSets.js";
import {
  deleteSavedResult,
  formatSavedAt,
  parseSavedResult,
  sameAnswers,
  SAVED_RESULT_KEY,
  saveResult,
} from "./savedResult.js";

/*
 * 診断の結果の、この端末への保存（savedResult.ts。regional-values-map Requirement 9 の基準3〜5、11、12）。
 * 保存の形式、使えない保存の見分け方、削除、保存と削除の失敗を確かめる。
 */

const QUESTIONS = PUBLIC_QUESTION_SET.questions;
const FIRST = QUESTIONS[0]?.questionId ?? "";
const SECOND = QUESTIONS[1]?.questionId ?? "";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

function record(over: Record<string, unknown> = {}): string {
  return JSON.stringify({
    format: "values-v2-saved-result",
    schemaVersion: 1,
    questionSetId: PUBLIC_QUESTION_SET.setId,
    savedAt: "2026-12-11T10:30:00.000Z",
    answers: { [FIRST]: "A_STRONG", [SECOND]: "SKIPPED" },
    ...over,
  });
}

describe("この端末への保存", () => {
  it("保存は1つの決まったキーにだけ書き、形式の名前と版、質問セットのID、日時、回答だけを持つ（質問セットにない回答は入れない）", () => {
    const outcome = saveResult(PUBLIC_QUESTION_SET, { [FIRST]: "B_LEAN", [SECOND]: "SKIPPED", "not-a-question": "A_STRONG" }, new Date("2026-12-11T10:30:00.000Z"));
    expect(outcome).toEqual({ ok: true, savedAt: "2026-12-11T10:30:00.000Z" });
    expect(window.localStorage.length).toBe(1);
    expect(window.localStorage.key(0)).toBe(SAVED_RESULT_KEY);
    expect(window.sessionStorage.length).toBe(0);
    expect(JSON.parse(window.localStorage.getItem(SAVED_RESULT_KEY) ?? "null")).toEqual({
      format: "values-v2-saved-result",
      schemaVersion: 1,
      questionSetId: PUBLIC_QUESTION_SET.setId,
      savedAt: "2026-12-11T10:30:00.000Z",
      answers: { [FIRST]: "B_LEAN", [SECOND]: "SKIPPED" },
    });
    expect(parseSavedResult(window.localStorage.getItem(SAVED_RESULT_KEY), PUBLIC_QUESTION_SET)).toEqual({
      state: "USABLE",
      savedAt: "2026-12-11T10:30:00.000Z",
      answers: { [FIRST]: "B_LEAN", [SECOND]: "SKIPPED" },
    });
  });

  it("保存がなければ NONE", () => {
    expect(parseSavedResult(null, PUBLIC_QUESTION_SET)).toEqual({ state: "NONE" });
  });

  it("質問セットのIDか質問IDが今と違う保存は、版が違うとして使わない（Requirement 9.5）", () => {
    expect(parseSavedResult(record({ questionSetId: "demo-dilemmas" }), PUBLIC_QUESTION_SET)).toEqual({
      state: "UNUSABLE",
      reason: "VERSION_MISMATCH",
    });
    expect(parseSavedResult(record({ answers: { "retired-question": "A_LEAN" } }), PUBLIC_QUESTION_SET)).toEqual({
      state: "UNUSABLE",
      reason: "VERSION_MISMATCH",
    });
  });

  it.each([
    ["JSON ではない", "{not json"],
    ["配列", "[]"],
    ["形式の名前が違う", record({ format: "something-else" })],
    ["形式の版が違う", record({ schemaVersion: 2 })],
    ["日時が読めない", record({ savedAt: "yesterday" })],
    ["回答の値が5段階でもスキップでもない", record({ answers: { [FIRST]: "VERY_IMPORTANT" } })],
    ["余分な項目がある", record({ note: "x" })],
  ])("読めない保存（%s）は使わない", (_name, raw) => {
    expect(parseSavedResult(raw, PUBLIC_QUESTION_SET)).toEqual({ state: "UNUSABLE", reason: "UNREADABLE" });
  });

  it("削除すると、保存領域から取り除き、そのあと読んでも NONE（Requirement 9.11）", () => {
    saveResult(PUBLIC_QUESTION_SET, { [FIRST]: "A_STRONG" });
    expect(deleteSavedResult()).toBe(true);
    expect(window.localStorage.getItem(SAVED_RESULT_KEY)).toBeNull();
    expect(window.localStorage.length).toBe(0);
  });

  it("保存と削除の失敗は、失敗として返し、保存されていた値を変えない（Requirement 9.12）", () => {
    window.localStorage.setItem(SAVED_RESULT_KEY, record());
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    expect(saveResult(PUBLIC_QUESTION_SET, { [FIRST]: "B_STRONG" })).toEqual({ ok: false });
    vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("SecurityError");
    });
    expect(deleteSavedResult()).toBe(false);
    expect(window.localStorage.getItem(SAVED_RESULT_KEY)).toBe(record());
  });

  it("保存した日時は日本時間で出し、同じ回答かどうかを質問ごとに比べる", () => {
    expect(formatSavedAt("2026-12-11T10:30:00.000Z")).toBe("2026年12月11日 19:30");
    expect(formatSavedAt("not a date")).toBe("日時不明");
    expect(sameAnswers({ a: "A_LEAN", b: "SKIPPED" }, { b: "SKIPPED", a: "A_LEAN" })).toBe(true);
    expect(sameAnswers({ a: "A_LEAN" }, { a: "A_STRONG" })).toBe(false);
    expect(sameAnswers({ a: "A_LEAN" }, { a: "A_LEAN", b: "SKIPPED" })).toBe(false);
  });
});
