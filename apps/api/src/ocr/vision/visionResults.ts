import { mkdir } from "node:fs/promises";

import { z } from "zod";

import type { AtomicFileOperationOverrides } from "../../store/atomicFiles.js";
import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";
import { VISION_DIRECTIONS, VISION_ROLES } from "./prompt.js";

/**
 * What the transcription of a real document by an image-reading model leaves on this machine, below
 * `data/real/ocr/<sha256 of the PDF>/vision-<model>/` (Git ignored). It keeps where every line came from
 * (the source in the Source Manifest, the page, and the box on the page), which model and which
 * instruction made it, what was sent (the SHA-256 of each picture, never the picture), who allowed
 * the transmission, and the counts and the cost. Every result starts as `UNREVIEWED`: the text is a
 * candidate, and a person has to check it against the original before it is used for anything.
 */

const BoxSchema = z.object({ x0: z.number(), x1: z.number(), y0: z.number(), y1: z.number() }).strict();

export const VisionRegionResultSchema = z
  .object({
    box: BoxSchema,
    costMicroUsd: z.number().int().nonnegative(),
    elapsedMs: z.number().int().nonnegative(),
    id: z.string().regex(/^[A-Za-z0-9-]{1,16}$/u),
    imageSha256: z.string().regex(/^[0-9a-f]{64}$/u),
    lines: z.array(
      z
        .object({
          direction: z.enum(VISION_DIRECTIONS),
          n: z.number().int().positive(),
          role: z.enum(VISION_ROLES),
          text: z.string().min(1),
        })
        .strict(),
    ),
    orientationHint: z.enum(["horizontal", "unknown", "vertical"]),
    page: z.number().int().positive(),
    sentImage: z
      .object({
        bytes: z.number().int().positive(),
        height: z.number().int().positive(),
        scaled: z.boolean(),
        width: z.number().int().positive(),
      })
      .strict(),
    stopReason: z.string().nullable(),
    unreadableChars: z.number().int().nonnegative(),
    usage: z.object({ inputTokens: z.number().int().nonnegative(), outputTokens: z.number().int().nonnegative() }).strict().nullable(),
  })
  .strict();

export const VisionResultsSchema = z
  .object({
    dpi: z.number().int().positive(),
    engine: z.string().min(1),
    externalAi: z
      .object({
        approvedBy: z.string().min(1),
        imagesSent: z.number().int().nonnegative(),
        provider: z.literal("AWS_BEDROCK"),
      })
      .strict(),
    failure: z.string().nullable(),
    kind: z.literal("OCR_VISION_TRANSCRIPTION"),
    modelId: z.string().min(1),
    promptSha256: z.string().regex(/^[0-9a-f]{64}$/u),
    promptVersion: z.string().min(1),
    regions: z.array(VisionRegionResultSchema),
    /** A person must compare every line with the original before the text is used. */
    review: z.literal("UNREVIEWED"),
    schemaVersion: z.literal(1),
    source: z.object({ revision: z.string().min(1), sha256: z.string().regex(/^[0-9a-f]{64}$/u), sourceId: z.string().min(1) }).strict(),
    status: z.enum(["COMPLETE", "INCOMPLETE"]),
    textLayerUsed: z.literal(false),
    thinking: z.string().min(1),
    totals: z
      .object({
        calls: z.number().int().nonnegative(),
        costMicroUsd: z.number().int().nonnegative(),
        unreadableChars: z.number().int().nonnegative(),
      })
      .strict(),
  })
  .strict();

export type VisionResults = z.infer<typeof VisionResultsSchema>;

/** `bedrock-haiku-5-5` for `jp.anthropic.claude-haiku-5-5`: the part of the name that tells models apart, safe in a path. */
export function visionDirectoryName(modelId: string): string {
  const short = modelId.replace(/^.*claude-/u, "").replaceAll(/[^A-Za-z0-9.-]/gu, "-");
  return `vision-bedrock-${short}`;
}

function numberedLines(result: z.infer<typeof VisionRegionResultSchema>): string {
  return `${result.lines
    .map((line) => `${String(line.n).padStart(3, "0")} [${line.direction === "vertical" ? "V" : "H"} ${line.role}] ${line.text}`)
    .join("\n")}\n`;
}

/**
 * Saves the results and, for a person to read beside the original, one text file for each region.
 * Returns the folder, relative to `data/real`.
 */
export async function saveVisionResults(
  input: Readonly<{
    operations?: AtomicFileOperationOverrides;
    realDataRoot: string;
    results: VisionResults;
  }>,
): Promise<string> {
  const results = VisionResultsSchema.parse(input.results);
  const directory = `ocr/${results.source.sha256}/${visionDirectoryName(results.modelId)}`;
  const options = input.operations === undefined ? {} : { operations: input.operations };
  await mkdir(input.realDataRoot, { recursive: true });
  for (const region of results.regions) {
    await atomicReplaceFile({
      allowedRoot: input.realDataRoot,
      bytes: new TextEncoder().encode(numberedLines(region)),
      relativePath: `${directory}/region-${region.id}-vision.txt`,
      ...options,
    });
  }
  await atomicReplaceFile({
    allowedRoot: input.realDataRoot,
    bytes: new TextEncoder().encode(`${JSON.stringify(results, null, 2)}\n`),
    relativePath: `${directory}/vision-results.json`,
    ...options,
  });
  return directory;
}
