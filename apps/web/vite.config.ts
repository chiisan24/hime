import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin, UserConfig } from "vite";

import {
  createWebBuildMarker,
  resolveBuildTarget,
  WEB_BUILD_MARKER_FILENAME,
} from "./src/config/applicationMode.js";
import type { BuildTarget } from "./src/config/applicationMode.js";
import { LOCAL_REGIONAL_EVIDENCE_URL } from "./src/features/values-v2/regionalEvidence.js";

const WEB_ROOT = path.dirname(fileURLToPath(import.meta.url));

/** `npm run regional-values -- real evidence export` が書く、地域価値観診断の根拠（実データ。Git の管理外） */
export const LOCAL_REGIONAL_EVIDENCE_FILE = path.resolve(
  WEB_ROOT,
  "..",
  "..",
  "data",
  "real",
  "work",
  "regional-values",
  "regional-evidence.json",
);

function routeEntryPath(target: BuildTarget): string {
  return path.resolve(
    WEB_ROOT,
    "src",
    "app",
    target.routeEntry,
    "routes.tsx",
  );
}

/**
 * 過去の選挙（data/electionDataSource.ts の "PAST_REAL"）の表示データと画面（#past-election）の実体。
 * 過去の選挙を含めるのは、分析者モード（analyst）と Vitest（test）だけにする。
 * 利用者向けのビルドと開発サーバー（production・development・その他のモード）は、過去の選挙を
 * 含まない差し替え（PAST_ELECTION が null）を使い、過去の選挙のデータを公開成果物に入れない
 * （scripts/build-boundary.mjs で確認する）。
 * 型の確認（tsc）は、tsconfig の paths で pastElection.tsx を見る。どちらの実体も同じ型で書き出す。
 */
function pastElectionEntryPath(mode: unknown): string {
  const includesPastElection = mode === "analyst" || mode === "test";

  return path.resolve(
    WEB_ROOT,
    "src",
    "app",
    "public",
    includesPastElection ? "pastElection.tsx" : "pastElectionExcluded.ts",
  );
}

/**
 * ローカル検証用の実データ（data/electionDataSource.ts の "LOCAL_REAL"）の画面と読み込み（#local-election）の実体。
 * 実データを読み込むのは、分析者モード（analyst）だけにする。
 * 利用者向けのビルドと開発サーバー（production・development・その他のモード）と、Vitest（test）は、
 * 実データを含まない差し替え（LOCAL_ELECTION が null）を使う。
 * テストは、実データのファイルの有無に左右されないようにするため、差し替えのほうを使う。
 * 公式資料から取り込んだ実データ（data/real は Git 管理外）を、公開成果物に入れない
 * （scripts/build-boundary.mjs で確認する）。
 * 型の確認（tsc）は、tsconfig の paths で localElection.tsx を見る。どちらの実体も同じ型で書き出す。
 */
function localElectionEntryPath(mode: unknown): string {
  return path.resolve(
    WEB_ROOT,
    "src",
    "app",
    "public",
    mode === "analyst" ? "localElection.tsx" : "localElectionExcluded.ts",
  );
}

function buildMarkerPlugin(target: BuildTarget): Plugin {
  return {
    name: "web-build-marker",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: WEB_BUILD_MARKER_FILENAME,
        source: `${JSON.stringify(createWebBuildMarker(target), null, 2)}\n`,
      });
    },
  };
}

/**
 * 地域価値観診断の根拠（実データ）を、開発サーバーだけが渡す（ローカル専用のプレビューの #regional-evidence が読む）。
 * apply: "serve" なので、ビルド（dist・dist-analyst）にも vite preview にも入らない。
 * 渡すのは決まった1つのファイル（LOCAL_REGIONAL_EVIDENCE_FILE）だけで、ほかの場所は読まない。ないときは 404。
 */
function localRegionalEvidencePlugin(): Plugin {
  return {
    name: "local-regional-evidence",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use(LOCAL_REGIONAL_EVIDENCE_URL, (request, response, next) => {
        const rest = (request.url ?? "/").split("?")[0];
        if ((request.method !== "GET" && request.method !== "HEAD") || (rest !== "/" && rest !== "")) {
          next();
          return;
        }
        void readFile(LOCAL_REGIONAL_EVIDENCE_FILE).then(
          (bytes) => {
            response.statusCode = 200;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.setHeader("Cache-Control", "no-store");
            response.end(request.method === "HEAD" ? undefined : bytes);
          },
          () => {
            response.statusCode = 404;
            response.setHeader("Cache-Control", "no-store");
            response.end();
          },
        );
      });
    },
  };
}

export function createWebViteConfig(mode: unknown): UserConfig {
  const target = resolveBuildTarget(mode);

  return {
    plugins: [react(), tailwindcss(), buildMarkerPlugin(target), localRegionalEvidencePlugin()],
    resolve: {
      alias: {
        "#app-routes": routeEntryPath(target),
        "#past-election": pastElectionEntryPath(mode),
        "#local-election": localElectionEntryPath(mode),
      },
    },
    build: {
      outDir: target.outputDirectory,
    },
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
    },
    preview: {
      host: "127.0.0.1",
      port: 4173,
      strictPort: true,
    },
  };
}

export default defineConfig(({ mode }) => createWebViteConfig(mode));
