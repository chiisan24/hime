import { mkdir } from "node:fs/promises";

import type { AtomicFileOperationOverrides } from "../../store/atomicFiles.js";
import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";
import { diffReadings, type ReadingDiff } from "./readingDiff.js";
import type { EngineFailureCode, EvaluationEngine } from "./evaluationTypes.js";

/**
 * What each engine read on the pictures that this repository drew, kept next to the report so that a person can
 * see what was left out, misread or added. Only the text of a `SYNTHETIC` sample is ever kept: it was written by
 * this repository and belongs to no real document. A sample of a real document is passed over, whatever the
 * caller does, so the report of a real run stays numbers only.
 */

export type RecordedReading = Readonly<{
  /** `null` when the engine gave no reading, or the texts were too long to align. */
  diff: ReadingDiff | null;
  engineId: string;
  errorCode: EngineFailureCode | null;
  /** The true text that the picture was drawn from. */
  reference: string;
  sampleId: string;
  /** What the engine read. `null` when it gave no reading. */
  text: string | null;
}>;

/** The same engine, and every reading of a synthetic sample is also put into `sink`. */
export function recordReadings(engine: EvaluationEngine, sink: RecordedReading[]): EvaluationEngine {
  return {
    ...engine,
    read: async (sample) => {
      const result = await engine.read(sample);
      if (sample.origin === "SYNTHETIC") {
        sink.push(
          result.ok
            ? {
                diff: diffReadings(sample.reference, result.value.text) ?? null,
                engineId: engine.id,
                errorCode: null,
                reference: sample.reference,
                sampleId: sample.id,
                text: result.value.text,
              }
            : {
                diff: null,
                engineId: engine.id,
                errorCode: result.error.code,
                reference: sample.reference,
                sampleId: sample.id,
                text: null,
              },
        );
      }
      return result;
    },
  };
}

/** One line per reading with the counts only: no text. */
export function formatReadingDiffLines(readings: readonly RecordedReading[]): string[] {
  return readings.map((reading) => {
    const head = `Diff engine=${reading.engineId} sample=${reading.sampleId}`;
    if (reading.errorCode !== null) {
      return `${head} error=${reading.errorCode}`;
    }
    const { diff } = reading;
    return diff === null
      ? `${head} diff=TOO_LONG`
      : `${head} omitted=${String(diff.omitted)} misread=${String(diff.misread)} added=${String(diff.added)} unreadableMarks=${String(diff.unreadableMarks)}`;
  });
}

export const SYNTHETIC_READINGS_FILE = "synthetic-readings.json";

/** Saves the readings below `data/real/ocr-eval/<runId>/synthetic-readings.json`. Returns the relative path of the file. */
export async function saveSyntheticReadings(
  input: Readonly<{
    operations?: AtomicFileOperationOverrides;
    readings: readonly RecordedReading[];
    realDataRoot: string;
    runId: string;
  }>,
): Promise<string> {
  const relativePath = `ocr-eval/${input.runId}/${SYNTHETIC_READINGS_FILE}`;
  const document = {
    data: "SYNTHETIC: pictures drawn by this repository from invented sentences; no real document",
    readings: input.readings,
    runId: input.runId,
    schemaVersion: 1,
  };
  await mkdir(input.realDataRoot, { recursive: true });
  await atomicReplaceFile({
    allowedRoot: input.realDataRoot,
    bytes: new TextEncoder().encode(`${JSON.stringify(document, null, 2)}\n`),
    relativePath,
    ...(input.operations === undefined ? {} : { operations: input.operations }),
  });
  return relativePath;
}
