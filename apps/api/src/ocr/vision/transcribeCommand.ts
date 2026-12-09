import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { sha256Hex } from "@ehime-vote-navigator/domain";

import { createPacer } from "../../analysis/pacer.js";
import {
  CONVERSE_VISION_MAX_TOKENS,
  createBedrockConverseClient,
  thinkingLabelOf,
  type BedrockConverseClient,
} from "../../aws/bedrockConverse.js";
import { formatUsd, worstCaseMicroUsd } from "../../aws/bedrockLimits.js";
import { createStoragePathConfig } from "../../config/paths.js";
import { createManifestStore } from "../../election/real/manifestStore.js";
import { DEFAULT_RASTER_DPI } from "../ocrTypes.js";
import { createPdfjsPageRasterizer } from "../pdfjsPageRasterizer.js";
import { VISION_PROMPT_VERSION, VISION_SYSTEM_PROMPT, buildVisionUserText, visionPromptDigest } from "./prompt.js";
import { cropBlock, segmentBlocks } from "./segmentation.js";
import { MODEL_ALIASES, limitedClient, openGate, parseCostCap, parseFlags, type VisionCliOptions } from "./visionCommon.js";
import { saveVisionResults, type VisionResults } from "./visionResults.js";
import { createVisionTranscriber, imageDigest } from "./visionTranscriber.js";

/**
 * `ocr-vision transcribe`: reads one page of a real document with an image-reading model and saves the lines, with
 * where each came from. Order of work, and what can stop it:
 *
 *  1. the Source Manifest record and the stored file (its SHA-256 must be the one of the record);
 *  2. the transmission gate: the terms of use are confirmed in the record, and a person wrote an approval for this
 *     document and this model. If it is closed, the command stops here: no picture is drawn, no client is made and nothing is sent;
 *  3. the page is drawn on this machine, cut into blocks of text (a name heading, a column), and the number of calls and
 *     the worst case of the cost are checked against the limits that were asked for, before the first call;
 *  4. each block is sent alone; the first failure stops the run (no retry).
 *
 * The lines are saved as `UNREVIEWED`: a person compares them with the original before anything uses them.
 * The output holds counts, IDs, codes and costs only.
 */

const MAX_BLOCK_CALLS = 40;
const DEFAULT_BLOCK_CALLS = 12;

function refuse(write: (line: string) => void, code: string): number {
  write(`code=${code} sent=none`);
  return 1;
}

export async function runTranscribe(argv: readonly string[], options: VisionCliOptions): Promise<number> {
  const { write } = options;
  const parsed = parseFlags(argv, ["--source", "--revision", "--page", "--model", "--max-cost-usd", "--max-calls"]);
  const sourceId = parsed?.values.get("--source");
  const modelName = parsed?.values.get("--model");
  const modelId = modelName !== undefined && Object.hasOwn(MODEL_ALIASES, modelName) ? MODEL_ALIASES[modelName] : undefined;
  const page = Number(parsed?.values.get("--page"));
  const maxCalls = parsed?.values.get("--max-calls") === undefined ? DEFAULT_BLOCK_CALLS : Number(parsed.values.get("--max-calls"));
  const costCap = parseCostCap(parsed?.values.get("--max-cost-usd"));
  if (
    parsed === null ||
    parsed.positionals.length > 0 ||
    sourceId === undefined ||
    modelId === undefined ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 999 ||
    !Number.isInteger(maxCalls) ||
    maxCalls < 1 ||
    maxCalls > MAX_BLOCK_CALLS ||
    costCap === null
  ) {
    write("code=ARGUMENT_INVALID");
    return 1;
  }
  const revision = parsed.values.get("--revision");

  const storage = createStoragePathConfig(options.workspaceRoot);
  let records;
  try {
    records = await createManifestStore(storage.realDataRoot).list(sourceId);
  } catch {
    return refuse(write, "MANIFEST_UNREADABLE");
  }
  const manifest = revision === undefined ? records.at(-1) : records.find((record) => record.revision === revision);
  if (manifest === undefined) {
    return refuse(write, "TRANSMISSION_REFUSED reasons=MANIFEST_NOT_FOUND");
  }
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(join(storage.realDataRoot, "raw", ...manifest.rawSnapshotRelativePath.split("/"))));
  } catch {
    return refuse(write, "RAW_OBJECT_UNREADABLE");
  }
  const contentSha256 = sha256Hex(bytes);

  // 2. The gate. Closed means nothing below runs.
  const gate = await openGate({
    contentSha256,
    modelId,
    realDataRoot: storage.realDataRoot,
    revision: manifest.revision,
    sourceId,
  });
  if (!gate.ok) {
    return refuse(write, `TRANSMISSION_REFUSED model=${modelId} reasons=${gate.error.join(",")}`);
  }

  // 3. The page, on this machine.
  const rasterizer = options.rasterizer ?? createPdfjsPageRasterizer();
  const rendered = await rasterizer.rasterize(bytes, [{ dpi: DEFAULT_RASTER_DPI, page }]);
  const image = rendered.ok ? rendered.value[0] : undefined;
  if (!rendered.ok || image === undefined) {
    return refuse(write, `RENDER_FAILED reason=${rendered.ok ? "NO_IMAGE" : rendered.error.code}`);
  }
  const blocks = await segmentBlocks(image);
  if (!blocks.ok || blocks.value.length === 0) {
    return refuse(write, blocks.ok ? "NO_TEXT_BLOCKS" : blocks.error.code);
  }
  if (blocks.value.length > maxCalls) {
    return refuse(write, `TOO_MANY_BLOCKS blocks=${String(blocks.value.length)} maxCalls=${String(maxCalls)}`);
  }
  const promptChars = VISION_SYSTEM_PROMPT.length + buildVisionUserText({ orientation: "vertical" }).length;
  const worstPerCall =
    worstCaseMicroUsd(modelId, promptChars, { imageCount: 1, maxTokens: CONVERSE_VISION_MAX_TOKENS }) ?? Number.POSITIVE_INFINITY;
  if (worstPerCall * blocks.value.length > costCap) {
    return refuse(
      write,
      `PLAN_OVER_BUDGET calls=${String(blocks.value.length)} worstCaseUsd=${formatUsd(worstPerCall * blocks.value.length)} maxCostUsd=${formatUsd(costCap)}`,
    );
  }

  // 4. The calls.
  const inner = (options.createClient ?? ((): BedrockConverseClient => createBedrockConverseClient({ environment: options.environment })))();
  const client = limitedClient(inner, { maxCalls: blocks.value.length, maxCostMicroUsd: costCap }, options.pacer ?? createPacer());
  const transcriber = createVisionTranscriber({ client, modelId });

  const regions: VisionResults["regions"] = [];
  let failure: string | null = null;
  let attempted = 0;
  for (const [index, block] of blocks.value.entries()) {
    const cropped = await cropBlock(image, block);
    if (!cropped.ok) {
      failure = cropped.error.code;
      break;
    }
    attempted += 1;
    const read = await transcriber.transcribe(cropped.value, { orientation: block.orientation });
    if (!read.ok) {
      failure = read.error.code;
      break;
    }
    const { transcription, usage } = read.value;
    regions.push({
      box: cropped.value.region,
      costMicroUsd: read.value.costMicroUsd,
      elapsedMs: read.value.elapsedMs,
      id: `S${String(index + 1).padStart(2, "0")}`,
      imageSha256: imageDigest(cropped.value),
      lines: transcription.lines.map((line, lineIndex) => ({ direction: line.direction, n: lineIndex + 1, role: line.role, text: line.text })),
      orientationHint: block.orientation,
      page,
      sentImage: read.value.sentImage,
      stopReason: read.value.stopReason ?? null,
      unreadableChars: transcription.unreadableChars,
      usage: usage ?? null,
    });
  }

  const results: VisionResults = {
    dpi: DEFAULT_RASTER_DPI,
    engine: transcriber.id,
    externalAi: { approvedBy: gate.value.approvedBy, imagesSent: attempted, provider: "AWS_BEDROCK" },
    failure,
    kind: "OCR_VISION_TRANSCRIPTION",
    modelId,
    promptSha256: visionPromptDigest(),
    promptVersion: VISION_PROMPT_VERSION,
    regions,
    review: "UNREVIEWED",
    schemaVersion: 1,
    source: { revision: manifest.revision, sha256: contentSha256, sourceId },
    status: failure === null ? "COMPLETE" : "INCOMPLETE",
    textLayerUsed: false,
    thinking: thinkingLabelOf(transcriber.thinking),
    totals: {
      calls: attempted,
      costMicroUsd: regions.reduce((sum, region) => sum + region.costMicroUsd, 0),
      unreadableChars: regions.reduce((sum, region) => sum + region.unreadableChars, 0),
    },
  };
  let directory: string;
  try {
    directory = await saveVisionResults({
      realDataRoot: storage.realDataRoot,
      results,
      ...(options.operations === undefined ? {} : { operations: options.operations }),
    });
  } catch {
    write("code=RESULTS_WRITE_FAILED");
    return 1;
  }

  write(
    `OCR vision: source=${sourceId} revision=${manifest.revision} sha256=${contentSha256} page=${String(page)} engine=${transcriber.id} ` +
      `status=${results.status} blocks=${String(blocks.value.length)} transcribed=${String(regions.length)} calls=${String(attempted)} ` +
      `unreadableChars=${String(results.totals.unreadableChars)} costUsd=${formatUsd(results.totals.costMicroUsd)} review=UNREVIEWED`,
  );
  for (const region of regions) {
    write(
      `Region ${region.id}: page=${String(region.page)} box=${region.box.x0.toFixed(3)},${region.box.y0.toFixed(3)},${region.box.x1.toFixed(3)},${region.box.y1.toFixed(3)} ` +
        `hint=${region.orientationHint} lines=${String(region.lines.length)} unreadableChars=${String(region.unreadableChars)} elapsedMs=${String(region.elapsedMs)} costUsd=${formatUsd(region.costMicroUsd)}`,
    );
  }
  write(`Files: data/real/${directory}/ (local only, not tracked by Git)`);
  if (failure !== null) {
    write(`code=TRANSCRIBE_STOPPED reason=${failure}`);
    return 1;
  }
  write("The text is a candidate. Compare every line with the original (ocr truth / ocr-vision eval) before it is used.");
  return 0;
}
