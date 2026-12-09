import { describe, expect, it } from "vitest";

import { headerOnlyPng } from "../../../../../tests/harness/ocr-vision/images.js";
import { CONVERSE_VISION_MAX_TOKENS } from "../../aws/bedrockConverse.js";
import { INPUT_TOKENS_PER_IMAGE_CEILING, MODEL_PRICE_USD_PER_MILLION_TOKENS, worstCaseMicroUsd } from "../../aws/bedrockLimits.js";
import type { EvaluationSample } from "../eval/evaluationTypes.js";
import { FULL_PAGE } from "../ocrTypes.js";
import { EVAL_MAX_OUTPUT_TOKENS, OCR_EVAL_PLAN_VERSION, buildOcrEvalPlan, ocrEvalPlanDigest } from "./plan.js";
import { VISION_PROMPT_VERSION, VISION_SYSTEM_PROMPT, buildVisionUserText, visionPromptDigest } from "./prompt.js";

const HAIKU = "jp.anthropic.claude-haiku-5-5";
const OPUS = "jp.anthropic.claude-opus-5-5";

function sample(id: string, width: number, height: number, reference: string, overrides: Partial<EvaluationSample> = {}): EvaluationSample {
  return {
    id,
    image: { dpi: 300, height, page: 1, png: headerOnlyPng(width, height, 500), region: FULL_PAGE, width },
    kind: "policy-body",
    orientation: "horizontal",
    origin: "SYNTHETIC",
    reference,
    referenceVerified: true,
    ...overrides,
  };
}

const SAMPLES = [sample("a", 640, 900, "うみの\n海野\nまもる"), sample("b", 1100, 330, "産業の振興と雇用の確保に取り組みます。")];

describe("the plan of a run against the real service", () => {
  it("lists one call for every sample and model, with the limits that the run holds itself to", () => {
    const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }, { modelId: OPUS }]);

    expect(plan).toBeDefined();
    if (plan === undefined) {
      return;
    }
    expect(plan.version).toBe(OCR_EVAL_PLAN_VERSION);
    expect(plan.steps.map((step) => [step.id, step.sampleId, step.modelId])).toEqual([
      ["V1", "a", HAIKU],
      ["V2", "b", HAIKU],
      ["V3", "a", OPUS],
      ["V4", "b", OPUS],
    ]);
    expect(plan.totals.calls).toBe(4);
    expect(plan.limits).toEqual({
      imagesPerCall: 1,
      maxCalls: 4,
      maxOutputTokens: EVAL_MAX_OUTPUT_TOKENS,
      retries: 0,
      stopAfterFailure: true,
      timeoutMs: 60_000,
    });
    expect(plan.data).toEqual({ kind: "SYNTHETIC", realDocuments: "none" });
    expect(plan.prompt).toEqual({ digest: visionPromptDigest(), version: VISION_PROMPT_VERSION });
    expect(plan.models).toEqual([
      { modelId: HAIKU, thinking: "DISABLED" },
      { modelId: OPUS, thinking: "ADAPTIVE_LOW" },
    ]);
    expect(plan.pricing.prices[HAIKU]).toEqual({
      inputUsdPerMillion: MODEL_PRICE_USD_PER_MILLION_TOKENS[HAIKU]?.input,
      outputUsdPerMillion: MODEL_PRICE_USD_PER_MILLION_TOKENS[HAIKU]?.output,
    });
  });

  it("gives the typical cost and the worst case of each call, the worst case being the ceiling that the run is capped at", () => {
    const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }, { modelId: OPUS }]);
    if (plan === undefined) {
      throw new Error("no plan");
    }

    const promptChars = VISION_SYSTEM_PROMPT.length + buildVisionUserText({ orientation: "vertical" }).length;
    for (const step of plan.steps) {
      expect(step.worstCaseMicroUsd).toBe(worstCaseMicroUsd(step.modelId, promptChars, { imageCount: 1, maxTokens: EVAL_MAX_OUTPUT_TOKENS }));
      expect(step.typicalMicroUsd).toBeGreaterThan(0);
      expect(step.typicalMicroUsd).toBeLessThan(step.worstCaseMicroUsd);
      expect(step.typicalInputTokens).toBeLessThan(INPUT_TOKENS_PER_IMAGE_CEILING + promptChars * 2);
      expect(step.typicalOutputTokens).toBeLessThanOrEqual(EVAL_MAX_OUTPUT_TOKENS);
    }
    expect(plan.totals.typicalMicroUsd).toBe(plan.steps.reduce((sum, step) => sum + step.typicalMicroUsd, 0));
    expect(plan.totals.worstCaseMicroUsd).toBe(plan.steps.reduce((sum, step) => sum + step.worstCaseMicroUsd, 0));
    // The larger model costs 40 times as much for the same picture (4.4 against 0.11 and 22 against 0.55).
    const [haiku, , opus] = plan.steps;
    expect(opus?.typicalMicroUsd ?? 0).toBeGreaterThanOrEqual((haiku?.typicalMicroUsd ?? 0) * 39);
  });

  it("estimates the picture by its size after it is made to fit, and never above the ceiling of a picture", () => {
    const small = buildOcrEvalPlan([sample("s", 100, 100, "あ")], [{ modelId: HAIKU }]);
    const huge = buildOcrEvalPlan([sample("h", 8000, 8000, "あ")], [{ modelId: HAIKU }]);

    // 100 x 100 / 750 = 14 tokens for the picture; the instruction is the rest.
    const promptChars = VISION_SYSTEM_PROMPT.length + buildVisionUserText({ orientation: "vertical" }).length;
    expect(small?.steps[0]?.typicalInputTokens).toBe(14 + Math.ceil(promptChars * 1.2));
    // 8,000 x 8,000 is drawn at 2,000 x 2,000 (5,334 tokens by size), which is over the ceiling of a picture.
    expect(huge?.steps[0]?.typicalInputTokens).toBe(INPUT_TOKENS_PER_IMAGE_CEILING + Math.ceil(promptChars * 1.2));
  });

  it("is the same plan, with the same digest, for the same input, and another digest for any change", () => {
    const first = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }]);
    const again = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }]);
    if (first === undefined || again === undefined) {
      throw new Error("no plan");
    }
    const digest = ocrEvalPlanDigest(first);

    expect(digest).toMatch(/^[0-9a-f]{64}$/u);
    expect(ocrEvalPlanDigest(again)).toBe(digest);

    const otherModel = buildOcrEvalPlan(SAMPLES, [{ modelId: OPUS }]);
    const otherSamples = buildOcrEvalPlan([SAMPLES[0] as EvaluationSample], [{ modelId: HAIKU }]);
    const otherPicture = buildOcrEvalPlan(
      [sample("a", 640, 900, "うみの\n海野\nまもる", { image: { ...(SAMPLES[0] as EvaluationSample).image, png: headerOnlyPng(640, 900, 501) } }), SAMPLES[1] as EvaluationSample],
      [{ modelId: HAIKU }],
    );
    const otherLimit = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }], { maxOutputTokens: 1000 });
    for (const changed of [otherModel, otherSamples, otherPicture, otherLimit]) {
      expect(changed).toBeDefined();
      expect(ocrEvalPlanDigest(changed as never)).not.toBe(digest);
    }
  });

  it("never lets the answer limit of a plan go over the limit of a transcription", () => {
    const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }], { maxOutputTokens: 999_999 });

    expect(plan?.limits.maxOutputTokens).toBe(CONVERSE_VISION_MAX_TOKENS);
  });

  it("makes no plan for a picture of a real document, or a model that has no price", () => {
    expect(buildOcrEvalPlan([sample("r", 100, 100, "あ", { origin: "TYPED_REAL_DOCUMENT" })], [{ modelId: HAIKU }])).toBeUndefined();
    expect(buildOcrEvalPlan(SAMPLES, [{ modelId: "anthropic.unknown" }])).toBeUndefined();
  });
});
