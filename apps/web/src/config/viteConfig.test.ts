import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";
import type { Plugin, UserConfig } from "vite";

import { createWebViteConfig, LOCAL_REGIONAL_EVIDENCE_FILE } from "../../vite.config.js";
import { LOCAL_REGIONAL_EVIDENCE_URL } from "../features/values-v2/regionalEvidence.js";
import { WEB_BUILD_MARKER_FILENAME } from "./applicationMode.js";

function aliasFor(config: UserConfig, name: string): string | undefined {
  const aliases = config.resolve?.alias;
  if (aliases === undefined || Array.isArray(aliases)) {
    return undefined;
  }

  const replacement = (aliases as Record<string, string>)[name];
  return typeof replacement === "string" ? replacement : undefined;
}

function topLevelPlugins(config: UserConfig): Plugin[] {
  return (config.plugins ?? []).filter(
    (plugin): plugin is Plugin =>
      plugin !== false &&
      plugin !== null &&
      plugin !== undefined &&
      !Array.isArray(plugin) &&
      typeof plugin === "object" &&
      "name" in plugin,
  );
}

function findPlugin(config: UserConfig, name: string): Plugin | undefined {
  return topLevelPlugins(config).find((plugin) => plugin.name === name);
}

function pluginNames(config: UserConfig): string[] {
  return topLevelPlugins(config).map((plugin) => plugin.name);
}

describe("createWebViteConfig", () => {
  const webRoot = path.dirname(fileURLToPath(new URL("../../vite.config.ts", import.meta.url)));

  it.each([undefined, "development", "production", "test", "unknown"])(
    "uses the visitor entry and dist for mode %s",
    (mode) => {
      const config = createWebViteConfig(mode);

      expect(aliasFor(config, "#app-routes")).toBe(
        path.resolve(webRoot, "src/app/visitor/routes.tsx"),
      );
      expect(config.build?.outDir).toBe("dist");
      expect(config.server).toMatchObject({
        host: "127.0.0.1",
        port: 5173,
        strictPort: true,
      });
      expect(config.preview).toMatchObject({
        host: "127.0.0.1",
        port: 4173,
        strictPort: true,
      });
      expect(pluginNames(config)).toContain("web-build-marker");
    },
  );

  it("uses the analyst entry and isolated dist-analyst output only for analyst", () => {
    const config = createWebViteConfig("analyst");

    expect(aliasFor(config, "#app-routes")).toBe(
      path.resolve(webRoot, "src/app/analyst/routes.tsx"),
    );
    expect(config.build?.outDir).toBe("dist-analyst");
    expect(config.server).toMatchObject({
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
    });
    expect(config.preview).toMatchObject({
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
    });
    expect(pluginNames(config)).toContain("web-build-marker");
  });

  // The local evidence of the regional values diagnosis (real data, not in Git) is given by the dev server only, never built.
  it.each([undefined, "development", "production", "analyst", "test"])(
    "gives the local evidence of the diagnosis from the dev server only for mode %s",
    (mode) => {
      expect(findPlugin(createWebViteConfig(mode), "local-regional-evidence")?.apply).toBe("serve");
    },
  );

  it("gives one fixed file below data/real/work, and only for GET and HEAD of its own URL", () => {
    expect(
      path.relative(path.resolve(webRoot, "..", ".."), LOCAL_REGIONAL_EVIDENCE_FILE).split(path.sep).join("/"),
    ).toBe("data/real/work/regional-values/regional-evidence.json");

    type Handler = (request: { method?: string; url?: string }, response: unknown, next: () => void) => void;
    const uses: [string, Handler][] = [];
    const configureServer = findPlugin(createWebViteConfig("development"), "local-regional-evidence")?.configureServer;
    expect(typeof configureServer).toBe("function");
    (configureServer as (server: unknown) => void)({
      middlewares: { use: (route: string, handler: Handler) => uses.push([route, handler]) },
    });
    expect(uses.map(([route]) => route)).toEqual([LOCAL_REGIONAL_EVIDENCE_URL]);

    const handler = uses[0]?.[1];
    let passed = 0;
    handler?.({ method: "POST", url: "/" }, {}, () => {
      passed += 1;
    });
    handler?.({ method: "GET", url: "/other.json" }, {}, () => {
      passed += 1;
    });
    expect(passed).toBe(2);
  });

  // The past election (PAST_REAL) data and screens stay out of the visitor build and dev server.
  it.each([undefined, "development", "production", "unknown", "Analyst", " analyst", "TEST"])(
    "resolves #past-election to the module without the past election for mode %s",
    (mode) => {
      expect(aliasFor(createWebViteConfig(mode), "#past-election")).toBe(
        path.resolve(webRoot, "src/app/public/pastElectionExcluded.ts"),
      );
    },
  );

  it.each(["analyst", "test"])(
    "resolves #past-election to the past election module only for mode %s",
    (mode) => {
      expect(aliasFor(createWebViteConfig(mode), "#past-election")).toBe(
        path.resolve(webRoot, "src/app/public/pastElection.tsx"),
      );
    },
  );

  // The local verification data (LOCAL_REAL: official election data exported below data/real)
  // is read by the analyst build only. The visitor build, the dev server and the tests never read it.
  it.each([undefined, "development", "production", "test", "unknown", "Analyst", " analyst", "TEST"])(
    "resolves #local-election to the module without the local election data for mode %s",
    (mode) => {
      expect(aliasFor(createWebViteConfig(mode), "#local-election")).toBe(
        path.resolve(webRoot, "src/app/public/localElectionExcluded.ts"),
      );
    },
  );

  it("resolves #local-election to the local election module only for mode analyst", () => {
    expect(aliasFor(createWebViteConfig("analyst"), "#local-election")).toBe(
      path.resolve(webRoot, "src/app/public/localElection.tsx"),
    );
  });

  it.each([
    {
      mode: undefined,
      applicationMode: "VISITOR",
      outputDirectory: "dist",
    },
    {
      mode: "analyst",
      applicationMode: "ANALYST",
      outputDirectory: "dist-analyst",
    },
  ] as const)(
    "emits the $applicationMode build marker into $outputDirectory",
    ({ mode, applicationMode, outputDirectory }) => {
      const markerPlugin = findPlugin(
        createWebViteConfig(mode),
        "web-build-marker",
      );
      const emittedFiles: unknown[] = [];
      const generateBundle = markerPlugin?.generateBundle;

      expect(typeof generateBundle).toBe("function");
      if (typeof generateBundle !== "function") {
        return;
      }

      generateBundle.call(
        {
          emitFile(file: unknown) {
            emittedFiles.push(file);
            return "web-build-marker-reference";
          },
        } as never,
        {} as never,
        {} as never,
        false,
      );

      expect(emittedFiles).toHaveLength(1);
      expect(emittedFiles[0]).toMatchObject({
        type: "asset",
        fileName: WEB_BUILD_MARKER_FILENAME,
      });

      const emittedMarker = emittedFiles[0] as { source: string };
      expect(JSON.parse(emittedMarker.source)).toEqual({
        schemaVersion: 1,
        applicationMode,
        outputDirectory,
      });
    },
  );
});
