import { orderLines } from "../readingOrder.js";
import type { OcrSession, PageImage } from "../ocrTypes.js";
import { rotateCounterClockwise } from "../vision/rotate.js";
import { cropBlock, segmentBlocks } from "../vision/segmentation.js";
import type { EvaluationEngine } from "./evaluationTypes.js";

/**
 * PaddleOCR with the picture cut into blocks first. It is the same engine (`createPaddleOcrEngine`, its models and its
 * settings unchanged); only what it is shown differs:
 *
 *  1. the picture is cut into blocks of text by the white gaps (a name heading, a column, a paragraph);
 *  2. each block is shown to PaddleOCR alone, with a margin of white;
 *  3. a block of vertical writing is first turned a quarter turn counter-clockwise, so that its columns lie as lines
 *     (the way PaddleOCR reads a tall box), and the lines come out from the first column to the last.
 *
 * In the trial of 2026-11-11 the detector found two boxes in the region of a large vertical name and its reading, one of them
 * a wide box, and read them badly. It runs on this machine and sends nothing anywhere.
 */

export const SEGMENTED_PADDLE_VARIANT = "segmented-rotate-v1";

export function createSegmentedPaddleEvaluationEngine(session: OcrSession): EvaluationEngine {
  return {
    id: `${session.engine.id}+${SEGMENTED_PADDLE_VARIANT}`,
    location: "local",
    async read(sample) {
      const blocks = await segmentBlocks(sample.image);
      if (!blocks.ok) {
        return { ok: false, error: { code: "ENGINE_FAILED" } };
      }

      const texts: string[] = [];
      for (const block of blocks.value) {
        const cropped = await cropBlock(sample.image, block);
        if (!cropped.ok) {
          return { ok: false, error: { code: "ENGINE_FAILED" } };
        }
        let shown: PageImage = cropped.value;
        if (block.orientation === "vertical") {
          const turned = await rotateCounterClockwise(cropped.value);
          if (!turned.ok) {
            return { ok: false, error: { code: "ENGINE_FAILED" } };
          }
          shown = turned.value;
        }
        const recognised = await session.engine.recognize(shown);
        if (!recognised.ok) {
          return {
            ok: false,
            error: { code: recognised.error.code === "OCR_ENGINE_UNAVAILABLE" ? "ENGINE_UNAVAILABLE" : "ENGINE_FAILED" },
          };
        }
        texts.push(
          orderLines(recognised.value)
            .map((line) => line.text)
            .join("\n"),
        );
      }

      return { ok: true, value: { costBasis: "LOCAL", costMicroUsd: 0, text: texts.join("\n"), unreadableChars: 0 } };
    },
  };
}
