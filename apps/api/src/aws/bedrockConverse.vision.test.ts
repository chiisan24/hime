import { describe, expect, it } from "vitest";

import { headerOnlyPng } from "../../../../tests/harness/ocr-vision/images.js";
import {
  CONVERSE_MAX_TOKENS,
  CONVERSE_TIMEOUT_MS,
  CONVERSE_VISION_MAX_TOKENS,
  CONVERSE_VISION_TIMEOUT_MS,
  MAX_CONVERSE_IMAGES,
  MAX_CONVERSE_IMAGE_BYTES,
  MAX_CONVERSE_IMAGE_SIDE_PX,
  MAX_CONVERSE_IMAGE_TOTAL_BYTES,
  createBedrockConverseClient,
  pngSizeOf,
  type ConverseFetch,
  type ConverseRequestInit,
} from "./bedrockConverse.js";

const HAIKU = "jp.anthropic.claude-haiku-5-5";
const OPUS = "jp.anthropic.claude-opus-5-5";
const TOKEN = "test-token";
const ENVIRONMENT = Object.freeze({
  AWS_BEARER_TOKEN_BEDROCK: TOKEN,
  BEDROCK_GENERATION_MODEL_ID: HAIKU,
  BEDROCK_VERIFICATION_MODEL_ID: OPUS,
});

type Call = Readonly<{ init: ConverseRequestInit; url: string }>;

function fakeFetch(): { calls: Call[]; fetch: ConverseFetch } {
  const calls: Call[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ init, url });
      return Promise.resolve(
        new Response(JSON.stringify({ output: { message: { content: [{ text: "ok" }] } } }), { status: 200 }),
      );
    },
  };
}

function client(fetch: ConverseFetch, timeoutMs?: number) {
  return createBedrockConverseClient({
    environment: ENVIRONMENT,
    fetch,
    getToken: () => TOKEN,
    now: () => 1_000_000,
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
}

const PNG = headerOnlyPng(640, 480, 100);
const BASE = { modelId: HAIKU, system: "書き写してください。", text: "この画像の文字" } as const;

describe("a request with pictures", () => {
  it("sends each picture as a Base64 image block before the text, with the answer limit of a transcription", async () => {
    const { calls, fetch } = fakeFetch();

    const result = await client(fetch).converse({
      ...BASE,
      images: [{ bytes: PNG, format: "png" }],
      maxTokens: 3000,
    });

    expect(result.ok).toBe(true);
    const [call] = calls;
    expect(JSON.parse(call?.init.body ?? "null")).toEqual({
      system: [{ text: BASE.system }],
      messages: [
        {
          role: "user",
          content: [
            { image: { format: "png", source: { bytes: Buffer.from(PNG).toString("base64") } } },
            { text: BASE.text },
          ],
        },
      ],
      inferenceConfig: { maxTokens: 3000 },
    });
    expect(call?.init.headers).toEqual({ "Content-Type": "application/json", Authorization: `Bearer ${TOKEN}` });
    expect(call?.init.redirect).toBe("error");
  });

  it("keeps the request without pictures exactly as it was", async () => {
    const { calls, fetch } = fakeFetch();

    await client(fetch).converse(BASE);

    expect(JSON.parse(calls[0]?.init.body ?? "null")).toEqual({
      system: [{ text: BASE.system }],
      messages: [{ role: "user", content: [{ text: BASE.text }] }],
      inferenceConfig: { maxTokens: CONVERSE_MAX_TOKENS },
    });
  });

  it("uses the default answer limit of a transcription when none is given", async () => {
    const { calls, fetch } = fakeFetch();

    await client(fetch).converse({ ...BASE, images: [{ bytes: PNG, format: "png" }] });

    // Without `maxTokens` the limit of every request stays the one of the text requests.
    expect(JSON.parse(calls[0]?.init.body ?? "null").inferenceConfig).toEqual({ maxTokens: CONVERSE_MAX_TOKENS });
  });

  it("waits longer for a request with pictures than for a text request, and a shorter timeout can still be asked for", async () => {
    expect(CONVERSE_VISION_TIMEOUT_MS).toBeGreaterThan(CONVERSE_TIMEOUT_MS);
    // A service that never answers: the call ends when the timeout aborts it.
    const hanging: ConverseFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });

    const result = await client(hanging, 20).converse({ ...BASE, images: [{ bytes: PNG, format: "png" }] });

    expect(result).toEqual({ ok: false, error: { code: "TIMEOUT" } });
  });

  it("never returns or throws the bytes of a picture or the key when the call fails", async () => {
    const failing: ConverseFetch = () => Promise.reject(new Error(`secret ${TOKEN} ${Buffer.from(PNG).toString("base64")}`));

    const result = await client(failing).converse({ ...BASE, images: [{ bytes: PNG, format: "png" }] });

    expect(result).toEqual({ ok: false, error: { code: "NETWORK_ERROR" } });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });
});

describe("the limits on pictures are enforced before anything is sent", () => {
  async function refused(request: Record<string, unknown>) {
    const { calls, fetch } = fakeFetch();
    const result = await client(fetch).converse({ ...BASE, ...request } as never);
    return { calls, result };
  }

  it.each([
    ["an empty list", { images: [] }],
    ["a list that is not an array", { images: "x" }],
    ["a picture that is not an object", { images: [1] }],
    ["a format other than png", { images: [{ bytes: PNG, format: "jpeg" }] }],
    ["bytes that are not a Uint8Array", { images: [{ bytes: "abc", format: "png" }] }],
    ["bytes that do not start like a PNG", { images: [{ bytes: new Uint8Array(100), format: "png" }] }],
    ["a picture of no width", { images: [{ bytes: headerOnlyPng(0, 10), format: "png" }] }],
    ["a picture wider than the service takes", { images: [{ bytes: headerOnlyPng(MAX_CONVERSE_IMAGE_SIDE_PX + 1, 10), format: "png" }] }],
    ["a picture taller than the service takes", { images: [{ bytes: headerOnlyPng(10, MAX_CONVERSE_IMAGE_SIDE_PX + 1), format: "png" }] }],
  ])("refuses %s as INPUT_INVALID", async (_label, request) => {
    const { calls, result } = await refused(request);

    expect(result).toEqual({ ok: false, error: { code: "INPUT_INVALID" } });
    expect(calls).toHaveLength(0);
  });

  it("refuses more pictures than the limit as INPUT_TOO_LONG", async () => {
    const images = Array.from({ length: MAX_CONVERSE_IMAGES + 1 }, () => ({ bytes: PNG, format: "png" }));

    const { calls, result } = await refused({ images });

    expect(result).toEqual({ ok: false, error: { code: "INPUT_TOO_LONG" } });
    expect(calls).toHaveLength(0);
  });

  it("refuses a picture over the size of one picture, and pictures over the total, as INPUT_TOO_LONG", async () => {
    const big = headerOnlyPng(100, 100, MAX_CONVERSE_IMAGE_BYTES - 24 + 1);
    const nearLimit = headerOnlyPng(100, 100, MAX_CONVERSE_IMAGE_BYTES - 24);
    expect((await refused({ images: [{ bytes: big, format: "png" }] })).result).toEqual({
      ok: false,
      error: { code: "INPUT_TOO_LONG" },
    });
    // Two pictures of the largest size make exactly the total; a third is over it.
    expect(MAX_CONVERSE_IMAGE_BYTES * 2).toBe(MAX_CONVERSE_IMAGE_TOTAL_BYTES);
    expect(
      (await refused({ images: [{ bytes: nearLimit, format: "png" }, { bytes: nearLimit, format: "png" }] })).result.ok,
    ).toBe(true);
    const { calls, result } = await refused({
      images: [
        { bytes: nearLimit, format: "png" },
        { bytes: nearLimit, format: "png" },
        { bytes: nearLimit, format: "png" },
      ],
    });
    expect(result).toEqual({ ok: false, error: { code: "INPUT_TOO_LONG" } });
    expect(calls).toHaveLength(0);
  });

  it("accepts a picture exactly at the limits", async () => {
    const edge = headerOnlyPng(MAX_CONVERSE_IMAGE_SIDE_PX, MAX_CONVERSE_IMAGE_SIDE_PX, MAX_CONVERSE_IMAGE_BYTES - 24);

    const { calls, result } = await refused({ images: [{ bytes: edge, format: "png" }] });

    expect(result.ok).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it.each([
    ["zero", 0],
    ["a negative number", -5],
    ["a fraction", 100.5],
    ["a number over the transcription limit", CONVERSE_VISION_MAX_TOKENS + 1],
    ["not a number", "2000"],
  ])("refuses an answer limit that is %s", async (_label, maxTokens) => {
    const { calls, result } = await refused({ images: [{ bytes: PNG, format: "png" }], maxTokens });

    expect(result).toEqual({ ok: false, error: { code: "INPUT_INVALID" } });
    expect(calls).toHaveLength(0);
  });

  it("lets a text request lower its answer limit, and refuses to raise it above the text limit", async () => {
    const lowered = await refused({ maxTokens: 500 });
    expect(JSON.parse(lowered.calls[0]?.init.body ?? "null").inferenceConfig).toEqual({ maxTokens: 500 });

    const raised = await refused({ maxTokens: CONVERSE_MAX_TOKENS + 1 });
    expect(raised.result).toEqual({ ok: false, error: { code: "INPUT_INVALID" } });
    expect(raised.calls).toHaveLength(0);
  });

  it("refuses a model that is not allowed even with pictures", async () => {
    const { calls, result } = await refused({ images: [{ bytes: PNG, format: "png" }], modelId: "anthropic.other" });

    expect(result).toEqual({ ok: false, error: { code: "MODEL_NOT_ALLOWED" } });
    expect(calls).toHaveLength(0);
  });
});

describe("pngSizeOf", () => {
  it("reads the size from the header and refuses what is not a PNG header", () => {
    expect(pngSizeOf(headerOnlyPng(640, 480))).toEqual({ height: 480, width: 640 });
    expect(pngSizeOf(new Uint8Array(10))).toBeUndefined();
    const notIhdr = headerOnlyPng(1, 1);
    notIhdr[12] = 0x00;
    expect(pngSizeOf(notIhdr)).toBeUndefined();
  });
});
