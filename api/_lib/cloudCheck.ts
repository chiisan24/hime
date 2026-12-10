/*
 * Vercel Functions の接続確認（一時的なもの）。
 * Preview 環境で、Functions から既存の TypeScript モジュールと Private Blob を読み込めるかを確かめる。
 * 本番（VERCEL_ENV=production）では 404 を返す。秘密の値は返さない。
 * 管理機能の Functions ができたら削除する。
 */

type CheckResult = "ok" | "skipped" | `error: ${string}`;

const MAX_MESSAGE_LENGTH = 300;
const NO_STORE = { "cache-control": "no-store" };

function describeError(error: unknown): `error: ${string}` {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return `error: ${message.slice(0, MAX_MESSAGE_LENGTH)}`;
}

async function check(run: () => Promise<boolean>): Promise<CheckResult> {
  try {
    return (await run()) ? "ok" : "error: unexpected result";
  } catch (error) {
    return describeError(error);
  }
}

export async function cloudCheck(location: string): Promise<Response> {
  const environment = process.env.VERCEL_ENV ?? "local";
  if (environment === "production") {
    return Response.json({ error: "not found" }, { status: 404, headers: NO_STORE });
  }

  const checks = {
    // packages の TypeScript ソースを相対パスで読み込む。
    contractsSource: await check(async () => {
      const contracts = await import("../../packages/contracts/src/index.js");
      return !contracts.ElectionDefinitionSchema.safeParse({}).success;
    }),
    // ワークスペースのパッケージ名で読み込む（ビルド済みの dist が必要）。
    contractsPackage: await check(async () => {
      const contracts = await import("@ehime-vote-navigator/contracts");
      return !contracts.ElectionDefinitionSchema.safeParse({}).success;
    }),
    // 管理機能で再利用する apps/api のモジュール。
    apiManualEntries: await check(async () => {
      const manualEntries = await import("../../apps/api/src/election/real/manualEntries.js");
      return typeof manualEntries.checkManualElection === "function";
    }),
    // Blob ストアへの接続（一覧の読み取りだけ）。Vercel 上でだけ確かめる。
    blob:
      process.env.VERCEL === "1"
        ? await check(async () => {
            const { list } = await import("@vercel/blob");
            await list({ limit: 1 });
            return true;
          })
        : "skipped",
  } satisfies Record<string, CheckResult>;

  return Response.json(
    {
      probe: "cloud-check",
      location,
      environment,
      region: process.env.VERCEL_REGION ?? null,
      node: process.version,
      blobTokenConfigured: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
      checks,
    },
    { headers: NO_STORE },
  );
}
