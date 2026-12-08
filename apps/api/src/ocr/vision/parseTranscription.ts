import type { Result } from "@ehime-vote-navigator/domain";

import {
  UNREADABLE_MARK,
  VISION_DIRECTIONS,
  VISION_ROLES,
  type VisionDirection,
  type VisionRole,
} from "./prompt.js";

/**
 * Reads the answer of a model into lines. The answer must be a JSON of exactly the shape that the
 * instruction names: an object with one key, `lines`, a list of objects with exactly the keys `text`,
 * `direction` and `role`. Anything else (a sentence before the JSON, a summary, an extra key, a text
 * that is empty or has control characters) is refused as a whole, so that an answer that did more
 * than copy cannot enter the record as a transcription.
 */

export const MAX_TRANSCRIBED_LINES = 200;
export const MAX_LINE_CHARS = 2_000;
export const MAX_TRANSCRIBED_CHARS = 12_000;

export type TranscribedLine = Readonly<{
  direction: VisionDirection;
  role: VisionRole;
  text: string;
}>;

export type Transcription = Readonly<{
  lines: readonly TranscribedLine[];
  /** How many `■` the lines hold: characters that the model said it could not read. */
  unreadableChars: number;
}>;

export type TranscriptionError = Readonly<{ code: "RESPONSE_INVALID" }>;

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u2028\u2029]/u;
const FENCE = /^```(?:json)?\s*\n([\s\S]*?)\n```$/u;

function invalid(): Result<never, TranscriptionError> {
  return { ok: false, error: { code: "RESPONSE_INVALID" } };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

function oneOf<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

export function countUnreadable(text: string): number {
  return [...text].filter((character) => character === UNREADABLE_MARK).length;
}

export function parseTranscription(answer: string): Result<Transcription, TranscriptionError> {
  const trimmed = answer.trim();
  // A fence around the whole answer is tolerated (models add one); text outside it is not.
  const body = FENCE.exec(trimmed)?.[1] ?? trimmed;

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return invalid();
  }
  if (!isPlainObject(parsed) || !hasExactKeys(parsed, ["lines"]) || !Array.isArray(parsed["lines"])) {
    return invalid();
  }
  const rawLines = parsed["lines"] as readonly unknown[];
  if (rawLines.length > MAX_TRANSCRIBED_LINES) {
    return invalid();
  }

  const lines: TranscribedLine[] = [];
  let totalChars = 0;
  for (const entry of rawLines) {
    if (!isPlainObject(entry) || !hasExactKeys(entry, ["direction", "role", "text"])) {
      return invalid();
    }
    const { direction, role, text } = entry;
    if (
      typeof text !== "string" ||
      !oneOf(VISION_DIRECTIONS, direction) ||
      !oneOf(VISION_ROLES, role) ||
      text.trim() === "" ||
      CONTROL_CHARACTERS.test(text)
    ) {
      return invalid();
    }
    const chars = [...text].length;
    totalChars += chars;
    if (chars > MAX_LINE_CHARS || totalChars > MAX_TRANSCRIBED_CHARS) {
      return invalid();
    }
    lines.push({ direction, role, text: text.trim() });
  }

  return {
    ok: true,
    value: { lines, unreadableChars: lines.reduce((sum, line) => sum + countUnreadable(line.text), 0) },
  };
}

/** The lines as one text, in the order that the model gave them (the order of reading). */
export function transcriptionText(transcription: Transcription): string {
  return transcription.lines.map((line) => line.text).join("\n");
}
