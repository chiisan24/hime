import { describe, expect, it } from "vitest";

import { DEFAULT_MIN_F1 } from "../../analysis/ocrCommand.js";
import { scoreText } from "../cer.js";
import {
  STANDARD_MIN_F1,
  ZERO_COUNTS,
  countChars,
  isOrderSuspect,
  metricsOf,
  resolveMinF1,
  sumCounts,
} from "./metrics.js";

describe("character counts and scores", () => {
  const PAIRS: ReadonlyArray<readonly [string, string]> = [
    ["愛媛県知事選挙", "愛媛県知事選挙"],
    ["愛媛県知事選挙", "愛媛県選挙"],
    ["子育て支援", "子育て支援を拡充"],
    ["うみ\n海野\nまもる", "海野\nうみ\nまもる"],
    ["あいう", "ぁいう"],
    ["", ""],
    ["あ", ""],
    ["", "あ"],
    ["県 計 12,345", "県計12，345"],
  ];

  it.each(PAIRS)("gives the numbers of `ocr compare` for one text (%j against %j)", (reference, hypothesis) => {
    const expected = scoreText(reference, hypothesis);
    const counts = countChars(reference, hypothesis);
    const metrics = metricsOf(counts);

    expect(counts.referenceChars).toBe(expected.referenceChars);
    expect(counts.hypothesisChars).toBe(expected.hypothesisChars);
    expect(metrics.f1).toBeCloseTo(expected.f1, 12);
    expect(metrics.precision).toBeCloseTo(expected.precision, 12);
    expect(metrics.recall).toBeCloseTo(expected.recall, 12);
    expect(metrics.cer).toBeCloseTo(expected.cer, 12);
  });

  it("counts a character that cannot be read (■) as a miss, and spacing and full-width forms as no error", () => {
    expect(metricsOf(countChars("海野まもる", "海■まもる")).f1).toBeCloseTo(0.8, 12);
    expect(metricsOf(countChars("ABC 123", "ＡＢＣ１２３")).f1).toBe(1);
  });

  it("adds counts up, so that a long text weighs more than a short one", () => {
    const short = countChars("あい", "あ");
    const long = countChars("あ".repeat(98), "あ".repeat(98));
    const total = sumCounts([short, long]);

    expect(total).toEqual({
      editDistance: short.editDistance + long.editDistance,
      hypothesisChars: short.hypothesisChars + long.hypothesisChars,
      matchedChars: short.matchedChars + long.matchedChars,
      referenceChars: 100,
    });
    // A micro average: 99 of 100 characters matched, not the mean of 0.667 and 1.
    expect(metricsOf(total).recall).toBeCloseTo(0.99, 12);
    expect(sumCounts([])).toEqual(ZERO_COUNTS);
  });

  it("says the reading order is suspect when the characters are right but their order is not", () => {
    expect(isOrderSuspect(countChars("うみ海野まもる", "海野うみまもる"))).toBe(true);
    expect(isOrderSuspect(countChars("海野まもる", "海野まもる"))).toBe(false);
    // A missing last character is a miss, not a different order.
    expect(isOrderSuspect(countChars("海野まもる", "海野まも"))).toBe(false);
  });
});

describe("the pass mark", () => {
  it("is the mark of `ocr compare`, taken from the same place", () => {
    expect(STANDARD_MIN_F1).toBe(DEFAULT_MIN_F1);
    expect(STANDARD_MIN_F1).toBe(0.95);
    expect(resolveMinF1(undefined)).toEqual({ ok: true, value: 0.95 });
  });

  it("may be raised and never lowered", () => {
    expect(resolveMinF1(0.99)).toEqual({ ok: true, value: 0.99 });
    expect(resolveMinF1(1)).toEqual({ ok: true, value: 1 });
    expect(resolveMinF1(0.95)).toEqual({ ok: true, value: 0.95 });
    for (const lower of [0.949, 0.9, 0.5, 0, -1]) {
      expect(resolveMinF1(lower)).toEqual({ ok: false, error: { code: "MIN_F1_BELOW_STANDARD" } });
    }
  });

  it("refuses a value that is not a number up to one", () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1.01]) {
      expect(resolveMinF1(bad)).toEqual({ ok: false, error: { code: "MIN_F1_INVALID" } });
    }
  });
});
