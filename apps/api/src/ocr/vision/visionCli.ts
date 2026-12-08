import { join } from "node:path";

import { createPacer } from "../../analysis/pacer.js";
import {
  ALLOWED_BEDROCK_MODEL_IDS,
  createBedrockConverseClient,
  type BedrockConverseClient,
} from "../../aws/bedrockConverse.js";
import { formatUsd } from "../../aws/bedrockLimits.js";
import { createStoragePathConfig } from "../../config/paths.js";
import { createBedrockEvaluationEngine } from "../eval/bedrockEvaluationEngine.js";
import type { EvaluationEngine, EvaluationSample } from "../eval/evaluationTypes.js";
import { resolveMinF1 } from "../eval/metrics.js";
import { createPaddleEvaluationEngine } from "../eval/paddleEvaluationEngine.js";
import { createSegmentedPaddleEvaluationEngine } from "../eval/segmentedPaddleEvaluationEngine.js";
import { formatEvaluationReport, saveEvaluationReport } from "../eval/report.js";
import { runEvaluation } from "../eval/runner.js";
import { createSyntheticSamples } from "../eval/syntheticDataset.js";
import {
  formatReadingDiffLines,
  recordReadings,
  saveSyntheticReadings,
  type RecordedReading,
} from "../eval/syntheticReadings.js";
import { loadTrialSamples, parseRegionTags, type RegionTag } from "../eval/trialSamples.js";
import { OCR_MODEL_RELATIVE_DIRECTORY } from "../modelManifest.js";
import type { RecognitionStrategy } from "../ocrConfig.js";
import type { OcrSession } from "../ocrTypes.js";
import { createPaddleOcrEngine } from "../paddleOcrEngine.js";
import { createPdfjsPageRasterizer } from "../pdfjsPageRasterizer.js";
import {
  EVAL_MAX_OUTPUT_TOKENS,
  OCR_EVAL_APPROVAL_ENV,
  buildOcrEvalPlan,
  ocrEvalPlanDigest,
  type OcrEvalPlan,
  type PlanModel,
} from "./plan.js";
import { REVIEW_SHEET_FILE, buildReviewPack } from "./reviewPack.js";
import { runTranscribe } from "./transcribeCommand.js";
import type { OpenTransmissionGate } from "./transmissionGate.js";
import { MODEL_ALIASES, limitedClient, openGate, parseCostCap, parseFlags, type VisionCliOptions } from "./visionCommon.js";
import { createVisionTranscriber } from "./visionTranscriber.js";

/**
 * `npm run ocr-vision -- <command>`: the comparison of PaddleOCR with image recognition by Amazon Bedrock, and the
 * transcription of a real document. It is a command of its own on purpose: the analysis CLI (`npm run analysis`)
 * never calls Bedrock, and this one calls it only in the two ways that a person has allowed:
 *
 *  - pictures that this repository drew: only for the plan whose digest is in `BEDROCK_OCR_EVAL_APPROVAL`;
 *  - pictures of a real document: only through the transmission gate (terms of use confirmed in the Source
 *    Manifest, and a written approval for that document and that model).
 *
 * Without either, it prints what it would send and what that would cost, and sends nothing. It prints counts, IDs,
 * codes and costs only: never a key, an instruction, a picture or a text that was read. The one place where a text that
 * was read is kept is a local file of the run on the pictures that this repository drew (invented sentences); a run on
 * a real document keeps numbers only.
 */

const USAGE: readonly string[] = [
  "Usage: npm run ocr-vision -- <command>",
  "  plan [--models haiku|opus|both] [--samples <id,id>]",
  "                         Print the calls and the cost of the comparison on the pictures drawn by this repository. Sends nothing.",
  "  eval [--engines paddle,paddle-per-box,paddle-segmented,haiku,opus] [--samples <id,id>] [--min-f1 <0.95-1>] [--max-cost-usd <n>]",
  "       [--trial-file <file.pdf> --tags <id>=<horizontal|vertical>:<name-heading|policy-body|ruby>,... --source <sourceId> [--revision <rN>]]",
  "                         Score the engines on the same samples. Bedrock engines need an approval (see the plan).",
  "  transcribe --source <sourceId> [--revision <rN>] --page <n> --model haiku|opus [--max-cost-usd <n>] [--max-calls <n>]",
  "                         Read one page of a real document with Bedrock. Needs an open transmission gate.",
  "  review-pack --file <file.pdf> [--tags <id>=<horizontal|vertical>:<name-heading|policy-body|ruby>,...]",
  "                         Make the sheet (pictures, pages, typed texts, what to check, the ocr truth steps) with which a person checks the",
  "                         typed texts of a real document's regions. Local files only; sends nothing.",
];

function printUsage(write: (line: string) => void): number {
  for (const line of USAGE) {
    write(line);
  }
  return 1;
}

function modelsOfFlag(text: string | undefined): readonly PlanModel[] | null {
  const names = text === undefined ? ["haiku"] : text === "both" ? ["haiku", "opus"] : [text];
  const models: PlanModel[] = [];
  for (const name of names) {
    const modelId = Object.hasOwn(MODEL_ALIASES, name) ? MODEL_ALIASES[name] : undefined;
    if (modelId === undefined || !ALLOWED_BEDROCK_MODEL_IDS.includes(modelId)) {
      return null;
    }
    models.push({ modelId });
  }
  return models;
}

function selectSamples(
  samples: readonly EvaluationSample[],
  idsText: string | undefined,
): readonly EvaluationSample[] | null {
  if (idsText === undefined) {
    return samples;
  }
  const ids = idsText.split(",").map((id) => id.trim());
  const picked = ids.flatMap((id) => samples.filter((sample) => sample.id === id));
  return picked.length === ids.length && new Set(ids).size === ids.length ? picked : null;
}

export function printPlan(plan: OcrEvalPlan, digest: string, write: (line: string) => void): void {
  write(`plan version=${String(plan.version)} digest=${digest}`);
  write(`plan data kind=${plan.data.kind} realDocuments=${plan.data.realDocuments}`);
  write(`plan prompt version=${plan.prompt.version} digest=${plan.prompt.digest}`);
  for (const model of plan.models) {
    write(`plan model id=${model.modelId} thinking=${model.thinking}`);
  }
  write(
    `plan limits maxCalls=${String(plan.limits.maxCalls)} imagesPerCall=${String(plan.limits.imagesPerCall)} maxOutputTokens=${String(plan.limits.maxOutputTokens)} ` +
      `timeoutMs=${String(plan.limits.timeoutMs)} retries=0 stopAfterFailure=true`,
  );
  write(`plan pricing asOf=${plan.pricing.asOf} imageTokensCeiling=${String(plan.pricing.imageTokensCeiling)}`);
  for (const step of plan.steps) {
    write(
      `plan step id=${step.id} sample=${step.sampleId} model=${step.modelId} image=${String(step.imageWidth)}x${String(step.imageHeight)} bytes=${String(step.imageBytes)} ` +
        `imageSha256=${step.imageSha256} typicalInputTokens=${String(step.typicalInputTokens)} typicalOutputTokens=${String(step.typicalOutputTokens)} ` +
        `typicalUsd=${formatUsd(step.typicalMicroUsd)} worstCaseUsd=${formatUsd(step.worstCaseMicroUsd)}`,
    );
  }
  write(
    `plan total calls=${String(plan.totals.calls)} typicalUsd=${formatUsd(plan.totals.typicalMicroUsd)} worstCaseUsd=${formatUsd(plan.totals.worstCaseMicroUsd)}`,
  );
}

function loadSamples(options: VisionCliOptions): readonly EvaluationSample[] | null {
  const made = (options.samples ?? createSyntheticSamples)();
  if (!made.ok) {
    options.write(`code=SAMPLES_UNAVAILABLE reason=${made.error.code}`);
    return null;
  }
  return made.value;
}

function runPlan(argv: readonly string[], options: VisionCliOptions): number {
  const { write } = options;
  const parsed = parseFlags(argv, ["--models", "--samples"]);
  const models = parsed === null ? null : modelsOfFlag(parsed.values.get("--models"));
  if (parsed === null || parsed.positionals.length > 0 || models === null) {
    return printUsage(write);
  }
  const all = loadSamples(options);
  if (all === null) {
    return 1;
  }
  const samples = selectSamples(all, parsed.values.get("--samples"));
  if (samples === null || samples.length === 0) {
    write("code=SAMPLES_UNKNOWN");
    return 1;
  }
  const plan = buildOcrEvalPlan(samples, models);
  if (plan === undefined) {
    write("code=PLAN_UNAVAILABLE");
    return 1;
  }
  const digest = ocrEvalPlanDigest(plan);
  printPlan(plan, digest, write);
  const approval = options.environment[OCR_EVAL_APPROVAL_ENV]?.trim();
  write(
    approval === digest
      ? "plan approval=MATCHES (a run with this plan may send the pictures above)"
      : `code=OCR_EVAL_NOT_APPROVED approve-with=${OCR_EVAL_APPROVAL_ENV}=${digest} sent=none`,
  );
  return 0;
}

const EVAL_VALUE_FLAGS = ["--engines", "--samples", "--min-f1", "--max-cost-usd", "--trial-file", "--tags", "--source", "--revision"] as const;
const KNOWN_ENGINES = ["paddle", "paddle-per-box", "paddle-segmented", "haiku", "opus"] as const;

async function runEval(argv: readonly string[], options: VisionCliOptions): Promise<number> {
  const { write } = options;
  const parsed = parseFlags(argv, EVAL_VALUE_FLAGS);
  if (parsed === null || parsed.positionals.length > 0) {
    return printUsage(write);
  }
  const engineNames = (parsed.values.get("--engines") ?? "paddle").split(",").map((name) => name.trim());
  if (
    engineNames.some((name) => !(KNOWN_ENGINES as readonly string[]).includes(name)) ||
    new Set(engineNames).size !== engineNames.length
  ) {
    return printUsage(write);
  }
  const minF1Text = parsed.values.get("--min-f1");
  const minF1 = resolveMinF1(minF1Text === undefined ? undefined : Number(minF1Text));
  if (!minF1.ok) {
    // The pass mark is the one of `ocr compare`. It can be raised and never lowered.
    write(`code=${minF1.error.code}`);
    return 1;
  }
  const costCap = parseCostCap(parsed.values.get("--max-cost-usd"));
  if (costCap === null) {
    write("code=MAX_COST_INVALID");
    return 1;
  }

  const storage = createStoragePathConfig(options.workspaceRoot);
  const trialFile = parsed.values.get("--trial-file");
  let samples: readonly EvaluationSample[];
  if (trialFile === undefined) {
    const all = loadSamples(options);
    const picked = all === null ? null : selectSamples(all, parsed.values.get("--samples"));
    if (picked === null || picked.length === 0) {
      write("code=SAMPLES_UNKNOWN");
      return 1;
    }
    samples = picked;
  } else {
    const tags = parseRegionTags(parsed.values.get("--tags") ?? "");
    if (tags === undefined) {
      write("code=TAG_INVALID");
      return 1;
    }
    const loaded = await loadTrialSamples({
      file: trialFile,
      rasterizer: options.rasterizer ?? createPdfjsPageRasterizer(),
      tags,
      workspaceRoot: options.workspaceRoot,
    });
    if (!loaded.ok) {
      write(`code=TRIAL_SAMPLES_${loaded.error.code}`);
      return 1;
    }
    samples = loaded.value;
  }

  const now = options.now ?? ((): Date => new Date());
  const notes: string[] = [];
  const sessions: OcrSession[] = [];
  const engines: EvaluationEngine[] = [];
  try {
    // PaddleOCR runs here, on this machine.
    for (const name of engineNames.filter((candidate) => candidate.startsWith("paddle"))) {
      const strategy: RecognitionStrategy = name === "paddle-per-box" ? "per-box" : "per-line";
      const start =
        options.createPaddleSession ??
        ((chosen: RecognitionStrategy) =>
          createPaddleOcrEngine({
            modelRoot: join(storage.realDataRoot, ...OCR_MODEL_RELATIVE_DIRECTORY.split("/")),
            strategy: chosen,
          }));
      const session = await start(strategy);
      if (!session.ok) {
        write(`code=ENGINE_START_FAILED engine=${name} reason=${session.error.code}`);
        return 1;
      }
      sessions.push(session.value);
      engines.push(
        name === "paddle-segmented"
          ? createSegmentedPaddleEvaluationEngine(session.value)
          : createPaddleEvaluationEngine(session.value),
      );
    }

    // Bedrock: only when a person has allowed what is sent.
    const bedrockModels: PlanModel[] = engineNames.flatMap((name) => {
      const modelId = Object.hasOwn(MODEL_ALIASES, name) ? MODEL_ALIASES[name] : undefined;
      return modelId === undefined ? [] : [{ modelId }];
    });
    if (bedrockModels.length > 0) {
      const synthetic = samples.every((sample) => sample.origin === "SYNTHETIC");
      let allowedModels: readonly string[] = [];
      const gates: OpenTransmissionGate[] = [];
      if (synthetic) {
        const plan = buildOcrEvalPlan(samples, bedrockModels);
        if (plan === undefined) {
          write("code=PLAN_UNAVAILABLE");
          return 1;
        }
        const digest = ocrEvalPlanDigest(plan);
        printPlan(plan, digest, write);
        if (plan.totals.worstCaseMicroUsd > costCap) {
          write(`code=PLAN_OVER_BUDGET worstCaseUsd=${formatUsd(plan.totals.worstCaseMicroUsd)} maxCostUsd=${formatUsd(costCap)}`);
          return 1;
        }
        if (options.environment[OCR_EVAL_APPROVAL_ENV]?.trim() === digest) {
          allowedModels = bedrockModels.map((model) => model.modelId);
        } else {
          notes.push(`code=OCR_EVAL_NOT_APPROVED approve-with=${OCR_EVAL_APPROVAL_ENV}=${digest} sent=none`);
        }
      } else {
        const sourceId = parsed.values.get("--source");
        const revision = parsed.values.get("--revision");
        const sha256 = samples.find((sample) => sample.documentSha256 !== undefined)?.documentSha256;
        if (sourceId === undefined || sha256 === undefined) {
          write("code=SOURCE_REQUIRED (a real document is sent only through the transmission gate: give --source)");
          return 1;
        }
        for (const model of bedrockModels) {
          const gate = await openGate({
            contentSha256: sha256,
            modelId: model.modelId,
            realDataRoot: storage.realDataRoot,
            sourceId,
            ...(revision === undefined ? {} : { revision }),
          });
          if (gate.ok) {
            gates.push(gate.value);
          } else {
            notes.push(`code=TRANSMISSION_REFUSED model=${model.modelId} reasons=${gate.error.join(",")} sent=none`);
          }
        }
        allowedModels = gates.map((gate) => gate.modelId);
      }

      if (allowedModels.length > 0) {
        const makeClient =
          options.createClient ?? ((): BedrockConverseClient => createBedrockConverseClient({ environment: options.environment }));
        const client = limitedClient(
          makeClient(),
          { maxCalls: samples.length * allowedModels.length, maxCostMicroUsd: costCap },
          options.pacer ?? createPacer(),
        );
        for (const modelId of allowedModels) {
          // The approved plan says how long an answer may be; the pictures drawn by this repository are short.
          const transcriber = createVisionTranscriber({ client, modelId, ...(synthetic ? { maxTokens: EVAL_MAX_OUTPUT_TOKENS } : {}) });
          engines.push(createBedrockEvaluationEngine(transcriber, { gates }));
        }
      }
    }

    const runId = now().toISOString().replaceAll(/[-:.]/gu, "");
    // What was read is kept only for the pictures that this repository drew. A run on a real document keeps numbers only.
    const keepReadings = samples.every((sample) => sample.origin === "SYNTHETIC");
    const readings: RecordedReading[] = [];
    const report = await runEvaluation(
      keepReadings ? engines.map((engine) => recordReadings(engine, readings)) : engines,
      samples,
      { minF1: minF1.value, now, runId },
    );
    for (const line of formatEvaluationReport(report)) {
      write(line);
    }
    for (const line of formatReadingDiffLines(readings)) {
      write(line);
    }
    for (const note of notes) {
      write(note);
    }
    try {
      const saved = await saveEvaluationReport({
        realDataRoot: storage.realDataRoot,
        report,
        ...(options.operations === undefined ? {} : { operations: options.operations }),
      });
      write(`Report saved: data/real/${saved} (numbers only; local, not tracked by Git)`);
      if (keepReadings) {
        const savedReadings = await saveSyntheticReadings({
          readings,
          realDataRoot: storage.realDataRoot,
          runId,
          ...(options.operations === undefined ? {} : { operations: options.operations }),
        });
        write(`Readings saved: data/real/${savedReadings} (text of the invented sentences only; local, not tracked by Git)`);
      }
    } catch {
      write("code=REPORT_WRITE_FAILED");
      return 1;
    }
    return report.engines.length > 0 && report.engines.every((engine) => engine.verdict === "ACCURATE_ENOUGH") ? 0 : 1;
  } finally {
    for (const session of sessions) {
      await session.close?.();
    }
  }
}

async function runReviewPack(argv: readonly string[], options: VisionCliOptions): Promise<number> {
  const { write } = options;
  const parsed = parseFlags(argv, ["--file", "--tags"]);
  const file = parsed?.values.get("--file");
  if (parsed === null || parsed.positionals.length > 0 || file === undefined) {
    return printUsage(write);
  }
  const tagsText = parsed.values.get("--tags");
  const tags = tagsText === undefined ? new Map<string, RegionTag>() : parseRegionTags(tagsText);
  if (tags === undefined) {
    write("code=TAG_INVALID");
    return 1;
  }
  const made = await buildReviewPack({
    file,
    rasterizer: options.rasterizer ?? createPdfjsPageRasterizer(),
    tags,
    workspaceRoot: options.workspaceRoot,
    ...(tagsText === undefined ? {} : { tagsArgument: tagsText }),
    ...(options.operations === undefined ? {} : { operations: options.operations }),
  });
  if (!made.ok) {
    write(`code=REVIEW_PACK_${made.error.code}`);
    return 1;
  }
  write(
    `Review pack: regions=${String(made.value.regions.length)} ${made.value.regions
      .map((region) => `${region.id}=${region.state}(page ${String(region.page)}, ${String(region.chars)} chars)`)
      .join(" ")} files=${String(made.value.files.length)}`,
  );
  write(`Sheet: data/real/${made.value.directory}/${REVIEW_SHEET_FILE} (local only, not tracked by Git; nothing was sent anywhere)`);
  return 0;
}

export async function runOcrVisionCli(options: VisionCliOptions): Promise<number> {
  const [command, ...rest] = options.argv;
  if (command === "plan") {
    return runPlan(rest, options);
  }
  if (command === "review-pack") {
    return runReviewPack(rest, options);
  }
  if (command === "eval") {
    return runEval(rest, options);
  }
  if (command === "transcribe") {
    return runTranscribe(rest, options);
  }
  return printUsage(options.write);
}
