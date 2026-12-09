import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { Result } from "@ehime-vote-navigator/domain";

import type { Pacer } from "../../analysis/pacer.js";
import type { BedrockConverseClient } from "../../aws/bedrockConverse.js";
import { createLimitedConverseClient, MICRO_USD_PER_USD } from "../../aws/bedrockLimits.js";
import type { AwsEnvironment } from "../../config/aws.js";
import { createManifestStore } from "../../election/real/manifestStore.js";
import type { AtomicFileOperationOverrides } from "../../store/atomicFiles.js";
import type { EvaluationSample } from "../eval/evaluationTypes.js";
import type { RecognitionStrategy } from "../ocrConfig.js";
import type { OcrError, OcrSession, PageRasterizer } from "../ocrTypes.js";
import {
  NO_APPROVALS,
  TRANSMISSION_APPROVAL_RELATIVE_PATH,
  TransmissionApprovalFileSchema,
  evaluateTransmissionGate,
  type OpenTransmissionGate,
  type TransmissionApprovalFile,
} from "./transmissionGate.js";

/** What the commands of `npm run ocr-vision` share: the options, the flags, the cost cap and the transmission gate. */

export const MODEL_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  haiku: "jp.anthropic.claude-haiku-5-5",
  opus: "jp.anthropic.claude-opus-5-5",
});

/** The most that a run may be capped at, in dollars. A comparison of a few pictures is not a place to spend. */
export const MAX_ALLOWED_COST_USD = 1;
export const DEFAULT_MAX_COST_USD = 0.1;

export type VisionCliOptions = Readonly<{
  argv: readonly string[];
  /** Makes the client for Bedrock. Called only after an approval was checked; a test gives a fake. */
  createClient?: () => BedrockConverseClient;
  /** Starts PaddleOCR. A test gives a fake. */
  createPaddleSession?: (strategy: RecognitionStrategy) => Promise<Result<OcrSession, OcrError>>;
  environment: AwsEnvironment;
  now?: () => Date;
  operations?: AtomicFileOperationOverrides;
  pacer?: Pacer;
  rasterizer?: PageRasterizer;
  /** The samples that the comparison runs on. Default: the pictures that this repository draws. */
  samples?: () => Result<readonly EvaluationSample[], Readonly<{ code: string }>>;
  workspaceRoot: string;
  write: (line: string) => void;
}>;

export type ParsedFlags = Readonly<{ positionals: readonly string[]; values: ReadonlyMap<string, string> }>;

/** `null` for a flag that is not listed, a flag without a value, or a flag given twice. */
export function parseFlags(argv: readonly string[], valueFlags: readonly string[]): ParsedFlags | null {
  const values = new Map<string, string>();
  const positionals: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) {
      continue;
    }
    if (valueFlags.includes(arg)) {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--") || values.has(arg)) {
        return null;
      }
      values.set(arg, value);
      index += 1;
    } else if (arg.startsWith("--")) {
      return null;
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, values };
}

/** The cost ceiling in millionths of a dollar: at most one dollar. `null` for a value that is not a plain amount in (0, 1]. */
export function parseCostCap(text: string | undefined): number | null {
  if (text === undefined) {
    return Math.round(DEFAULT_MAX_COST_USD * MICRO_USD_PER_USD);
  }
  if (!/^\d{1,3}(?:\.\d{1,6})?$/u.test(text)) {
    return null;
  }
  const micro = Math.round(Number(text) * MICRO_USD_PER_USD);
  return micro >= 1 && micro <= MAX_ALLOWED_COST_USD * MICRO_USD_PER_USD ? micro : null;
}

async function readApprovals(realDataRoot: string): Promise<TransmissionApprovalFile | null> {
  let text: string;
  try {
    text = await readFile(join(realDataRoot, ...TRANSMISSION_APPROVAL_RELATIVE_PATH.split("/")), "utf8");
  } catch {
    return NO_APPROVALS;
  }
  try {
    const parsed = TransmissionApprovalFileSchema.safeParse(JSON.parse(text.replace(/^\uFEFF/u, "")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** Looks up the Source Manifest record and the approvals, and opens the gate for one document and one model, or says why not. */
export async function openGate(
  input: Readonly<{
    contentSha256: string;
    modelId: string;
    realDataRoot: string;
    revision?: string;
    sourceId: string;
  }>,
): Promise<Result<OpenTransmissionGate, readonly string[]>> {
  const approvals = await readApprovals(input.realDataRoot);
  if (approvals === null) {
    return { ok: false, error: ["APPROVALS_INVALID"] };
  }
  let records;
  try {
    records = await createManifestStore(input.realDataRoot).list(input.sourceId);
  } catch {
    return { ok: false, error: ["MANIFEST_UNREADABLE"] };
  }
  const manifest = input.revision === undefined ? records.at(-1) : records.find((record) => record.revision === input.revision);
  return evaluateTransmissionGate({ approvals, contentSha256: input.contentSha256, manifest, modelId: input.modelId });
}

/** A client that waits between calls (the service allows ten a minute) and stops at the ceilings of the run. */
export function limitedClient(
  inner: BedrockConverseClient,
  limits: Readonly<{ maxCalls: number; maxCostMicroUsd: number }>,
  pacer: Pacer,
): BedrockConverseClient {
  const limited = createLimitedConverseClient(inner, { ...limits, stopAfterFailure: true });
  return {
    converse: async (request) => {
      await pacer.wait();
      return limited.client.converse(request);
    },
  };
}
