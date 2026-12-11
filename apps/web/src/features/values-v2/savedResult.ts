import { useMemo, useSyncExternalStore } from "react";

import type { UiQuestionSet } from "./questionSets.js";
import type { DilemmaAnswer, DilemmaAnswers } from "./uiTypes.js";

/*
 * 診断の結果（回答）を、利用者が選んだときだけ、この端末のブラウザー（localStorage）に保存する
 * （regional-values-map Requirement 9 の基準3〜5、11、12。2026-12-11 の利用者の決定）。
 * - 保存するのは、結果画面の「この端末に保存する」を押したときだけ。初めは保存しない。サーバーとAIには送らない。
 * - 形式: 形式の名前と版、質問セットのID（質問の版。v2 には QUICK・FULL の区別がないので、IDがその代わり）、
 *   保存した日時、回答（質問ID → 5段階またはスキップ）。余分な項目は持たない。
 * - 読むときに、質問セットのIDか質問IDが今と違えば VERSION_MISMATCH、形が読めなければ UNREADABLE として使わない。
 *   保存された値は、利用者が消すまで変えない。
 * - 保存と削除の失敗（ブラウザーの設定で保存できないなど）は、失敗として返す。画面の回答と結果はそのまま使える。
 * - このファイルだけが localStorage を使う（apps/web/scripts/build-boundary.mjs の SAVED_RESULT_STORAGE）。
 */

export const SAVED_RESULT_KEY = "ehime-vote-navi:values-v2:saved-result";
const FORMAT = "values-v2-saved-result";
const SCHEMA_VERSION = 1;
const RECORD_KEYS = ["answers", "format", "questionSetId", "savedAt", "schemaVersion"] as const;
const ANSWER_CODES: ReadonlySet<string> = new Set(["A_STRONG", "A_LEAN", "BALANCED", "B_LEAN", "B_STRONG", "SKIPPED"]);

export type SavedResultState =
  | Readonly<{ state: "NONE" }>
  | Readonly<{ state: "USABLE"; savedAt: string; answers: DilemmaAnswers }>
  | Readonly<{ state: "UNUSABLE"; reason: "VERSION_MISMATCH" | "UNREADABLE" }>;

const NONE: SavedResultState = { state: "NONE" };
const UNREADABLE: SavedResultState = { state: "UNUSABLE", reason: "UNREADABLE" };
const VERSION_MISMATCH: SavedResultState = { state: "UNUSABLE", reason: "VERSION_MISMATCH" };

function deviceStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readRaw(): string | null {
  try {
    return deviceStorage()?.getItem(SAVED_RESULT_KEY) ?? null;
  } catch {
    return null;
  }
}

function isAnswerCode(value: unknown): value is DilemmaAnswer {
  return typeof value === "string" && ANSWER_CODES.has(value);
}

/** 保存された文字列を、今の質問セットで使えるかどうかとともに読む */
export function parseSavedResult(raw: string | null, questionSet: UiQuestionSet): SavedResultState {
  if (raw === null) {
    return NONE;
  }
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return UNREADABLE;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return UNREADABLE;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  if (keys.length !== RECORD_KEYS.length || keys.some((key, index) => key !== RECORD_KEYS[index])) {
    return UNREADABLE;
  }
  const { answers, format, questionSetId, savedAt, schemaVersion } = record;
  if (
    format !== FORMAT ||
    schemaVersion !== SCHEMA_VERSION ||
    typeof questionSetId !== "string" ||
    typeof savedAt !== "string" ||
    Number.isNaN(Date.parse(savedAt)) ||
    typeof answers !== "object" ||
    answers === null ||
    Array.isArray(answers)
  ) {
    return UNREADABLE;
  }
  if (questionSetId !== questionSet.setId) {
    return VERSION_MISMATCH;
  }
  const questionIds = new Set(questionSet.questions.map((question) => question.questionId));
  const restored: Record<string, DilemmaAnswer> = {};
  for (const [questionId, code] of Object.entries(answers)) {
    if (!questionIds.has(questionId)) {
      return VERSION_MISMATCH;
    }
    if (!isAnswerCode(code)) {
      return UNREADABLE;
    }
    restored[questionId] = code;
  }
  return { state: "USABLE", savedAt, answers: restored };
}

const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // ほかのタブで保存・削除したときも描き直す
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SAVED_RESULT_KEY) {
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export type SaveOutcome = Readonly<{ ok: true; savedAt: string }> | Readonly<{ ok: false }>;

/** 今の回答を、この端末に保存する（前に保存した結果は置き換える）。質問セットにない質問の回答は入れない */
export function saveResult(questionSet: UiQuestionSet, answers: DilemmaAnswers, now: Date = new Date()): SaveOutcome {
  const questionIds = new Set(questionSet.questions.map((question) => question.questionId));
  const kept = Object.fromEntries(Object.entries(answers).filter(([questionId, code]) => questionIds.has(questionId) && isAnswerCode(code)));
  const savedAt = now.toISOString();
  const storage = deviceStorage();
  if (storage === null) {
    return { ok: false };
  }
  try {
    storage.setItem(
      SAVED_RESULT_KEY,
      JSON.stringify({ format: FORMAT, schemaVersion: SCHEMA_VERSION, questionSetId: questionSet.setId, savedAt, answers: kept }),
    );
  } catch {
    return { ok: false };
  }
  notify();
  return { ok: true, savedAt };
}

/** 保存した結果を消す。消えたことを確かめて返す */
export function deleteSavedResult(): boolean {
  const storage = deviceStorage();
  if (storage === null) {
    return false;
  }
  try {
    storage.removeItem(SAVED_RESULT_KEY);
  } catch {
    return false;
  }
  notify();
  return readRaw() === null;
}

/** この端末に保存した結果（なければ NONE）。保存・削除すると、使っている画面を描き直す */
export function useSavedResult(questionSet: UiQuestionSet): SavedResultState {
  const raw = useSyncExternalStore(subscribe, readRaw, () => null);
  return useMemo(() => parseSavedResult(raw, questionSet), [raw, questionSet]);
}

/** 2つの回答が、同じ質問に同じ値を持つか */
export function sameAnswers(left: DilemmaAnswers, right: DilemmaAnswers): boolean {
  const leftKeys = Object.keys(left);
  return leftKeys.length === Object.keys(right).length && leftKeys.every((questionId) => left[questionId] === right[questionId]);
}

const SAVED_AT_FORMAT = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** 保存した日時の表示（日本時間。例: 2026年12月11日 19:30） */
export function formatSavedAt(savedAt: string): string {
  const time = Date.parse(savedAt);
  return Number.isNaN(time) ? "日時不明" : SAVED_AT_FORMAT.format(new Date(time));
}

/** 保存した結果を使えない理由の表示 */
export function unusableReasonText(reason: "VERSION_MISMATCH" | "UNREADABLE"): string {
  return reason === "VERSION_MISMATCH" ? "質問の版が今と違う" : "形式を読み取れない";
}
