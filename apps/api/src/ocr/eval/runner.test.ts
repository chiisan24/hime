import { describe, expect, it } from "vitest";

import { headerOnlyPng } from "../../../../../tests/harness/ocr-vision/images.js";
import { FULL_PAGE } from "../ocrTypes.js";
import type { EngineFailureCode, EngineReading, EvaluationEngine, EvaluationSample } from "./evaluationTypes.js";
import { decideVerdict, evaluateEngine, runEvaluation, type SampleResult } from "./runner.js";

const MIN_F1 = 0.95;

function sample(overrides: Partial<EvaluationSample> & Pick<EvaluationSample, "id" | "reference">): EvaluationSample {
  return {
    image: { dpi: 300, height: 10, page: 1, png: headerOnlyPng(10, 10), region: FULL_PAGE, width: 10 },
    kind: "policy-body",
    orientation: "horizontal",
    origin: "SYNTHETIC",
    referenceVerified: true,
    ...overrides,
  };
}

function reading(text: string, overrides: Partial<EngineReading> = {}): EngineReading {
  return { costBasis: "LOCAL", costMicroUsd: 0, text, unreadableChars: 0, ...overrides };
}

/** An engine that answers from a table of sample ids, or fails with a code. */
function engine(
  id: string,
  answers: Readonly<Record<string, string | EngineFailureCode>>,
  extra: Partial<EngineReading> = {},
  location: EvaluationEngine["location"] = "local",
): EvaluationEngine {
  return {
    id,
    location,
    read: (input) => {
      const answer = answers[input.id];
      if (answer === undefined) {
        return Promise.resolve({ ok: false, error: { code: "ENGINE_FAILED" } });
      }
      return Promise.resolve(
        answer === answer.toUpperCase() && /^[A-Z_]+$/u.test(answer)
          ? { ok: false, error: { code: answer as EngineFailureCode } }
          : { ok: true, value: reading(answer, extra) },
      );
    },
  };
}

const SAMPLES: readonly EvaluationSample[] = [
  sample({ id: "v-name", kind: "name-heading", orientation: "vertical", reference: "うみの\n海野\nまもる" }),
  sample({ id: "v-body", kind: "policy-body", orientation: "vertical", reference: "保育の受け皿を増やします。" }),
  sample({ id: "h-body", kind: "policy-body", orientation: "horizontal", reference: "産業の振興と雇用の確保に取り組みます。" }),
];

describe("scoring an engine", () => {
  it("passes only when every sample reaches the mark", async () => {
    const perfect = engine("perfect", Object.fromEntries(SAMPLES.map((entry) => [entry.id, entry.reference])));

    const report = await evaluateEngine(perfect, SAMPLES, MIN_F1);

    expect(report.verdict).toBe("ACCURATE_ENOUGH");
    expect(report.reasons).toEqual(["ALL_SAMPLES_PASSED"]);
    expect(report.overall.metrics).toEqual({ cer: 0, f1: 1, precision: 1, recall: 1 });
    expect(report.samples.every((result) => result.passed === true)).toBe(true);
  });

  it("fails when one sample is below the mark, however well the others read (a vertical failure is not averaged away)", async () => {
    const weakVertical = engine("weak-vertical", {
      "h-body": SAMPLES[2]?.reference ?? "",
      "v-body": "保育",
      "v-name": "うみの\n海野\nまもる",
    });

    const report = await evaluateEngine(weakVertical, SAMPLES, MIN_F1);

    expect(report.verdict).toBe("NOT_ACCURATE_ENOUGH");
    expect(report.reasons).toEqual(["SAMPLE_BELOW_MIN_F1"]);
    // Together the three samples would pass a mark of 0.9 on average, and they do not pass 0.95 where it matters.
    expect(report.byOrientation.find((group) => group.key === "vertical")?.allPassed).toBe(false);
    expect(report.byOrientation.find((group) => group.key === "horizontal")?.allPassed).toBe(true);
    expect(report.byKind.find((group) => group.key === "policy-body")?.allPassed).toBe(false);
    expect(report.samples.find((result) => result.sampleId === "v-body")?.passed).toBe(false);
  });

  it("passes a sample that is just over the mark and fails one that is just under it, by the same mark for every sample", async () => {
    // 40 characters. One wrong: precision and recall are 0.975. Three wrong: 0.925.
    const reference = "あ".repeat(39) + "い";
    const edge = sample({ id: "edge", reference });
    const over = await evaluateEngine(engine("a", { edge: `${"あ".repeat(39)}う` }), [edge], MIN_F1);
    const under = await evaluateEngine(engine("b", { edge: `${"あ".repeat(37)}ううう` }), [edge], MIN_F1);

    expect(over.samples[0]?.metrics?.f1).toBeCloseTo(0.975, 12);
    expect(over.samples[0]?.passed).toBe(true);
    expect(under.samples[0]?.metrics?.f1).toBeCloseTo(0.925, 12);
    expect(under.samples[0]?.passed).toBe(false);
    // A stricter mark fails what the standard mark passes.
    const strict = await evaluateEngine(engine("c", { edge: `${"あ".repeat(39)}う` }), [edge], 0.99);
    expect(strict.verdict).toBe("NOT_ACCURATE_ENOUGH");
  });

  it("can never pass on a reference that nobody checked (INCONCLUSIVE), but a measured miss still fails", async () => {
    const draft = [sample({ id: "d", reference: "海野まもる", referenceVerified: false })];

    const matches = await evaluateEngine(engine("m", { d: "海野まもる" }), draft, MIN_F1);
    const misses = await evaluateEngine(engine("n", { d: "海" }), draft, MIN_F1);

    expect(matches.verdict).toBe("INCONCLUSIVE");
    expect(matches.reasons).toEqual(["REFERENCE_UNVERIFIED"]);
    expect(matches.samples[0]).toMatchObject({ passed: false, referenceVerified: false });
    // A reading below the mark fails against any reference: checking the reference cannot raise it above a miss this large.
    expect(misses.verdict).toBe("NOT_ACCURATE_ENOUGH");
    expect(misses.reasons).toEqual(["REFERENCE_UNVERIFIED", "SAMPLE_BELOW_MIN_F1"]);
  });
});

describe("an engine that did not read", () => {
  it.each(["ENGINE_UNAVAILABLE", "REFUSED_BY_LIMIT", "TRANSMISSION_NOT_ALLOWED"] as const)(
    "is INCONCLUSIVE when %s: nothing was measured",
    async (code) => {
      const report = await evaluateEngine(engine("x", { "h-body": code }), [SAMPLES[2] as EvaluationSample], MIN_F1);

      expect(report.verdict).toBe("INCONCLUSIVE");
      expect(report.reasons).toEqual(["ENGINE_NOT_RUN"]);
      expect(report.samples[0]).toMatchObject({ counts: null, errorCode: code, metrics: null, passed: null });
    },
  );

  it.each(["ENGINE_FAILED", "RESPONSE_INVALID"] as const)("fails when %s: the engine was run and gave no usable reading", async (code) => {
    const report = await evaluateEngine(engine("x", { "h-body": code }), [SAMPLES[2] as EvaluationSample], MIN_F1);

    expect(report.verdict).toBe("NOT_ACCURATE_ENOUGH");
    expect(report.reasons).toEqual(["ENGINE_FAILED"]);
  });

  it("treats an engine that throws as a failed engine and goes on with the next sample", async () => {
    const throwing: EvaluationEngine = {
      id: "throws",
      location: "local",
      read: (input) => (input.id === "v-body" ? Promise.reject(new Error("boom")) : Promise.resolve({ ok: true, value: reading(input.reference) })),
    };

    const report = await evaluateEngine(throwing, SAMPLES, MIN_F1);

    expect(report.samples.map((result) => result.errorCode)).toEqual([null, "ENGINE_FAILED", null]);
    expect(report.verdict).toBe("NOT_ACCURATE_ENOUGH");
  });
});

describe("what is measured besides accuracy", () => {
  it("adds up the cost and the time, keeps the token counts, and counts the characters that could not be read", async () => {
    const paid = engine(
      "paid",
      { "h-body": SAMPLES[2]?.reference ?? "" },
      { costBasis: "ACTUAL_TOKENS", costMicroUsd: 250, unreadableChars: 2, usage: { inputTokens: 900, outputTokens: 40 } },
      "external",
    );

    const report = await evaluateEngine(paid, [SAMPLES[2] as EvaluationSample], MIN_F1);

    expect(report.location).toBe("external");
    expect(report.overall.costMicroUsd).toBe(250);
    expect(report.samples[0]).toMatchObject({
      costBasis: "ACTUAL_TOKENS",
      costMicroUsd: 250,
      unreadableChars: 2,
      usage: { inputTokens: 900, outputTokens: 40 },
    });
    expect(report.samples[0]?.elapsedMs).toBeGreaterThanOrEqual(0);
  });

  it("reports the vertical and the running-text groups that failed before, and leaves out a group with no sample", async () => {
    const report = await evaluateEngine(engine("p", Object.fromEntries(SAMPLES.map((entry) => [entry.id, entry.reference]))), SAMPLES, MIN_F1);

    expect(report.byOrientation.map((group) => group.key)).toEqual(["horizontal", "vertical"]);
    expect(report.byKind.map((group) => group.key)).toEqual(["name-heading", "policy-body"]);
    expect(report.byKind.find((group) => group.key === "policy-body")?.samples).toBe(2);
  });

  it("does not keep any text in the report", async () => {
    const report = await runEvaluation([engine("p", { "v-name": "うみの\n海野\nまもる" })], [SAMPLES[0] as EvaluationSample], {
      minF1: MIN_F1,
      now: () => new Date("2026-12-10T00:00:00.000Z"),
      runId: "run-1",
    });

    const json = JSON.stringify(report);
    expect(json).not.toContain("海野");
    expect(json).not.toContain("まもる");
    expect(report).toMatchObject({ generatedAt: "2026-12-10T00:00:00.000Z", minF1: 0.95, runId: "run-1", sampleCount: 1, schemaVersion: 1 });
  });
});

describe("decideVerdict", () => {
  const base: SampleResult = {
    costBasis: "LOCAL",
    costMicroUsd: 0,
    counts: { editDistance: 0, hypothesisChars: 1, matchedChars: 1, referenceChars: 1 },
    elapsedMs: 1,
    errorCode: null,
    kind: "policy-body",
    metrics: { cer: 0, f1: 1, precision: 1, recall: 1 },
    orderSuspect: false,
    orientation: "horizontal",
    origin: "SYNTHETIC",
    passed: true,
    referenceVerified: true,
    sampleId: "s",
    unreadableChars: 0,
    usage: null,
  };

  it("never passes a run with no sample", () => {
    expect(decideVerdict([], MIN_F1)).toEqual({ reasons: ["ENGINE_NOT_RUN"], verdict: "INCONCLUSIVE" });
  });

  it("puts a measured miss above an open question", () => {
    const miss: SampleResult = { ...base, metrics: { cer: 0.5, f1: 0.5, precision: 0.5, recall: 0.5 }, passed: false };
    const notRun: SampleResult = { ...base, counts: null, errorCode: "REFUSED_BY_LIMIT", metrics: null, passed: null };

    expect(decideVerdict([miss, notRun], MIN_F1)).toEqual({
      reasons: ["ENGINE_NOT_RUN", "SAMPLE_BELOW_MIN_F1"],
      verdict: "NOT_ACCURATE_ENOUGH",
    });
  });
});
