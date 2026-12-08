import {
  type CharCounts,
  type CharMetrics,
  countChars,
  isOrderSuspect,
  metricsOf,
  sumCounts,
} from "./metrics.js";
import {
  SAMPLE_KINDS,
  SAMPLE_ORIENTATIONS,
  type EngineFailureCode,
  type EvaluationEngine,
  type EvaluationSample,
  type SampleKind,
  type SampleOrientation,
} from "./evaluationTypes.js";

/**
 * Runs engines over the same samples and scores them with the same rules:
 * the order-free character F1 (as in `ocr compare`), precision, recall, the
 * character error rate, the time and the cost. Texts are never kept in the
 * report; it holds counts and numbers only.
 */

export type SampleResult = Readonly<{
  costBasis: "ACTUAL_TOKENS" | "LOCAL" | "NONE" | "WORST_CASE";
  costMicroUsd: number;
  counts: CharCounts | null;
  elapsedMs: number;
  errorCode: EngineFailureCode | null;
  kind: SampleKind;
  metrics: CharMetrics | null;
  orderSuspect: boolean;
  orientation: SampleOrientation;
  origin: EvaluationSample["origin"];
  /** `null` when the engine gave no reading. A missing reading never passes. */
  passed: boolean | null;
  referenceVerified: boolean;
  sampleId: string;
  unreadableChars: number;
  usage: Readonly<{ inputTokens: number; outputTokens: number }> | null;
}>;

export type GroupSummary = Readonly<{
  /** A sample that is not scored (the engine failed) fails its group. */
  allPassed: boolean;
  costMicroUsd: number;
  counts: CharCounts;
  elapsedMs: number;
  key: string;
  metrics: CharMetrics;
  samples: number;
}>;

export const VERDICTS = ["ACCURATE_ENOUGH", "INCONCLUSIVE", "NOT_ACCURATE_ENOUGH"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const VERDICT_REASONS = [
  "ALL_SAMPLES_PASSED",
  "ENGINE_FAILED",
  "ENGINE_NOT_RUN",
  "REFERENCE_UNVERIFIED",
  "SAMPLE_BELOW_MIN_F1",
] as const;
export type VerdictReason = (typeof VERDICT_REASONS)[number];

export type EngineReport = Readonly<{
  byKind: readonly GroupSummary[];
  byOrientation: readonly GroupSummary[];
  /** Vertical and policy-body groups are the ones that failed before; they are always reported. */
  engineId: string;
  location: "external" | "local";
  overall: GroupSummary;
  reasons: readonly VerdictReason[];
  samples: readonly SampleResult[];
  verdict: Verdict;
}>;

export type EvaluationReport = Readonly<{
  engines: readonly EngineReport[];
  generatedAt: string;
  minF1: number;
  runId: string;
  sampleCount: number;
  schemaVersion: 1;
}>;

/** Failures that say "nothing was measured" and not "the engine read it badly". */
const NOT_MEASURED: readonly EngineFailureCode[] = [
  "ENGINE_UNAVAILABLE",
  "REFUSED_BY_LIMIT",
  "TRANSMISSION_NOT_ALLOWED",
];

function summarise(key: string, results: readonly SampleResult[]): GroupSummary {
  const counts = sumCounts(results.flatMap((result) => (result.counts === null ? [] : [result.counts])));
  const metrics = metricsOf(counts);
  return {
    allPassed: results.length > 0 && results.every((result) => result.passed === true),
    costMicroUsd: results.reduce((sum, result) => sum + result.costMicroUsd, 0),
    counts,
    elapsedMs: results.reduce((sum, result) => sum + result.elapsedMs, 0),
    key,
    metrics,
    samples: results.length,
  };
}

/** Which verdict a set of results earns. The reasons name what decided it. */
export function decideVerdict(results: readonly SampleResult[], minF1: number): Readonly<{
  reasons: readonly VerdictReason[];
  verdict: Verdict;
}> {
  // Nothing was read, so nothing was shown: an empty run is never a pass.
  if (results.length === 0) {
    return { reasons: ["ENGINE_NOT_RUN"], verdict: "INCONCLUSIVE" };
  }
  const reasons: VerdictReason[] = [];
  if (results.some((result) => !result.referenceVerified)) {
    reasons.push("REFERENCE_UNVERIFIED");
  }
  const notMeasured = results.some((result) => result.errorCode !== null && NOT_MEASURED.includes(result.errorCode));
  if (notMeasured) {
    reasons.push("ENGINE_NOT_RUN");
  }
  const failed = results.some((result) => result.errorCode !== null && !NOT_MEASURED.includes(result.errorCode));
  if (failed) {
    reasons.push("ENGINE_FAILED");
  }
  const below = results.some((result) => result.metrics !== null && result.metrics.f1 < minF1);
  if (below) {
    reasons.push("SAMPLE_BELOW_MIN_F1");
  }

  // A reading that was measured below the mark fails whatever else is open: more checking cannot raise it.
  if (below || failed) {
    return { reasons, verdict: "NOT_ACCURATE_ENOUGH" };
  }
  if (reasons.length > 0) {
    return { reasons, verdict: "INCONCLUSIVE" };
  }
  return { reasons: ["ALL_SAMPLES_PASSED"], verdict: "ACCURATE_ENOUGH" };
}

async function runSample(engine: EvaluationEngine, sample: EvaluationSample, minF1: number): Promise<SampleResult> {
  const base = {
    kind: sample.kind,
    orientation: sample.orientation,
    origin: sample.origin,
    referenceVerified: sample.referenceVerified,
    sampleId: sample.id,
  } as const;

  const started = performance.now();
  let reading: Awaited<ReturnType<EvaluationEngine["read"]>>;
  try {
    reading = await engine.read(sample);
  } catch {
    reading = { ok: false, error: { code: "ENGINE_FAILED" } };
  }
  const elapsedMs = Math.round(performance.now() - started);

  if (!reading.ok) {
    return {
      ...base,
      costBasis: "NONE",
      costMicroUsd: 0,
      counts: null,
      elapsedMs,
      errorCode: reading.error.code,
      metrics: null,
      orderSuspect: false,
      passed: null,
      unreadableChars: 0,
      usage: null,
    };
  }

  const counts = countChars(sample.reference, reading.value.text);
  const metrics = metricsOf(counts);
  return {
    ...base,
    costBasis: reading.value.costBasis,
    costMicroUsd: reading.value.costMicroUsd,
    counts,
    elapsedMs,
    errorCode: null,
    metrics,
    orderSuspect: isOrderSuspect(counts),
    // A reference that nobody checked cannot show that a reading is accurate.
    passed: sample.referenceVerified && metrics.f1 >= minF1,
    unreadableChars: reading.value.unreadableChars,
    usage: reading.value.usage ?? null,
  };
}

function groups<T extends string>(
  results: readonly SampleResult[],
  keys: readonly T[],
  pick: (result: SampleResult) => T,
): GroupSummary[] {
  return keys.flatMap((key) => {
    const members = results.filter((result) => pick(result) === key);
    return members.length === 0 ? [] : [summarise(key, members)];
  });
}

export async function evaluateEngine(
  engine: EvaluationEngine,
  samples: readonly EvaluationSample[],
  minF1: number,
): Promise<EngineReport> {
  const results: SampleResult[] = [];
  // One sample at a time: engines hold models or a rate-limited client, and the times stay comparable.
  for (const sample of samples) {
    results.push(await runSample(engine, sample, minF1));
  }
  const { reasons, verdict } = decideVerdict(results, minF1);
  return {
    byKind: groups(results, SAMPLE_KINDS, (result) => result.kind),
    byOrientation: groups(results, SAMPLE_ORIENTATIONS, (result) => result.orientation),
    engineId: engine.id,
    location: engine.location,
    overall: summarise("overall", results),
    reasons,
    samples: results,
    verdict,
  };
}

export async function runEvaluation(
  engines: readonly EvaluationEngine[],
  samples: readonly EvaluationSample[],
  options: Readonly<{ minF1: number; now: () => Date; runId: string }>,
): Promise<EvaluationReport> {
  const reports: EngineReport[] = [];
  for (const engine of engines) {
    reports.push(await evaluateEngine(engine, samples, options.minF1));
  }
  return {
    engines: reports,
    generatedAt: options.now().toISOString(),
    minF1: options.minF1,
    runId: options.runId,
    sampleCount: samples.length,
    schemaVersion: 1,
  };
}
