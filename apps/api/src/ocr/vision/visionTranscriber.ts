import { sha256Hex, type Result } from "@ehime-vote-navigator/domain";

import {
  CONVERSE_VISION_MAX_TOKENS,
  THINKING_DISABLED_MODEL_IDS,
  thinkingLabelOf,
  type BedrockConverseClient,
  type ConverseThinking,
  type ConverseUsage,
} from "../../aws/bedrockConverse.js";
import { microUsdOf, priceOf, worstCaseMicroUsd } from "../../aws/bedrockLimits.js";
import type { PageImage } from "../ocrTypes.js";
import { fitImageForConverse } from "./fitImage.js";
import { parseTranscription, transcriptionText, type Transcription } from "./parseTranscription.js";
import {
  VISION_PROMPT_VERSION,
  VISION_SYSTEM_PROMPT,
  buildVisionUserText,
  visionPromptDigest,
  type VisionHint,
} from "./prompt.js";

/**
 * Reads a picture of text with a Claude model through the Converse API and copies what it sees.
 * It makes no judgement of its own: it sends the picture and the fixed instruction (`prompt.ts`),
 * refuses any answer that is not the one JSON shape, and keeps the counts that the service reports.
 * What comes back is a candidate transcription: it is never taken for the text of the document until
 * a person has checked it against the original.
 *
 * The client it is given decides where and under what limits the request goes (the limits of the
 * run: calls, cost, no call after a failure). This code does not read a key, a region or a setting
 * of AWS, and it changes none.
 */

export type VisionError = Readonly<{
  code:
    | "CLIENT_ERROR"
    | "CONFIG_NOT_READY"
    | "IMAGE_TOO_LARGE"
    | "IMAGE_UNREADABLE"
    | "REFUSED_BY_LIMIT"
    | "RESPONSE_INVALID"
    | "TRUNCATED";
  /** The code of the client for a failure of the call (`HTTP_ERROR`, `TIMEOUT`, ...). A fixed word, never a message. */
  clientCode?: string;
  httpStatus?: number;
}>;

export type VisionTranscription = Readonly<{
  /** Where the cost came from: the token counts of the service, or the worst case when none came back. */
  costBasis: "ACTUAL_TOKENS" | "WORST_CASE";
  costMicroUsd: number;
  elapsedMs: number;
  /** The size of the picture that was sent (after it was made to fit). */
  sentImage: Readonly<{ bytes: number; height: number; scaled: boolean; width: number }>;
  stopReason?: string;
  text: string;
  transcription: Transcription;
  usage?: ConverseUsage;
}>;

export type VisionTranscriber = Readonly<{
  /** Names the model, the instruction and how the model thinks. Part of every cache key and report. */
  id: string;
  modelId: string;
  thinking: ConverseThinking | undefined;
  transcribe: (image: PageImage, hint?: VisionHint) => Promise<Result<VisionTranscription, VisionError>>;
}>;

export type VisionTranscriberOptions = Readonly<{
  client: BedrockConverseClient;
  /** The limit of the answer. Default and ceiling: `CONVERSE_VISION_MAX_TOKENS`. */
  maxTokens?: number;
  modelId: string;
  /** How the model thinks. Default: none for a model that can turn it off, the lowest effort for the others. */
  thinking?: ConverseThinking;
}>;

/** A copy needs no reasoning: it is off where the model allows it, and as low as it goes where it does not. */
export function defaultThinkingFor(modelId: string): ConverseThinking {
  return THINKING_DISABLED_MODEL_IDS.includes(modelId) ? { mode: "DISABLED" } : { mode: "ADAPTIVE", effort: "low" };
}

export function visionEngineId(modelId: string, thinking: ConverseThinking | undefined): string {
  return `bedrock-converse@${modelId}+${VISION_PROMPT_VERSION}(${visionPromptDigest().slice(0, 8)})+thinking=${thinkingLabelOf(thinking)}`;
}

function fail(code: VisionError["code"], extra: Partial<VisionError> = {}): Result<never, VisionError> {
  return { ok: false, error: { code, ...extra } };
}

export function createVisionTranscriber(options: VisionTranscriberOptions): VisionTranscriber {
  const thinking = options.thinking ?? defaultThinkingFor(options.modelId);
  const maxTokens = Math.min(options.maxTokens ?? CONVERSE_VISION_MAX_TOKENS, CONVERSE_VISION_MAX_TOKENS);

  return {
    id: visionEngineId(options.modelId, thinking),
    modelId: options.modelId,
    thinking,
    async transcribe(image, hint) {
      const fitted = await fitImageForConverse(image.png);
      if (!fitted.ok) {
        return fail(fitted.error.code);
      }

      const userText = buildVisionUserText(hint);
      const response = await options.client.converse({
        images: [{ bytes: fitted.value.png, format: "png" }],
        maxTokens,
        modelId: options.modelId,
        system: VISION_SYSTEM_PROMPT,
        text: userText,
        thinking,
      });

      if (!response.ok) {
        const { error } = response;
        if (error.code === "RATE_LIMITED") {
          return fail("REFUSED_BY_LIMIT");
        }
        if (error.code === "CONFIG_NOT_READY") {
          return fail("CONFIG_NOT_READY");
        }
        return fail("CLIENT_ERROR", {
          clientCode: error.code,
          ...(error.code === "HTTP_ERROR" ? { httpStatus: error.status } : {}),
        });
      }

      const { elapsedMs, stopReason, text, usage } = response.value;
      // An answer that stopped at the limit is cut off in the middle of a transcription: it is not a transcription.
      if (stopReason === "max_tokens") {
        return fail("TRUNCATED");
      }
      const parsed = parseTranscription(text);
      if (!parsed.ok) {
        return fail("RESPONSE_INVALID");
      }

      const price = priceOf(options.modelId);
      const inputChars = VISION_SYSTEM_PROMPT.length + userText.length;
      const actual = usage !== undefined && price !== undefined ? microUsdOf(price, usage) : undefined;
      return {
        ok: true,
        value: {
          costBasis: actual === undefined ? "WORST_CASE" : "ACTUAL_TOKENS",
          costMicroUsd: actual ?? worstCaseMicroUsd(options.modelId, inputChars, { imageCount: 1, maxTokens }) ?? 0,
          elapsedMs,
          sentImage: {
            bytes: fitted.value.png.length,
            height: fitted.value.height,
            scaled: fitted.value.scaled,
            width: fitted.value.width,
          },
          text: transcriptionText(parsed.value),
          transcription: parsed.value,
          ...(stopReason === undefined ? {} : { stopReason }),
          ...(usage === undefined ? {} : { usage }),
        },
      };
    },
  };
}

/** A short digest of what was sent, for a record: the picture's SHA-256 (never the picture). */
export function imageDigest(image: PageImage): string {
  return sha256Hex(image.png);
}
