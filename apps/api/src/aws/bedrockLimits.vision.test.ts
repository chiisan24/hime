import { describe, expect, it } from "vitest";

import { headerOnlyPng } from "../../../../tests/harness/ocr-vision/images.js";
import type { BedrockConverseClient, BedrockConverseResult, ConverseRequest } from "./bedrockConverse.js";
import {
  INPUT_TOKENS_PER_IMAGE_CEILING,
  createLimitedConverseClient,
  worstCaseMicroUsd,
} from "./bedrockLimits.js";

const HAIKU = "jp.anthropic.claude-haiku-5-5";

function okResult(outputTokens: number): BedrockConverseResult {
  return {
    ok: true,
    value: { elapsedMs: 5, status: 200, text: "x", usage: { inputTokens: 100, outputTokens } },
  };
}

function fakeInner(outputTokens = 40): { client: BedrockConverseClient; requests: ConverseRequest[] } {
  const requests: ConverseRequest[] = [];
  return {
    client: {
      converse: (request) => {
        requests.push(request);
        return Promise.resolve(okResult(outputTokens));
      },
    },
    requests,
  };
}

const IMAGE = { bytes: headerOnlyPng(10, 10), format: "png" } as const;

describe("the worst case of a request with pictures", () => {
  it("is unchanged for a text request", () => {
    // 1,000 characters make at most 2,000 input tokens; the answer is at most 2,000 tokens: 2000 x 0.11 + 2000 x 0.55.
    expect(worstCaseMicroUsd(HAIKU, 1000)).toBe(1320);
  });

  it("adds the ceiling of a picture to the input and takes the answer limit that was asked for", () => {
    // (2,000 + 4,800) input tokens x 0.11 + 1,500 output tokens x 0.55.
    expect(worstCaseMicroUsd(HAIKU, 1000, { imageCount: 1, maxTokens: 1500 })).toBe(1573);
    expect(INPUT_TOKENS_PER_IMAGE_CEILING).toBe(4800);
    expect(worstCaseMicroUsd(HAIKU, 1000, { imageCount: 2, maxTokens: 1500 })).toBeGreaterThan(
      worstCaseMicroUsd(HAIKU, 1000, { imageCount: 1, maxTokens: 1500 }) ?? 0,
    );
  });
});

describe("the limits of a run with pictures", () => {
  const request: ConverseRequest = {
    images: [IMAGE],
    maxTokens: 1500,
    modelId: HAIKU,
    system: "a".repeat(400),
    text: "b".repeat(600),
  };

  it("counts the pictures in the worst case, and stops before a call that would pass the ceiling", async () => {
    const tight = fakeInner();
    const refusing = createLimitedConverseClient(tight.client, { maxCalls: 5, maxCostMicroUsd: 1572, stopAfterFailure: true });

    expect(await refusing.client.converse(request)).toEqual({ ok: false, error: { code: "RATE_LIMITED" } });
    expect(tight.requests).toHaveLength(0);
    expect(refusing.refusals()).toEqual(["COST_LIMIT"]);

    const exact = fakeInner();
    const allowing = createLimitedConverseClient(exact.client, { maxCalls: 5, maxCostMicroUsd: 1573, stopAfterFailure: true });
    expect((await allowing.client.converse(request)).ok).toBe(true);
    expect(exact.requests).toHaveLength(1);
    expect(allowing.state().committedMicroUsd).toBe(1573);
  });

  it("measures the headroom against the answer limit that was asked for, not the default one", async () => {
    const inner = fakeInner(1200);
    const limited = createLimitedConverseClient(inner.client, { maxCalls: 1, maxCostMicroUsd: 10_000, stopAfterFailure: true });

    await limited.client.converse(request);

    expect(limited.records()[0]).toMatchObject({ actualMicroUsd: expect.any(Number), outputHeadroom: 300, worstCaseMicroUsd: 1573 });
  });

  it("is the same as before for a text request", async () => {
    const inner = fakeInner(500);
    const limited = createLimitedConverseClient(inner.client, { maxCalls: 1, maxCostMicroUsd: 10_000, stopAfterFailure: true });

    await limited.client.converse({ modelId: HAIKU, system: "a".repeat(400), text: "b".repeat(600) });

    expect(limited.records()[0]).toMatchObject({ outputHeadroom: 1500, worstCaseMicroUsd: 1320 });
  });
});
