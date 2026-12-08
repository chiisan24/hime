import { encodeCanonicalJson, sha256Hex } from "@ehime-vote-navigator/domain";

import {
  CONVERSE_VISION_MAX_TOKENS,
  CONVERSE_VISION_TIMEOUT_MS,
  thinkingLabelOf,
  type ConverseThinking,
} from "../../aws/bedrockConverse.js";
import {
  INPUT_TOKENS_PER_IMAGE_CEILING,
  MODEL_PRICE_USD_PER_MILLION_TOKENS,
  PRICE_TABLE_AS_OF,
  microUsdOf,
  priceOf,
  worstCaseMicroUsd,
} from "../../aws/bedrockLimits.js";
import { countChars } from "../eval/metrics.js";
import type { EvaluationSample } from "../eval/evaluationTypes.js";
import { DEFAULT_MAX_SIDE_PX } from "./fitImage.js";
import { VISION_PROMPT_VERSION, VISION_SYSTEM_PROMPT, buildVisionUserText, visionPromptDigest } from "./prompt.js";
import { defaultThinkingFor } from "./visionTranscriber.js";

/**
 * The plan of a comparison run against the real Amazon Bedrock: which pictures go to which model, how many calls,
 * and what they may cost. It is made without a client and without a key, so making it sends nothing. A person approves
 * the plan by its digest (`BEDROCK_OCR_EVAL_APPROVAL`); a plan that differs by one character (a picture, a model, the
 * limit of the answer) has another digest and needs another approval.
 *
 * Two costs are given for every call. The typical cost is an estimate: about 1.2 tokens for a character of the
 * instruction, the picture by its size (width x height / 750 tokens, at most the ceiling), and an answer of about 1.5 tokens
 * for every character of the true text plus the shape of the JSON. The worst case is the ceiling that the run holds itself
 * to: the largest input the limits allow and the full answer limit. The bill is neither: the service reports the tokens.
 */

export const OCR_EVAL_PLAN_VERSION = 1;
export const OCR_EVAL_APPROVAL_ENV = "BEDROCK_OCR_EVAL_APPROVAL";

/** The limit of the answer for the comparison of short samples. A transcription of a real page may use up to `CONVERSE_VISION_MAX_TOKENS`. */
export const EVAL_MAX_OUTPUT_TOKENS = 1_500;

const TOKENS_PER_PROMPT_CHAR = 1.2;
const TOKENS_PER_ANSWER_CHAR = 1.5;
const JSON_TOKENS_PER_LINE = 24;
const JSON_FIXED_TOKENS = 12;
/** A picture counts about width x height / 750 tokens. */
const PIXELS_PER_IMAGE_TOKEN = 750;

export type PlanStep = Readonly<{
  id: string;
  imageBytes: number;
  imageHeight: number;
  imageSha256: string;
  imageWidth: number;
  modelId: string;
  sampleId: string;
  typicalInputTokens: number;
  typicalMicroUsd: number;
  typicalOutputTokens: number;
  worstCaseMicroUsd: number;
}>;

export type OcrEvalPlan = Readonly<{
  /** The data are drawn by this repository from invented text; no real document is in the plan. */
  data: Readonly<{ kind: "SYNTHETIC"; realDocuments: "none" }>;
  limits: Readonly<{
    imagesPerCall: 1;
    maxCalls: number;
    maxOutputTokens: number;
    retries: 0;
    stopAfterFailure: true;
    timeoutMs: number;
  }>;
  models: readonly Readonly<{ modelId: string; thinking: string }>[];
  pricing: Readonly<{
    asOf: string;
    imageTokensCeiling: number;
    prices: Readonly<Record<string, Readonly<{ inputUsdPerMillion: number; outputUsdPerMillion: number }>>>;
  }>;
  prompt: Readonly<{ digest: string; version: string }>;
  steps: readonly PlanStep[];
  totals: Readonly<{ calls: number; typicalMicroUsd: number; worstCaseMicroUsd: number }>;
  version: typeof OCR_EVAL_PLAN_VERSION;
}>;

export type PlanModel = Readonly<{ modelId: string; thinking?: ConverseThinking }>;

function sizeAfterFit(width: number, height: number): Readonly<{ height: number; width: number }> {
  const longSide = Math.max(width, height);
  if (longSide <= DEFAULT_MAX_SIDE_PX) {
    return { height, width };
  }
  const scale = DEFAULT_MAX_SIDE_PX / longSide;
  return { height: Math.max(1, Math.round(height * scale)), width: Math.max(1, Math.round(width * scale)) };
}

/** The plan for the samples (all synthetic) and the models. Returns `undefined` for a model that has no price (it cannot be capped). */
export function buildOcrEvalPlan(
  samples: readonly EvaluationSample[],
  models: readonly PlanModel[],
  options: Readonly<{ maxOutputTokens?: number }> = {},
): OcrEvalPlan | undefined {
  if (samples.some((sample) => sample.origin !== "SYNTHETIC")) {
    // A plan is for pictures that this repository drew. A real document goes through the transmission gate instead.
    return undefined;
  }
  const maxOutputTokens = Math.min(options.maxOutputTokens ?? EVAL_MAX_OUTPUT_TOKENS, CONVERSE_VISION_MAX_TOKENS);
  const promptChars = VISION_SYSTEM_PROMPT.length + buildVisionUserText({ orientation: "vertical" }).length;

  const steps: PlanStep[] = [];
  for (const model of models) {
    const price = priceOf(model.modelId);
    if (price === undefined) {
      return undefined;
    }
    for (const sample of samples) {
      const sent = sizeAfterFit(sample.image.width, sample.image.height);
      const imageTokens = Math.min(
        INPUT_TOKENS_PER_IMAGE_CEILING,
        Math.ceil((sent.width * sent.height) / PIXELS_PER_IMAGE_TOKEN),
      );
      const typicalInputTokens = imageTokens + Math.ceil(promptChars * TOKENS_PER_PROMPT_CHAR);
      const answerLines = sample.reference.split("\n").length;
      const typicalOutputTokens = Math.min(
        maxOutputTokens,
        Math.ceil(countChars(sample.reference, "").referenceChars * TOKENS_PER_ANSWER_CHAR) +
          answerLines * JSON_TOKENS_PER_LINE +
          JSON_FIXED_TOKENS,
      );
      steps.push({
        id: `V${steps.length + 1}`,
        imageBytes: sample.image.png.length,
        imageHeight: sample.image.height,
        imageSha256: sha256Hex(sample.image.png),
        imageWidth: sample.image.width,
        modelId: model.modelId,
        sampleId: sample.id,
        typicalInputTokens,
        typicalMicroUsd: microUsdOf(price, { inputTokens: typicalInputTokens, outputTokens: typicalOutputTokens }),
        typicalOutputTokens,
        worstCaseMicroUsd:
          worstCaseMicroUsd(model.modelId, promptChars, { imageCount: 1, maxTokens: maxOutputTokens }) ?? 0,
      });
    }
  }

  const prices: Record<string, { inputUsdPerMillion: number; outputUsdPerMillion: number }> = {};
  for (const model of models) {
    const price = MODEL_PRICE_USD_PER_MILLION_TOKENS[model.modelId];
    if (price !== undefined) {
      prices[model.modelId] = { inputUsdPerMillion: price.input, outputUsdPerMillion: price.output };
    }
  }

  return {
    data: { kind: "SYNTHETIC", realDocuments: "none" },
    limits: {
      imagesPerCall: 1,
      maxCalls: steps.length,
      maxOutputTokens,
      retries: 0,
      stopAfterFailure: true,
      timeoutMs: CONVERSE_VISION_TIMEOUT_MS,
    },
    models: models.map((model) => ({
      modelId: model.modelId,
      thinking: thinkingLabelOf(model.thinking ?? defaultThinkingFor(model.modelId)),
    })),
    pricing: { asOf: PRICE_TABLE_AS_OF, imageTokensCeiling: INPUT_TOKENS_PER_IMAGE_CEILING, prices },
    prompt: { digest: visionPromptDigest(), version: VISION_PROMPT_VERSION },
    steps,
    totals: {
      calls: steps.length,
      typicalMicroUsd: steps.reduce((sum, step) => sum + step.typicalMicroUsd, 0),
      worstCaseMicroUsd: steps.reduce((sum, step) => sum + step.worstCaseMicroUsd, 0),
    },
    version: OCR_EVAL_PLAN_VERSION,
  };
}

/** The digest that a person approves. The same plan has the same digest; any change of the plan has another. */
export function ocrEvalPlanDigest(plan: OcrEvalPlan): string {
  return sha256Hex(encodeCanonicalJson(plan));
}
