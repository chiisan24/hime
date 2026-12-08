import { describe, expect, it } from "vitest";

import { headerOnlyPng, lineBoxes, pngWithBoxes } from "../../../../../tests/harness/ocr-vision/images.js";
import { FULL_PAGE, type OcrError, type OcrLine, type OcrSession } from "../ocrTypes.js";
import type { OpenTransmissionGate } from "../vision/transmissionGate.js";
import type { VisionError, VisionTranscriber, VisionTranscription } from "../vision/visionTranscriber.js";
import { createBedrockEvaluationEngine } from "./bedrockEvaluationEngine.js";
import type { EvaluationSample } from "./evaluationTypes.js";
import { createPaddleEvaluationEngine } from "./paddleEvaluationEngine.js";
import { createSegmentedPaddleEvaluationEngine } from "./segmentedPaddleEvaluationEngine.js";

const HAIKU = "jp.anthropic.claude-haiku-5-5";
const OPUS = "jp.anthropic.claude-opus-5-5";
const DOCUMENT_SHA = "d".repeat(64);

function sample(overrides: Partial<EvaluationSample> = {}): EvaluationSample {
  return {
    image: { dpi: 300, height: 10, page: 1, png: headerOnlyPng(10, 10), region: FULL_PAGE, width: 10 },
    id: "s1",
    kind: "name-heading",
    orientation: "vertical",
    origin: "SYNTHETIC",
    reference: "うみの",
    referenceVerified: true,
    ...overrides,
  };
}

function line(text: string, orientation: OcrLine["orientation"], x: number, y: number): OcrLine {
  return { box: { x0: x, x1: x + 0.1, y0: y, y1: y + 0.1 }, confidence: 0.9, orientation, text };
}

function session(result: { ok: true; value: OcrLine[] } | { ok: false; error: OcrError }): OcrSession {
  return { engine: { id: "paddle-test", recognize: () => Promise.resolve(result) } };
}

function transcription(text: string, extra: Partial<VisionTranscription> = {}): VisionTranscription {
  return {
    costBasis: "ACTUAL_TOKENS",
    costMicroUsd: 165,
    elapsedMs: 10,
    sentImage: { bytes: 24, height: 10, scaled: false, width: 10 },
    text,
    transcription: { lines: [], unreadableChars: 1 },
    usage: { inputTokens: 1000, outputTokens: 100 },
    ...extra,
  };
}

function transcriber(
  result: { ok: true; value: VisionTranscription } | { ok: false; error: VisionError },
  modelId = HAIKU,
): VisionTranscriber & { calls: unknown[] } {
  const calls: unknown[] = [];
  return {
    calls,
    id: `bedrock-test-${modelId}`,
    modelId,
    thinking: undefined,
    transcribe: (image, hint) => {
      calls.push({ hint, image });
      return Promise.resolve(result);
    },
  };
}

function gate(overrides: Partial<OpenTransmissionGate> = {}): OpenTransmissionGate {
  return { approvedBy: "reviewer-1", kind: "TRANSMISSION_GATE_OPEN", modelId: HAIKU, revision: "r1", sha256: DOCUMENT_SHA, sourceId: "doc", ...overrides };
}

describe("PaddleOCR as an engine", () => {
  it("reads in the order of `ocr trial`: horizontal lines first, then vertical lines from the right", async () => {
    const engine = createPaddleEvaluationEngine(
      session({
        ok: true,
        value: [line("縦左", "vertical", 0.2, 0.1), line("横", "horizontal", 0.1, 0.1), line("縦右", "vertical", 0.7, 0.1)],
      }),
    );

    const result = await engine.read(sample());

    expect(engine).toMatchObject({ id: "paddle-test", location: "local" });
    expect(result).toEqual({ ok: true, value: { costBasis: "LOCAL", costMicroUsd: 0, text: "横\n縦右\n縦左", unreadableChars: 0 } });
  });

  it("maps an engine that could not start to ENGINE_UNAVAILABLE and any other failure to ENGINE_FAILED", async () => {
    expect(await createPaddleEvaluationEngine(session({ error: { code: "OCR_ENGINE_UNAVAILABLE" }, ok: false })).read(sample())).toEqual({
      error: { code: "ENGINE_UNAVAILABLE" },
      ok: false,
    });
    expect(await createPaddleEvaluationEngine(session({ error: { code: "OCR_FAILED" }, ok: false })).read(sample())).toEqual({
      error: { code: "ENGINE_FAILED" },
      ok: false,
    });
  });
});

describe("PaddleOCR on blocks, with vertical blocks turned", () => {
  it("shows each block alone, turns a vertical block so that its columns lie as lines, and reads the blocks in order", async () => {
    // Two blocks on one picture: a tall column of three characters (vertical), and a paragraph of lines below it.
    const png = pngWithBoxes(500, 520, [
      ...[0, 1, 2].map((index) => ({ height: 44, left: 380, top: 30 + index * 62, width: 44 })),
      ...lineBoxes(40, 330, 400, 3, 20, 8),
    ]);
    const shown: Array<{ height: number; width: number }> = [];
    const answers = ["うみの", "産業の振興\n道路や橋の点検"];
    const session: OcrSession = {
      engine: {
        id: "paddle-test",
        recognize: (image) => {
          const index = shown.length;
          shown.push({ height: image.height, width: image.width });
          return Promise.resolve({
            ok: true as const,
            value: (answers[index] ?? "").split("\n").map((text, row) => line(text, "horizontal", 0.1, 0.1 + row * 0.2)),
          });
        },
      },
    };
    const engine = createSegmentedPaddleEvaluationEngine(session);

    const result = await engine.read(
      sample({ image: { dpi: 300, height: 520, page: 1, png, region: FULL_PAGE, width: 500 } }),
    );

    expect(engine).toMatchObject({ id: "paddle-test+segmented-rotate-v1", location: "local" });
    expect(shown).toHaveLength(2);
    // The column is 44 wide and 168 tall, with 12 px of margin on each side: turned, it is wider than it is tall.
    expect(shown[0]).toEqual({ height: 44 + 24, width: 168 + 24 });
    // The paragraph is not turned.
    expect(shown[1]?.width).toBeGreaterThan(shown[1]?.height ?? 0);
    expect(result).toEqual({ ok: true, value: { costBasis: "LOCAL", costMicroUsd: 0, text: "うみの\n産業の振興\n道路や橋の点検", unreadableChars: 0 } });
  });

  it("gives an empty reading for a blank picture, and fails when the engine fails", async () => {
    const blank = sample({ image: { dpi: 300, height: 50, page: 1, png: pngWithBoxes(50, 50, []), region: FULL_PAGE, width: 50 } });
    const inked = sample({ image: { dpi: 300, height: 50, page: 1, png: pngWithBoxes(100, 50, [{ height: 20, left: 10, top: 10, width: 60 }]), region: FULL_PAGE, width: 100 } });

    expect(await createSegmentedPaddleEvaluationEngine(session({ ok: true, value: [] })).read(blank)).toEqual({
      ok: true,
      value: { costBasis: "LOCAL", costMicroUsd: 0, text: "", unreadableChars: 0 },
    });
    expect(await createSegmentedPaddleEvaluationEngine(session({ error: { code: "OCR_ENGINE_UNAVAILABLE" }, ok: false })).read(inked)).toEqual({
      error: { code: "ENGINE_UNAVAILABLE" },
      ok: false,
    });
    expect(await createSegmentedPaddleEvaluationEngine(session({ error: { code: "OCR_FAILED" }, ok: false })).read(inked)).toEqual({
      error: { code: "ENGINE_FAILED" },
      ok: false,
    });
  });
});

describe("Bedrock as an engine", () => {
  it("reads a picture drawn by this repository, with the layout of the sample as a hint, and passes on the tokens and the cost", async () => {
    const reader = transcriber({ ok: true, value: transcription("うみの") });

    const result = await createBedrockEvaluationEngine(reader).read(sample());

    expect(reader.calls).toHaveLength(1);
    expect(reader.calls[0]).toMatchObject({ hint: { orientation: "vertical" } });
    expect(result).toEqual({
      ok: true,
      value: { costBasis: "ACTUAL_TOKENS", costMicroUsd: 165, text: "うみの", unreadableChars: 1, usage: { inputTokens: 1000, outputTokens: 100 } },
    });
    expect(createBedrockEvaluationEngine(reader).location).toBe("external");
  });

  it("sends no picture of a real document without an open gate for that document and this model", async () => {
    const real = sample({ documentSha256: DOCUMENT_SHA, origin: "TYPED_REAL_DOCUMENT" });
    const cases: ReadonlyArray<readonly [string, readonly OpenTransmissionGate[]]> = [
      ["no gate at all", []],
      ["a gate of another document", [gate({ sha256: "e".repeat(64) })]],
      ["a gate of another model", [gate({ modelId: OPUS })]],
    ];
    for (const [, gates] of cases) {
      const reader = transcriber({ ok: true, value: transcription("x") });

      const result = await createBedrockEvaluationEngine(reader, { gates }).read(real);

      expect(result).toEqual({ error: { code: "TRANSMISSION_NOT_ALLOWED" }, ok: false });
      expect(reader.calls).toHaveLength(0);
    }
  });

  it("sends a picture of a real document when the gate is open for that document and this model", async () => {
    const reader = transcriber({ ok: true, value: transcription("海野まもる") });

    const result = await createBedrockEvaluationEngine(reader, { gates: [gate()] }).read(
      sample({ documentSha256: DOCUMENT_SHA, origin: "TYPED_REAL_DOCUMENT" }),
    );

    expect(result.ok).toBe(true);
    expect(reader.calls).toHaveLength(1);
  });

  it("refuses a real sample that does not say which document it comes from, even with a gate open", async () => {
    const reader = transcriber({ ok: true, value: transcription("x") });

    const result = await createBedrockEvaluationEngine(reader, { gates: [gate()] }).read(sample({ origin: "TYPED_REAL_DOCUMENT" }));

    expect(result).toEqual({ error: { code: "TRANSMISSION_NOT_ALLOWED" }, ok: false });
    expect(reader.calls).toHaveLength(0);
  });

  it.each([
    ["REFUSED_BY_LIMIT", "REFUSED_BY_LIMIT"],
    ["CONFIG_NOT_READY", "ENGINE_UNAVAILABLE"],
    ["RESPONSE_INVALID", "RESPONSE_INVALID"],
    ["TRUNCATED", "RESPONSE_INVALID"],
    ["CLIENT_ERROR", "ENGINE_FAILED"],
    ["IMAGE_TOO_LARGE", "ENGINE_FAILED"],
  ] as const)("maps the failure %s of the transcriber to %s", async (code, expected) => {
    const reader = transcriber({ error: { code }, ok: false });

    expect(await createBedrockEvaluationEngine(reader).read(sample())).toEqual({ error: { code: expected }, ok: false });
  });

  it("does not look at the sample's real-document check for a synthetic picture (no gate is needed to run a plan that was approved)", async () => {
    const reader = transcriber({ ok: true, value: transcription("x") });

    await createBedrockEvaluationEngine(reader).read(sample({ origin: "SYNTHETIC" }));

    expect(reader.calls).toHaveLength(1);
  });
});
