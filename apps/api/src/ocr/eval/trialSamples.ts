import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { sha256Hex, type Result } from "@ehime-vote-navigator/domain";
import { z } from "zod";

import { isRawPdfFileName } from "../../analysis/inspectCommand.js";
import { createStoragePathConfig } from "../../config/paths.js";
import { DEFAULT_OCR_SETTINGS, trialDirectoryName } from "../ocrConfig.js";
import type { NormalizedBox, PageRasterizer } from "../ocrTypes.js";
import { SAMPLE_KINDS, SAMPLE_ORIENTATIONS, type EvaluationSample, type SampleKind, type SampleOrientation } from "./evaluationTypes.js";

/**
 * Turns the regions of an existing `ocr trial` (the parts of a real PDF that a person marked, with the text
 * the person typed from the original) into samples of the comparison, so that PaddleOCR and the image
 * recognition of Bedrock are scored on the same parts, with the same references that the people of
 * the project already use in `ocr compare`.
 *
 * The images are cut from the PDF in `data/real/raw`, on this machine. They go nowhere: the
 * engines decide that, and the engine of Bedrock refuses them without an open transmission gate.
 *
 * A reference counts as checked only when its text holds no mark of a draft. The template of
 * `ocr truth` has room for a draft that an AI wrote ("AI による文字起こしの候補です(未確認)"); a person
 * must compare it with the original and delete that note. Until then the sample is scored but can
 * never pass: a reference that nobody checked cannot show that an engine is right.
 */

export const DRAFT_REFERENCE_MARKERS: readonly RegExp[] = [/AI\s*による文字起こしの候補/u, /\(未確認\)|（未確認）/u, /原本と照合するまで/u];

const BoxSchema = z.object({ x0: z.number(), x1: z.number(), y0: z.number(), y1: z.number() }).strict();
const TrialResultsSchema = z
  .object({
    dpi: z.number(),
    file: z.string(),
    regions: z.array(z.object({ box: BoxSchema, id: z.string(), page: z.number().int().positive() }).passthrough()),
    sha256: z.string(),
  })
  .passthrough();
const TrialTruthSchema = z
  .object({
    regions: z.array(z.object({ box: BoxSchema, groundTruth: z.string(), id: z.string(), page: z.number().int().positive() }).passthrough()),
    sha256: z.string(),
  })
  .passthrough();

export type TrialSampleError = Readonly<{
  code:
    | "GROUND_TRUTH_MISSING"
    | "RAW_FILE_UNREADABLE"
    | "RENDER_FAILED"
    | "RESULTS_NOT_FOUND"
    | "TAG_MISSING"
    | "TAG_INVALID";
}>;

export type RegionTag = Readonly<{ kind: SampleKind; orientation: SampleOrientation }>;

/** `B=vertical:name-heading,A=horizontal:policy-body` → the tags by region id. `undefined` when a pair is malformed. */
export function parseRegionTags(text: string): ReadonlyMap<string, RegionTag> | undefined {
  const tags = new Map<string, RegionTag>();
  for (const pair of text.split(",")) {
    const match = /^([A-Za-z0-9-]{1,16})=(horizontal|vertical):([a-z-]+)$/u.exec(pair.trim());
    const orientation = match?.[2];
    const kind = match?.[3];
    if (
      match?.[1] === undefined ||
      orientation === undefined ||
      kind === undefined ||
      !(SAMPLE_ORIENTATIONS as readonly string[]).includes(orientation) ||
      !(SAMPLE_KINDS as readonly string[]).includes(kind) ||
      tags.has(match[1])
    ) {
      return undefined;
    }
    tags.set(match[1], { kind: kind as SampleKind, orientation: orientation as SampleOrientation });
  }
  return tags;
}

/** The text a person typed for a region, without the `#` lines, and whether it is still marked as a draft. */
export function readReference(fileText: string): Readonly<{ draft: boolean; text: string }> {
  const lines = fileText.split(/\r?\n/u);
  const draft = lines.some((line) => line.startsWith("#") && DRAFT_REFERENCE_MARKERS.some((marker) => marker.test(line)));
  const text = lines
    .filter((line) => !line.startsWith("#"))
    .join("\n")
    .trim();
  return { draft, text };
}

async function readTypedReference(
  directory: string,
  regionId: string,
  jsonText: string,
): Promise<Readonly<{ draft: boolean; text: string }>> {
  try {
    const fromFile = readReference(await readFile(join(directory, `ground-truth-${regionId}.txt`), "utf8"));
    if (fromFile.text !== "") {
      return fromFile;
    }
  } catch {
    // No text file for this region: the JSON entry is the reference.
  }
  return { draft: false, text: jsonText.trim() };
}

export type TrialRegionRecord = Readonly<{
  box: NormalizedBox;
  id: string;
  /** False when the saved OCR results of the trial have no entry for this region. */
  inResults: boolean;
  page: number;
  reference: Readonly<{ draft: boolean; text: string }>;
}>;

export type TrialRecord = Readonly<{
  /** The bytes of the PDF in `data/real/raw`. */
  bytes: Uint8Array;
  /** The folder of the trial, relative to `data/real`, with `/` as the separator. */
  directory: string;
  dpi: number;
  regions: readonly TrialRegionRecord[];
  sha256: string;
}>;

/**
 * The regions of the default trial of one PDF with the text that a person typed for each (an empty text for a
 * region that nobody typed). Reads files only: nothing is rendered and nothing is sent.
 */
export async function readTrial(
  input: Readonly<{ file: string; workspaceRoot: string }>,
): Promise<Result<TrialRecord, Readonly<{ code: "RAW_FILE_UNREADABLE" | "RESULTS_NOT_FOUND" }>>> {
  // A PDF placed directly in data/real/raw, as every other command takes it: no folder, no `..`.
  if (!isRawPdfFileName(input.file)) {
    return { ok: false, error: { code: "RAW_FILE_UNREADABLE" } };
  }
  const storage = createStoragePathConfig(input.workspaceRoot);
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(join(storage.realDataRoot, "raw", input.file)));
  } catch {
    return { ok: false, error: { code: "RAW_FILE_UNREADABLE" } };
  }
  const sha256 = sha256Hex(bytes);
  const relativeDirectory = `ocr/${sha256}/${trialDirectoryName(DEFAULT_OCR_SETTINGS)}`;
  const directory = join(storage.realDataRoot, ...relativeDirectory.split("/"));

  let results: z.infer<typeof TrialResultsSchema>;
  let truth: z.infer<typeof TrialTruthSchema>;
  try {
    const parsedResults = TrialResultsSchema.safeParse(JSON.parse(await readFile(join(directory, "ocr-results.json"), "utf8")));
    const parsedTruth = TrialTruthSchema.safeParse(JSON.parse(await readFile(join(directory, "ground-truth.json"), "utf8")));
    if (!parsedResults.success || !parsedTruth.success || parsedResults.data.sha256 !== sha256 || parsedTruth.data.sha256 !== sha256) {
      return { ok: false, error: { code: "RESULTS_NOT_FOUND" } };
    }
    results = parsedResults.data;
    truth = parsedTruth.data;
  } catch {
    return { ok: false, error: { code: "RESULTS_NOT_FOUND" } };
  }

  const regions: TrialRegionRecord[] = [];
  for (const entry of truth.regions) {
    regions.push({
      box: entry.box,
      id: entry.id,
      inResults: results.regions.some((region) => region.id === entry.id),
      page: entry.page,
      reference: await readTypedReference(directory, entry.id, entry.groundTruth),
    });
  }
  return { ok: true, value: { bytes, directory: relativeDirectory, dpi: results.dpi, regions, sha256 } };
}

/**
 * The samples of one PDF's default trial: every region that has a typed reference. Regions without a typed
 * text are left out (as `ocr compare` leaves them out). Every sample of the PDF carries the PDF's SHA-256.
 */
export async function loadTrialSamples(
  input: Readonly<{
    file: string;
    rasterizer: PageRasterizer;
    tags: ReadonlyMap<string, RegionTag>;
    workspaceRoot: string;
  }>,
): Promise<Result<readonly EvaluationSample[], TrialSampleError>> {
  const trial = await readTrial({ file: input.file, workspaceRoot: input.workspaceRoot });
  if (!trial.ok) {
    return trial;
  }
  const { bytes, dpi, sha256 } = trial.value;

  const wanted: Array<{ box: NormalizedBox; id: string; page: number; reference: Readonly<{ draft: boolean; text: string }>; tag: RegionTag }> = [];
  for (const entry of trial.value.regions) {
    if (entry.reference.text === "") {
      continue;
    }
    const tag = input.tags.get(entry.id);
    if (tag === undefined) {
      return { ok: false, error: { code: "TAG_MISSING" } };
    }
    if (!entry.inResults) {
      return { ok: false, error: { code: "RESULTS_NOT_FOUND" } };
    }
    wanted.push({ box: entry.box, id: entry.id, page: entry.page, reference: entry.reference, tag });
  }
  if (wanted.length === 0) {
    return { ok: false, error: { code: "GROUND_TRUTH_MISSING" } };
  }

  const rendered = await input.rasterizer.rasterize(
    bytes,
    wanted.map((region) => ({ dpi, page: region.page, region: region.box })),
  );
  if (!rendered.ok) {
    return { ok: false, error: { code: "RENDER_FAILED" } };
  }
  return {
    ok: true,
    value: wanted.flatMap((region, index) => {
      const image = rendered.value[index];
      return image === undefined
        ? []
        : [
            {
              documentSha256: sha256,
              id: `region-${region.id}`,
              image,
              kind: region.tag.kind,
              orientation: region.tag.orientation,
              origin: "TYPED_REAL_DOCUMENT" as const,
              reference: region.reference.text,
              referenceVerified: !region.reference.draft,
            },
          ];
    }),
  };
}
