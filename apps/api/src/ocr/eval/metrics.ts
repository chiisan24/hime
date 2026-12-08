import type { Result } from "@ehime-vote-navigator/domain";

import { DEFAULT_MIN_F1 } from "../../analysis/ocrCommand.js";
import { editDistance, normaliseForScoring } from "../cer.js";

/**
 * Character counts behind the scores of one reading, so that scores of many readings
 * can be added up (micro average) instead of averaging averages. A long text then weighs
 * more than a short one, as it does for a reader. The numbers are the ones `scoreText`
 * of `ocr compare` gives for one text (the same normalisation, the same formulas).
 */
export type CharCounts = Readonly<{
  /** Edit distance between the two texts, in reading order. */
  editDistance: number;
  hypothesisChars: number;
  /** Characters found in both texts, counted without regard to the order. */
  matchedChars: number;
  referenceChars: number;
}>;

export const ZERO_COUNTS: CharCounts = Object.freeze({
  editDistance: 0,
  hypothesisChars: 0,
  matchedChars: 0,
  referenceChars: 0,
});

export type CharMetrics = Readonly<{
  /** Edit distance divided by the length of the reference. */
  cer: number;
  /** Harmonic mean of recall and precision; ignores the order of the characters. */
  f1: number;
  precision: number;
  recall: number;
}>;

export function countChars(reference: string, hypothesis: string): CharCounts {
  const expected = normaliseForScoring(reference);
  const actual = normaliseForScoring(hypothesis);

  const remaining = new Map<string, number>();
  for (const character of expected) {
    remaining.set(character, (remaining.get(character) ?? 0) + 1);
  }
  let matchedChars = 0;
  for (const character of actual) {
    const left = remaining.get(character) ?? 0;
    if (left > 0) {
      matchedChars += 1;
      remaining.set(character, left - 1);
    }
  }

  return {
    editDistance: editDistance(expected, actual),
    hypothesisChars: actual.length,
    matchedChars,
    referenceChars: expected.length,
  };
}

export function sumCounts(counts: readonly CharCounts[]): CharCounts {
  return counts.reduce<CharCounts>(
    (total, next) => ({
      editDistance: total.editDistance + next.editDistance,
      hypothesisChars: total.hypothesisChars + next.hypothesisChars,
      matchedChars: total.matchedChars + next.matchedChars,
      referenceChars: total.referenceChars + next.referenceChars,
    }),
    ZERO_COUNTS,
  );
}

export function metricsOf(counts: CharCounts): CharMetrics {
  const { editDistance: distance, hypothesisChars, matchedChars, referenceChars } = counts;
  const recall = referenceChars === 0 ? (hypothesisChars === 0 ? 1 : 0) : matchedChars / referenceChars;
  const precision = hypothesisChars === 0 ? (referenceChars === 0 ? 1 : 0) : matchedChars / hypothesisChars;
  const f1 = recall + precision === 0 ? 0 : (2 * recall * precision) / (recall + precision);
  const cer = referenceChars === 0 ? (hypothesisChars === 0 ? 0 : 1) : distance / referenceChars;
  return { cer, f1, precision, recall };
}

/** True when the edit distance says much more than the missing characters do: the order of reading is probably different. */
export function isOrderSuspect(counts: CharCounts): boolean {
  const { cer, f1 } = metricsOf(counts);
  return cer - (1 - f1) > 0.1;
}

/** The pass mark for the order-free character F1 of every checked text. It is never lowered. */
export const STANDARD_MIN_F1 = DEFAULT_MIN_F1;

export type MinF1Error = Readonly<{ code: "MIN_F1_BELOW_STANDARD" | "MIN_F1_INVALID" }>;

/**
 * The pass mark of a comparison. A stricter mark may be asked for; a mark below the standard of
 * `ocr compare` (0.95) is refused, so that a failed comparison cannot be turned into a pass by
 * moving the line. The same mark applies to every engine.
 */
export function resolveMinF1(requested: number | undefined): Result<number, MinF1Error> {
  if (requested === undefined) {
    return { ok: true, value: STANDARD_MIN_F1 };
  }
  if (!Number.isFinite(requested) || requested > 1) {
    return { ok: false, error: { code: "MIN_F1_INVALID" } };
  }
  return requested < STANDARD_MIN_F1
    ? { ok: false, error: { code: "MIN_F1_BELOW_STANDARD" } }
    : { ok: true, value: requested };
}
