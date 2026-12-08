import { mkdir } from "node:fs/promises";

import { formatUsd } from "../../aws/bedrockLimits.js";
import type { AtomicFileOperationOverrides } from "../../store/atomicFiles.js";
import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";
import type { EngineReport, EvaluationReport, GroupSummary, SampleResult } from "./runner.js";

/**
 * The report of a comparison: numbers, names of samples and engines, and codes. It holds no text of a
 * document and no text that an engine read, so it can be printed and kept without exposing a document.
 */

function fixed(value: number): string {
  return value.toFixed(3);
}

function groupLine(label: string, group: GroupSummary): string {
  return (
    `  ${label} samples=${String(group.samples)} f1=${fixed(group.metrics.f1)} precision=${fixed(group.metrics.precision)} ` +
    `recall=${fixed(group.metrics.recall)} cer=${fixed(group.metrics.cer)} referenceChars=${String(group.counts.referenceChars)} ` +
    `elapsedMs=${String(group.elapsedMs)} costUsd=${formatUsd(group.costMicroUsd)} allPassed=${String(group.allPassed)}`
  );
}

function sampleLine(result: SampleResult): string {
  const score =
    result.metrics === null
      ? `error=${result.errorCode ?? "NONE"}`
      : `f1=${fixed(result.metrics.f1)} precision=${fixed(result.metrics.precision)} recall=${fixed(result.metrics.recall)} cer=${fixed(result.metrics.cer)}`;
  const tokens = result.usage === null ? "" : ` inputTokens=${String(result.usage.inputTokens)} outputTokens=${String(result.usage.outputTokens)}`;
  return (
    `  sample id=${result.sampleId} orientation=${result.orientation} kind=${result.kind} origin=${result.origin} ${score} ` +
    `passed=${result.passed === null ? "-" : String(result.passed)} unreadableChars=${String(result.unreadableChars)}${result.orderSuspect ? " READING_ORDER_SUSPECT" : ""} ` +
    `elapsedMs=${String(result.elapsedMs)} costUsd=${formatUsd(result.costMicroUsd)} costBasis=${result.costBasis}${tokens}`
  );
}

export function formatEngineReport(report: EngineReport): string[] {
  return [
    `Engine id=${report.engineId} location=${report.location} verdict=${report.verdict} reasons=${report.reasons.join(",")}`,
    groupLine("overall      ", report.overall),
    ...report.byOrientation.map((group) => groupLine(`orientation=${group.key}`.padEnd(13), group)),
    ...report.byKind.map((group) => groupLine(`kind=${group.key}`.padEnd(13), group)),
    ...report.samples.map(sampleLine),
  ];
}

/** One line per engine for the groups that matter most: all samples, vertical text, and the running text of a policy. */
export function formatComparisonSummary(report: EvaluationReport): string[] {
  const pick = (groups: readonly GroupSummary[], key: string): string => {
    const group = groups.find((entry) => entry.key === key);
    return group === undefined ? "-" : fixed(group.metrics.f1);
  };
  return report.engines.map(
    (engine) =>
      `Summary engine=${engine.engineId} verdict=${engine.verdict} f1=${fixed(engine.overall.metrics.f1)} ` +
      `precision=${fixed(engine.overall.metrics.precision)} recall=${fixed(engine.overall.metrics.recall)} cer=${fixed(engine.overall.metrics.cer)} ` +
      `verticalF1=${pick(engine.byOrientation, "vertical")} horizontalF1=${pick(engine.byOrientation, "horizontal")} ` +
      `policyBodyF1=${pick(engine.byKind, "policy-body")} nameHeadingF1=${pick(engine.byKind, "name-heading")} rubyF1=${pick(engine.byKind, "ruby")} ` +
      `elapsedMs=${String(engine.overall.elapsedMs)} costUsd=${formatUsd(engine.overall.costMicroUsd)}`,
  );
}

export function formatEvaluationReport(report: EvaluationReport): string[] {
  return [
    `OCR comparison runId=${report.runId} samples=${String(report.sampleCount)} minF1=${String(report.minF1)} engines=${String(report.engines.length)}`,
    ...report.engines.flatMap(formatEngineReport),
    ...formatComparisonSummary(report),
  ];
}

export const EVALUATION_REPORT_DIRECTORY = "ocr-eval";

/** Saves the report below `data/real/ocr-eval/<runId>/report.json`. Returns the relative path of the file. */
export async function saveEvaluationReport(
  input: Readonly<{
    operations?: AtomicFileOperationOverrides;
    realDataRoot: string;
    report: EvaluationReport;
  }>,
): Promise<string> {
  const relativePath = `${EVALUATION_REPORT_DIRECTORY}/${input.report.runId}/report.json`;
  await mkdir(input.realDataRoot, { recursive: true });
  await atomicReplaceFile({
    allowedRoot: input.realDataRoot,
    bytes: new TextEncoder().encode(`${JSON.stringify(input.report, null, 2)}\n`),
    relativePath,
    ...(input.operations === undefined ? {} : { operations: input.operations }),
  });
  return relativePath;
}
