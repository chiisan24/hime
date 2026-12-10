import { afterEach, describe, expect, it, vi } from "vitest";

import { GET as getFromRepositoryRoot } from "../../api/cloud-check.js";
import { GET as getFromWebRoot } from "../../apps/web/api/cloud-check.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Vercel Functions の接続確認", () => {
  it.each([
    ["repo-root", getFromRepositoryRoot],
    ["apps-web", getFromWebRoot],
  ] as const)("%s の入口から既存の TypeScript モジュールを読み込める", async (location, get) => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL", "");

    const response = await get();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      probe: "cloud-check",
      location,
      environment: "preview",
      checks: {
        contractsSource: "ok",
        contractsPackage: "ok",
        apiManualEntries: "ok",
        blob: "skipped",
      },
    });
  });

  it("本番では 404 を返し、確認結果を出さない", async () => {
    vi.stubEnv("VERCEL_ENV", "production");

    for (const get of [getFromRepositoryRoot, getFromWebRoot]) {
      const response = await get();
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "not found" });
    }
  });
});
