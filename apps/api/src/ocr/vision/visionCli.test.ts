import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { sha256Hex } from "@ehime-vote-navigator/domain";

import { columnBoxes, lineBoxes, pngWithBoxes } from "../../../../../tests/harness/ocr-vision/images.js";
import { manifestRecord } from "../../../../../tests/harness/ocr-vision/manifest.js";
import { withTemporaryTestDirectory } from "../../../../../tests/harness/temporary-directory.js";
import { createManifestStore } from "../../election/real/manifestStore.js";
import {
  pngSizeOf,
  type BedrockConverseClient,
  type BedrockConverseResult,
  type ConverseRequest,
} from "../../aws/bedrockConverse.js";
import type { EvaluationSample } from "../eval/evaluationTypes.js";
import { FULL_PAGE, type OcrError, type OcrLine, type OcrSession, type PageRasterizer } from "../ocrTypes.js";
import { OCR_EVAL_APPROVAL_ENV, buildOcrEvalPlan, ocrEvalPlanDigest } from "./plan.js";
import { TRANSMISSION_APPROVAL_RELATIVE_PATH } from "./transmissionGate.js";
import { VisionResultsSchema } from "./visionResults.js";
import { runOcrVisionCli } from "./visionCli.js";
import type { VisionCliOptions } from "./visionCommon.js";

const HAIKU = "jp.anthropic.claude-haiku-5-5";
const NO_WAIT = { wait: () => Promise.resolve() };

function sample(id: string, width: number, reference: string, overrides: Partial<EvaluationSample> = {}): EvaluationSample {
  const png = pngWithBoxes(width, 80, [{ height: 40, left: 10, top: 10, width: 60 }]);
  return {
    id,
    image: { dpi: 300, height: 80, page: 1, png, region: FULL_PAGE, width },
    kind: "policy-body",
    orientation: "horizontal",
    origin: "SYNTHETIC",
    reference,
    referenceVerified: true,
    ...overrides,
  };
}

const SAMPLES = [sample("s-one", 120, "産業の振興"), sample("s-two", 160, "道路や橋の点検")];

function samplesSeam(samples: readonly EvaluationSample[] = SAMPLES): NonNullable<VisionCliOptions["samples"]> {
  return () => ({ ok: true as const, value: samples });
}

/** An OCR session that reads the sample whose picture has the width, perfectly or as `answers` says. */
function paddleSession(answers: Readonly<Record<number, string>>): { calls: number[]; start: NonNullable<VisionCliOptions["createPaddleSession"]> } {
  const calls: number[] = [];
  return {
    calls,
    start: () => {
      const lines = (width: number): OcrLine[] => [
        { box: { x0: 0, x1: 1, y0: 0, y1: 1 }, confidence: 0.99, orientation: "horizontal", text: answers[width] ?? "" },
      ];
      const session: OcrSession = {
        engine: {
          id: "paddle-fake",
          recognize: (image) => {
            calls.push(image.width);
            return Promise.resolve({ ok: true as const, value: lines(image.width) });
          },
        },
      };
      return Promise.resolve({ ok: true as const, value: session });
    },
  };
}

const PERFECT = { 120: "産業の振興", 160: "道路や橋の点検" } as const;

function answerJson(texts: readonly string[], direction = "horizontal"): string {
  return JSON.stringify({ lines: texts.map((text) => ({ direction, role: "body", text })) });
}

function fakeClient(answer: (request: ConverseRequest, index: number) => string | BedrockConverseResult): BedrockConverseClient & { requests: ConverseRequest[] } {
  const requests: ConverseRequest[] = [];
  return {
    converse: (request) => {
      const index = requests.length;
      requests.push(request);
      const made = answer(request, index);
      return Promise.resolve(
        typeof made === "string"
          ? { ok: true as const, value: { elapsedMs: 120, status: 200, text: made, usage: { inputTokens: 900, outputTokens: 50 } } }
          : made,
      );
    },
    requests,
  };
}

function widthOf(request: ConverseRequest): number {
  const bytes = request.images?.[0]?.bytes;
  return bytes === undefined ? 0 : (pngSizeOf(bytes)?.width ?? 0);
}

const EXPECTED_BY_WIDTH: Readonly<Record<number, string>> = { 120: "産業の振興", 160: "道路や橋の点検" };

function options(root: string, argv: readonly string[], extra: Partial<VisionCliOptions> = {}): { lines: string[]; run: () => Promise<number> } {
  const lines: string[] = [];
  return {
    lines,
    run: () =>
      runOcrVisionCli({
        argv,
        environment: {},
        now: () => new Date("2026-12-10T01:02:03.456Z"),
        pacer: NO_WAIT,
        samples: samplesSeam(),
        workspaceRoot: root,
        write: (line) => lines.push(line),
        ...extra,
      }),
  };
}

describe("ocr-vision plan", () => {
  it("prints what would be sent and what it would cost, asks for the approval by digest, and sends nothing", async () => {
    await withTemporaryTestDirectory(async (root) => {
      let clientsMade = 0;
      const run = options(root, ["plan", "--models", "both"], {
        createClient: () => {
          clientsMade += 1;
          return fakeClient(() => "{}");
        },
      });

      expect(await run.run(), run.lines.join("\n")).toBe(0);

      const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }, { modelId: "jp.anthropic.claude-opus-5-5" }]);
      const digest = plan === undefined ? "" : ocrEvalPlanDigest(plan);
      expect(run.lines[0]).toBe(`plan version=1 digest=${digest}`);
      expect(run.lines.filter((line) => line.startsWith("plan step "))).toHaveLength(4);
      expect(run.lines).toContain("plan data kind=SYNTHETIC realDocuments=none");
      expect(run.lines.at(-1)).toBe(`code=OCR_EVAL_NOT_APPROVED approve-with=${OCR_EVAL_APPROVAL_ENV}=${digest} sent=none`);
      expect(run.lines.some((line) => line.startsWith("plan total calls=4 typicalUsd="))).toBe(true);
      expect(clientsMade).toBe(0);
    }, "vision-cli-plan");
  });

  it("says that the approval matches when the digest is the one of the plan", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }]);
      const digest = plan === undefined ? "" : ocrEvalPlanDigest(plan);
      const run = options(root, ["plan"], { environment: { [OCR_EVAL_APPROVAL_ENV]: digest } });

      expect(await run.run(), run.lines.join("\n")).toBe(0);
      expect(run.lines.at(-1)).toBe("plan approval=MATCHES (a run with this plan may send the pictures above)");
    }, "vision-cli-plan-approved");
  });

  it("refuses an unknown model, an unknown sample and any other argument", async () => {
    await withTemporaryTestDirectory(async (root) => {
      for (const argv of [["plan", "--models", "gpt"], ["plan", "--samples", "nope"], ["plan", "extra"], ["plan", "--bogus", "1"], ["nothing"]]) {
        expect(await options(root, argv).run()).toBe(1);
      }
    }, "vision-cli-plan-bad");
  });
});

describe("ocr-vision eval with PaddleOCR only", () => {
  it("scores the engine, prints numbers only, saves the report and passes when every sample is read", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const paddle = paddleSession(PERFECT);
      const run = options(root, ["eval", "--engines", "paddle"], { createPaddleSession: paddle.start });

      expect(await run.run(), run.lines.join("\n")).toBe(0);

      expect(run.lines.some((line) => line.includes("verdict=ACCURATE_ENOUGH"))).toBe(true);
      expect(run.lines.some((line) => line.startsWith("Summary engine=paddle-fake"))).toBe(true);
      const saved = run.lines.find((line) => line.startsWith("Report saved: "));
      expect(saved).toBe("Report saved: data/real/ocr-eval/20261210T010203456Z/report.json (numbers only; local, not tracked by Git)");
      const report = JSON.parse(await readFile(join(root, "data", "real", "ocr-eval", "20261210T010203456Z", "report.json"), "utf8")) as { minF1: number };
      expect(report.minF1).toBe(0.95);
      expect(run.lines.join("\n")).not.toContain("産業");
      expect(paddle.calls).toEqual([120, 160]);
    }, "vision-cli-eval-paddle");
  });

  it("exits 1 when an engine does not reach the mark, and says which kind of sample failed", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const paddle = paddleSession({ 120: "産業の振興", 160: "道路" });
      const run = options(root, ["eval", "--engines", "paddle"], { createPaddleSession: paddle.start });

      expect(await run.run()).toBe(1);
      expect(run.lines.some((line) => line.includes("verdict=NOT_ACCURATE_ENOUGH reasons=SAMPLE_BELOW_MIN_F1"))).toBe(true);
    }, "vision-cli-eval-fail");
  });

  it("refuses a pass mark below the standard before it starts anything", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const paddle = paddleSession(PERFECT);
      const run = options(root, ["eval", "--min-f1", "0.9"], { createPaddleSession: paddle.start });

      expect(await run.run()).toBe(1);
      expect(run.lines).toEqual(["code=MIN_F1_BELOW_STANDARD"]);
      expect(paddle.calls).toEqual([]);
    }, "vision-cli-eval-minf1");
  });

  it("accepts a stricter pass mark", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const run = options(root, ["eval", "--min-f1", "0.99"], { createPaddleSession: paddleSession(PERFECT).start });

      expect(await run.run(), run.lines.join("\n")).toBe(0);
      expect(run.lines.some((line) => line.includes("minF1=0.99"))).toBe(true);
    }, "vision-cli-eval-strict");
  });

  it("stops when the engine cannot start", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const failing = (): Promise<{ ok: false; error: OcrError }> => Promise.resolve({ error: { code: "OCR_MODEL_INVALID" }, ok: false });
      const run = options(root, ["eval"], { createPaddleSession: failing });

      expect(await run.run()).toBe(1);
      expect(run.lines).toEqual(["code=ENGINE_START_FAILED engine=paddle reason=OCR_MODEL_INVALID"]);
    }, "vision-cli-eval-start");
  });
});

describe("ocr-vision eval with Bedrock", () => {
  it("does not send a picture, and does not make the client, without the approval of the plan; PaddleOCR still runs", async () => {
    await withTemporaryTestDirectory(async (root) => {
      let clientsMade = 0;
      const run = options(root, ["eval", "--engines", "paddle,haiku"], {
        createClient: () => {
          clientsMade += 1;
          return fakeClient(() => "{}");
        },
        createPaddleSession: paddleSession(PERFECT).start,
      });

      expect(await run.run(), run.lines.join("\n")).toBe(0);

      expect(clientsMade).toBe(0);
      expect(run.lines.some((line) => line.startsWith("code=OCR_EVAL_NOT_APPROVED approve-with=BEDROCK_OCR_EVAL_APPROVAL="))).toBe(true);
      expect(run.lines.filter((line) => line.startsWith("Engine id="))).toHaveLength(1);
    }, "vision-cli-eval-unapproved");
  });

  it("sends a picture only for the plan whose digest was approved, and scores it beside PaddleOCR", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }]);
      const digest = plan === undefined ? "" : ocrEvalPlanDigest(plan);
      const client = fakeClient((request) => answerJson([EXPECTED_BY_WIDTH[widthOf(request)] ?? ""]));
      const run = options(root, ["eval", "--engines", "paddle,haiku"], {
        createClient: () => client,
        createPaddleSession: paddleSession(PERFECT).start,
        environment: { [OCR_EVAL_APPROVAL_ENV]: digest },
      });

      expect(await run.run(), run.lines.join("\n")).toBe(0);

      expect(client.requests).toHaveLength(2);
      for (const request of client.requests) {
        expect(request.modelId).toBe(HAIKU);
        expect(request.images).toHaveLength(1);
        // The answer limit is the one of the approved plan, not the longer one of a transcription of a page.
        expect(request.maxTokens).toBe(1500);
      }
      const engines = run.lines.filter((line) => line.startsWith("Engine id="));
      expect(engines).toHaveLength(2);
      expect(engines[1]).toContain("location=external verdict=ACCURATE_ENOUGH");
      expect(run.lines.some((line) => line.includes("costBasis=ACTUAL_TOKENS inputTokens=900 outputTokens=50"))).toBe(true);
    }, "vision-cli-eval-approved");
  });

  it("keeps what each engine read on the drawn pictures, with what was left out, misread or added, and prints counts only", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }]);
      const digest = plan === undefined ? "" : ocrEvalPlanDigest(plan);
      // Haiku adds a sentence that the picture does not have to the second picture.
      const client = fakeClient((request) =>
        widthOf(request) === 160 ? answerJson(["道路や橋の点検", "完了しました"]) : answerJson(["産業の振興"]),
      );
      const run = options(root, ["eval", "--engines", "paddle,haiku"], {
        createClient: () => client,
        createPaddleSession: paddleSession({ 120: "産業の振興", 160: "道路や稿の点" }).start,
        environment: { [OCR_EVAL_APPROVAL_ENV]: digest },
      });

      await run.run();

      expect(run.lines).toContain("Diff engine=paddle-fake sample=s-one omitted=0 misread=0 added=0 unreadableMarks=0");
      expect(run.lines).toContain("Diff engine=paddle-fake sample=s-two omitted=1 misread=1 added=0 unreadableMarks=0");
      expect(run.lines.some((line) => line.startsWith("Diff engine=bedrock-converse@jp.anthropic.claude-haiku-5-5+") && line.includes("sample=s-two omitted=0 misread=0 added=6 "))).toBe(true);
      expect(run.lines).toContain("Readings saved: data/real/ocr-eval/20261210T010203456Z/synthetic-readings.json (text of the invented sentences only; local, not tracked by Git)");
      // The text itself is in the local file and never on the screen.
      expect(run.lines.join("\n")).not.toContain("完了しました");

      const saved = JSON.parse(
        await readFile(join(root, "data", "real", "ocr-eval", "20261210T010203456Z", "synthetic-readings.json"), "utf8"),
      ) as { readings: { diff: { segments: unknown[] } | null; engineId: string; sampleId: string; text: string | null }[]; runId: string };
      expect(saved.runId).toBe("20261210T010203456Z");
      expect(saved.readings).toHaveLength(4);
      const haikuSecond = saved.readings.find((reading) => reading.engineId.includes("haiku") && reading.sampleId === "s-two");
      expect(haikuSecond?.text).toBe("道路や橋の点検\n完了しました");
      expect(haikuSecond?.diff?.segments).toEqual([{ actual: "完了しました", expected: "", kind: "ADDED" }]);
    }, "vision-cli-eval-readings");
  });

  it("does not take an approval of another plan (another model) for the approval of this one", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const other = buildOcrEvalPlan(SAMPLES, [{ modelId: "jp.anthropic.claude-opus-5-5" }]);
      const client = fakeClient(() => "{}");
      const run = options(root, ["eval", "--engines", "haiku"], {
        createClient: () => client,
        environment: { [OCR_EVAL_APPROVAL_ENV]: other === undefined ? "" : ocrEvalPlanDigest(other) },
      });

      await run.run();

      expect(client.requests).toHaveLength(0);
    }, "vision-cli-eval-other-plan");
  });

  it("stops before anything is sent when the worst case is over the cost ceiling", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const client = fakeClient(() => "{}");
      const run = options(root, ["eval", "--engines", "haiku", "--max-cost-usd", "0.000001"], { createClient: () => client });

      expect(await run.run()).toBe(1);
      expect(run.lines.some((line) => line.startsWith("code=PLAN_OVER_BUDGET worstCaseUsd="))).toBe(true);
      expect(client.requests).toHaveLength(0);
    }, "vision-cli-eval-budget");
  });

  it("scores a transcription that is wrong, and a transcription that is not the one JSON shape, as failures of the engine", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const plan = buildOcrEvalPlan(SAMPLES, [{ modelId: HAIKU }]);
      const client = fakeClient((_request, index) => (index === 0 ? answerJson(["産業"]) : "この資料は道路について述べています。"));
      const run = options(root, ["eval", "--engines", "haiku"], {
        createClient: () => client,
        environment: { [OCR_EVAL_APPROVAL_ENV]: plan === undefined ? "" : ocrEvalPlanDigest(plan) },
      });

      expect(await run.run()).toBe(1);

      expect(run.lines.some((line) => line.includes("verdict=NOT_ACCURATE_ENOUGH reasons=ENGINE_FAILED,SAMPLE_BELOW_MIN_F1"))).toBe(true);
      expect(run.lines.some((line) => line.includes("error=RESPONSE_INVALID"))).toBe(true);
    }, "vision-cli-eval-bad-answers");
  });

  it("refuses a real document's pictures without --source, and never sends them without an open gate", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const real = [sample("region-A", 120, "産業の振興", { documentSha256: "d".repeat(64), origin: "TYPED_REAL_DOCUMENT" })];
      const client = fakeClient(() => "{}");
      const noSource = options(root, ["eval", "--engines", "haiku"], { createClient: () => client, samples: samplesSeam(real) });

      expect(await noSource.run()).toBe(1);
      expect(noSource.lines[0]).toContain("code=SOURCE_REQUIRED");

      const unknown = options(root, ["eval", "--engines", "haiku", "--source", "no-such-source"], { createClient: () => client, samples: samplesSeam(real) });
      await unknown.run();
      expect(unknown.lines.some((line) => line.startsWith(`code=TRANSMISSION_REFUSED model=${HAIKU} reasons=MANIFEST_NOT_FOUND sent=none`))).toBe(true);
      expect(client.requests).toHaveLength(0);
      // A run on a real document keeps numbers only: no text of any engine is written, and no Diff line is printed.
      expect(unknown.lines.some((line) => line.startsWith("Diff ") || line.startsWith("Readings saved"))).toBe(false);
      await expect(readFile(join(root, "data", "real", "ocr-eval", "20261210T010203456Z", "synthetic-readings.json"), "utf8")).rejects.toThrow();
    }, "vision-cli-eval-real");
  });
});

const RAW_PDF = new TextEncoder().encode("%PDF-1.4 a made-up file for the test");
const PDF_SHA = sha256Hex(RAW_PDF);

async function placeDocument(
  root: string,
  input: Readonly<{ approve: boolean; usage: "CONFIRMED" | "UNKNOWN" }>,
): Promise<void> {
  const realDataRoot = join(root, "data", "real");
  await mkdir(join(realDataRoot, "raw", "objects"), { recursive: true });
  await writeFile(join(realDataRoot, "raw", "objects", "test.pdf"), RAW_PDF);
  await createManifestStore(realDataRoot).save(manifestRecord({ sha256: PDF_SHA, usage: input.usage }));
  if (input.approve) {
    const target = join(realDataRoot, ...TRANSMISSION_APPROVAL_RELATIVE_PATH.split("/"));
    await mkdir(join(target, ".."), { recursive: true });
    await writeFile(
      target,
      JSON.stringify({
        approvals: [
          {
            approvedAt: "2099-04-13T01:00:00.000Z",
            approvedBy: "reviewer-1",
            basis: "利用条件と外部AIへの送信の方針を確認した。",
            modelIds: [HAIKU],
            revision: "r1",
            sha256: PDF_SHA,
            sourceId: "test-source",
          },
        ],
        schemaVersion: 1,
      }),
    );
  }
}

/** A page with one vertical heading column and one block of horizontal lines: two blocks to read. */
function pageRasterizer(): PageRasterizer & { calls: number } {
  const state = { calls: 0 };
  const boxes = [...columnBoxes(500, 40, 300, 1, 70, 0), ...lineBoxes(60, 440, 500, 3, 20, 8)];
  return {
    get calls() {
      return state.calls;
    },
    rasterize: (_bytes, requests) => {
      state.calls += 1;
      return Promise.resolve({
        ok: true as const,
        value: requests.map((request) => ({
          dpi: request.dpi ?? 300,
          height: 600,
          page: request.page,
          png: pngWithBoxes(640, 600, boxes),
          region: FULL_PAGE,
          width: 640,
        })),
      });
    },
  };
}

describe("ocr-vision transcribe", () => {
  const ARGV = ["transcribe", "--source", "test-source", "--page", "1", "--model", "haiku"];

  it("stops at the closed gate before it draws the page or makes the client: nothing is sent", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeDocument(root, { approve: false, usage: "UNKNOWN" });
      const render = pageRasterizer();
      let clientsMade = 0;
      const run = options(root, ARGV, {
        createClient: () => {
          clientsMade += 1;
          return fakeClient(() => "{}");
        },
        rasterizer: render,
      });

      expect(await run.run()).toBe(1);

      expect(run.lines).toEqual([`code=TRANSMISSION_REFUSED model=${HAIKU} reasons=USAGE_NOT_CONFIRMED,APPROVAL_MISSING sent=none`]);
      expect(render.calls).toBe(0);
      expect(clientsMade).toBe(0);
    }, "vision-cli-transcribe-closed");
  });

  it("stays closed with confirmed terms of use but no written approval, and with an approval but unconfirmed terms", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeDocument(root, { approve: false, usage: "CONFIRMED" });
      const noApproval = options(root, ARGV, { createClient: () => fakeClient(() => "{}"), rasterizer: pageRasterizer() });
      expect(await noApproval.run()).toBe(1);
      expect(noApproval.lines[0]).toContain("reasons=APPROVAL_MISSING");

      await placeDocument(root, { approve: true, usage: "UNKNOWN" });
      const noTerms = options(root, ARGV, { createClient: () => fakeClient(() => "{}"), rasterizer: pageRasterizer() });
      expect(await noTerms.run()).toBe(1);
      expect(noTerms.lines[0]).toContain("reasons=USAGE_NOT_CONFIRMED");
    }, "vision-cli-transcribe-half-open");
  });

  it("is closed for a source that is not in the Source Manifest", async () => {
    await withTemporaryTestDirectory(async (root) => {
      const run = options(root, ["transcribe", "--source", "ghost", "--page", "1", "--model", "haiku"], { createClient: () => fakeClient(() => "{}"), rasterizer: pageRasterizer() });

      expect(await run.run()).toBe(1);
      expect(run.lines).toEqual(["code=TRANSMISSION_REFUSED reasons=MANIFEST_NOT_FOUND sent=none"]);
    }, "vision-cli-transcribe-ghost");
  });

  it("reads each block of the page alone, saves the lines with their place and the sources as UNREVIEWED, and prints no text", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeDocument(root, { approve: true, usage: "CONFIRMED" });
      const client = fakeClient((_request, index) =>
        index === 0 ? answerJson(["うみの"], "vertical") : answerJson(["産業の振興", "道路や橋の点検"]),
      );
      const run = options(root, ARGV, { createClient: () => client, rasterizer: pageRasterizer() });

      expect(await run.run(), run.lines.join("\n")).toBe(0);

      expect(client.requests).toHaveLength(2);
      expect(run.lines.join("\n")).not.toContain("うみの");
      expect(run.lines.join("\n")).not.toContain("産業");
      const summary = run.lines[0] ?? "";
      expect(summary).toContain(`source=test-source revision=r1 sha256=${PDF_SHA} page=1`);
      expect(summary).toContain("status=COMPLETE blocks=2 transcribed=2 calls=2");
      expect(summary).toContain("review=UNREVIEWED");

      const directory = join(root, "data", "real", "ocr", PDF_SHA, "vision-bedrock-haiku-5-5");
      const results = VisionResultsSchema.parse(JSON.parse(await readFile(join(directory, "vision-results.json"), "utf8")));
      expect(results).toMatchObject({
        externalAi: { approvedBy: "reviewer-1", imagesSent: 2, provider: "AWS_BEDROCK" },
        failure: null,
        modelId: HAIKU,
        review: "UNREVIEWED",
        source: { revision: "r1", sha256: PDF_SHA, sourceId: "test-source" },
        status: "COMPLETE",
        textLayerUsed: false,
        thinking: "DISABLED",
        totals: { calls: 2 },
      });
      expect(results.regions.map((region) => region.id)).toEqual(["S01", "S02"]);
      expect(results.regions[0]).toMatchObject({ orientationHint: "vertical", page: 1, usage: { inputTokens: 900, outputTokens: 50 } });
      expect(results.regions[0]?.lines).toEqual([{ direction: "vertical", n: 1, role: "body", text: "うみの" }]);
      // The place on the page: the heading column is at the right of the page, the lines at the left and lower.
      expect(results.regions[0]?.box.x0).toBeGreaterThan(0.7);
      expect(results.regions[1]?.box.y0).toBeGreaterThan(0.6);
      const text = await readFile(join(directory, "region-S02-vision.txt"), "utf8");
      expect(text).toContain("001 [H body] 産業の振興");
      expect(JSON.stringify(results)).not.toContain("Bearer");
    }, "vision-cli-transcribe-open");
  });

  it("stops at the first answer that is not a copy, keeps what was read before it, and sends no more", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeDocument(root, { approve: true, usage: "CONFIRMED" });
      const client = fakeClient((_request, index) => (index === 0 ? answerJson(["うみの"], "vertical") : "要約: この資料は…"));
      const run = options(root, ARGV, { createClient: () => client, rasterizer: pageRasterizer() });

      expect(await run.run()).toBe(1);

      expect(client.requests).toHaveLength(2);
      expect(run.lines.at(-1)).toBe("code=TRANSCRIBE_STOPPED reason=RESPONSE_INVALID");
      const results = VisionResultsSchema.parse(
        JSON.parse(await readFile(join(root, "data", "real", "ocr", PDF_SHA, "vision-bedrock-haiku-5-5", "vision-results.json"), "utf8")),
      );
      expect(results).toMatchObject({ failure: "RESPONSE_INVALID", status: "INCOMPLETE" });
      expect(results.regions).toHaveLength(1);
    }, "vision-cli-transcribe-stop");
  });

  it("does not start when the page has more blocks than the calls it may make, or would cost more than the ceiling", async () => {
    await withTemporaryTestDirectory(async (root) => {
      await placeDocument(root, { approve: true, usage: "CONFIRMED" });
      const client = fakeClient(() => "{}");

      const tooMany = options(root, [...ARGV, "--max-calls", "1"], { createClient: () => client, rasterizer: pageRasterizer() });
      expect(await tooMany.run()).toBe(1);
      expect(tooMany.lines).toEqual(["code=TOO_MANY_BLOCKS blocks=2 maxCalls=1 sent=none"]);

      const dear = options(root, [...ARGV, "--max-cost-usd", "0.000001"], { createClient: () => client, rasterizer: pageRasterizer() });
      expect(await dear.run()).toBe(1);
      expect(dear.lines[0]).toContain("code=PLAN_OVER_BUDGET calls=2");
      expect(client.requests).toHaveLength(0);
    }, "vision-cli-transcribe-limits");
  });

  it("refuses arguments that are not valid before it reads anything", async () => {
    await withTemporaryTestDirectory(async (root) => {
      for (const argv of [
        ["transcribe"],
        ["transcribe", "--source", "x", "--page", "0", "--model", "haiku"],
        ["transcribe", "--source", "x", "--page", "1", "--model", "gpt"],
        ["transcribe", "--source", "x", "--page", "1", "--model", "haiku", "--max-calls", "999"],
        ["transcribe", "--source", "x", "--page", "1", "--model", "haiku", "--max-cost-usd", "5"],
      ]) {
        const run = options(root, argv);
        expect(await run.run()).toBe(1);
        expect(run.lines).toEqual(["code=ARGUMENT_INVALID"]);
      }
    }, "vision-cli-transcribe-args");
  });
});
