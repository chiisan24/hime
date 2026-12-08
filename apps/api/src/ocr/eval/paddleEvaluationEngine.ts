import { orderLines } from "../readingOrder.js";
import type { OcrSession } from "../ocrTypes.js";
import type { EvaluationEngine } from "./evaluationTypes.js";

/**
 * PaddleOCR as an engine of the comparison. It is the existing engine (`createPaddleOcrEngine`),
 * unchanged, with the reading order of `ocr trial` (horizontal lines first, then vertical lines from
 * right to left). It runs on this machine and sends nothing anywhere.
 */
export function createPaddleEvaluationEngine(session: OcrSession): EvaluationEngine {
  return {
    id: session.engine.id,
    location: "local",
    async read(sample) {
      const recognised = await session.engine.recognize(sample.image);
      if (!recognised.ok) {
        return {
          ok: false,
          error: { code: recognised.error.code === "OCR_ENGINE_UNAVAILABLE" ? "ENGINE_UNAVAILABLE" : "ENGINE_FAILED" },
        };
      }
      return {
        ok: true,
        value: {
          costBasis: "LOCAL",
          costMicroUsd: 0,
          text: orderLines(recognised.value)
            .map((line) => line.text)
            .join("\n"),
          unreadableChars: 0,
        },
      };
    },
  };
}
