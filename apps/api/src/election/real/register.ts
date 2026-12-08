import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { SourceManifestRecordSchema, type SourceManifestRecord } from "@ehime-vote-navigator/contracts";
import { sha256Hex, type Result, type ValidatedRegistry } from "@ehime-vote-navigator/domain";

import { ingest, toManifestDraft } from "../../ingest/ingest.js";
import { createFileIngestStore } from "../../ingest/ingestStore.js";
import { createManualPlacementSupplier } from "../../ingest/manualPlacementSupplier.js";
import { writeContentAddressedFile } from "../../store/atomicFiles.js";
import { createManifestStore } from "./manifestStore.js";
import type { MaterialPlan, MaterialPlanItem } from "./plan.js";

export const REGISTER_ERROR_CODES = [
  "UNKNOWN_ELECTION",
  "RAW_FILE_UNREADABLE",
  "PLAN_HASH_MISMATCH",
  "INGEST_REJECTED",
  "MANIFEST_INVALID",
  "STORE_FAILED",
] as const;

export type RegisterErrorCode = (typeof REGISTER_ERROR_CODES)[number];

export type RegisterError = Readonly<{
  code: RegisterErrorCode;
  /** The material that failed; absent for plan-level errors. */
  sourceId?: string;
  /** A short code from the lower layer (never a document value). */
  detail?: string;
}>;

export type RegisterOutcome = Readonly<{
  /** CREATED: a new raw revision. UNCHANGED: the same bytes were already registered. */
  ingest: "CREATED" | "UNCHANGED";
  manifest: "WRITTEN";
  revision: string;
  sha256: string;
  sourceId: string;
}>;

const JST_OFFSET_MILLISECONDS = 9 * 60 * 60 * 1000;

function japanDate(instant: string): string {
  return new Date(Date.parse(instant) + JST_OFFSET_MILLISECONDS).toISOString().slice(0, 10);
}

function fail(code: RegisterErrorCode, sourceId?: string, detail?: string): Result<never, RegisterError> {
  return {
    ok: false,
    error: {
      code,
      ...(sourceId === undefined ? {} : { sourceId }),
      ...(detail === undefined ? {} : { detail }),
    },
  };
}

function developerInput(plan: MaterialPlan, item: MaterialPlanItem) {
  return {
    adoptionDecision: item.adoptionDecision,
    adoptionReason: item.adoptionReason,
    adoptionRuleVersion: plan.adoptionRuleVersion,
    electionCorrespondenceEvidence: item.electionCorrespondenceEvidence,
    issuer: item.issuer,
    publishedAt: item.publishedAt,
    sourceType: item.sourceType,
    title: item.title,
    usage: item.usage,
  };
}

async function registerPdf(
  deps: Readonly<{ plan: MaterialPlan; realDataRoot: string; registry: ValidatedRegistry }>,
  item: MaterialPlanItem,
): Promise<Result<RegisterOutcome, RegisterError>> {
  const supplier = createManualPlacementSupplier({
    officialUrl: item.officialUrl,
    rawDirectory: join(deps.realDataRoot, "raw"),
    retrievedAt: item.retrievedAt,
  });
  const supplied = await supplier.supply(item.file);
  if (!supplied.ok) {
    return fail("RAW_FILE_UNREADABLE", item.sourceId, supplied.error.code);
  }
  if (sha256Hex(supplied.value.bytes) !== item.sha256) {
    return fail("PLAN_HASH_MISMATCH", item.sourceId);
  }

  const outcome = await ingest(deps.registry, createFileIngestStore({ realDataRoot: deps.realDataRoot }), supplied.value, {
    assignment: { state: "SHARED" },
    electionId: deps.plan.electionId,
    sourceId: item.sourceId,
  });
  if (!outcome.ok) {
    return fail("INGEST_REJECTED", item.sourceId, outcome.error.code);
  }

  const draft = toManifestDraft(outcome.value.record, developerInput(deps.plan, item));
  if (!draft.ok) {
    return fail("MANIFEST_INVALID", item.sourceId, draft.error.fields.join(","));
  }
  try {
    await createManifestStore(deps.realDataRoot).save(draft.value);
  } catch {
    return fail("STORE_FAILED", item.sourceId);
  }
  return {
    ok: true,
    value: {
      ingest: outcome.value.status,
      manifest: "WRITTEN",
      revision: outcome.value.record.revision,
      sha256: outcome.value.record.sha256,
      sourceId: item.sourceId,
    },
  };
}

/**
 * HTML snapshots do not go through `ingest` (it is PDF-only). The page is stored
 * content-addressed below `data/real/raw/objects` and gets its manifest record directly.
 */
async function registerHtml(
  deps: Readonly<{ plan: MaterialPlan; realDataRoot: string }>,
  item: MaterialPlanItem,
): Promise<Result<RegisterOutcome, RegisterError>> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(join(deps.realDataRoot, "raw", item.file)));
  } catch {
    return fail("RAW_FILE_UNREADABLE", item.sourceId);
  }
  if (bytes.byteLength === 0 || sha256Hex(bytes) !== item.sha256) {
    return fail("PLAN_HASH_MISMATCH", item.sourceId);
  }

  const store = createManifestStore(deps.realDataRoot);
  let existing: readonly SourceManifestRecord[];
  try {
    existing = await store.list(item.sourceId);
  } catch {
    return fail("STORE_FAILED", item.sourceId);
  }
  const latest = existing.at(-1);
  const revision =
    latest === undefined
      ? "r1"
      : latest.sourceChecksum === item.sha256
        ? latest.revision
        : `r${Number(latest.revision.slice(1)) + 1}`;

  let relativePath: string;
  try {
    await mkdir(join(deps.realDataRoot, "raw"), { recursive: true });
    relativePath = (
      await writeContentAddressedFile({
        allowedRoot: join(deps.realDataRoot, "raw"),
        bytes,
        directory: "objects",
        extension: ".html",
      })
    ).relativePath;
  } catch {
    return fail("STORE_FAILED", item.sourceId);
  }

  const parsed = SourceManifestRecordSchema.safeParse({
    adoptionDecision: item.adoptionDecision,
    adoptionReason: item.adoptionReason,
    adoptionRuleVersion: deps.plan.adoptionRuleVersion,
    candidateId: null,
    dataKind: "REAL_AI",
    electionCorrespondenceEvidence: item.electionCorrespondenceEvidence,
    electionId: deps.plan.electionId,
    issuer: item.issuer,
    publishedAt: item.publishedAt,
    rawSnapshotRelativePath: relativePath,
    reference: { kind: "url", url: item.officialUrl },
    retrievedAt: japanDate(item.retrievedAt),
    revision,
    sourceChecksum: item.sha256,
    sourceId: item.sourceId,
    sourceType: item.sourceType,
    title: item.title,
    usage: item.usage,
  });
  if (!parsed.success) {
    return fail("MANIFEST_INVALID", item.sourceId);
  }
  try {
    await store.save(parsed.data);
  } catch {
    return fail("STORE_FAILED", item.sourceId);
  }
  return {
    ok: true,
    value: {
      ingest: latest !== undefined && latest.sourceChecksum === item.sha256 ? "UNCHANGED" : "CREATED",
      manifest: "WRITTEN",
      revision,
      sha256: item.sha256,
      sourceId: item.sourceId,
    },
  };
}

/**
 * Registers every material of the plan: raw body, ingest record (PDF) and Source Manifest
 * record. Each file must match the SHA-256 pinned in the plan. Running it again with
 * the same plan changes nothing except the manifest, which follows the plan's usage review.
 */
export async function registerMaterials(
  deps: Readonly<{ plan: MaterialPlan; realDataRoot: string; registry: ValidatedRegistry }>,
): Promise<Result<readonly RegisterOutcome[], RegisterError>> {
  if (!deps.registry.elections.some((election) => election.electionId === deps.plan.electionId)) {
    return fail("UNKNOWN_ELECTION");
  }

  const outcomes: RegisterOutcome[] = [];
  for (const item of deps.plan.materials) {
    const result =
      item.format === "pdf" ? await registerPdf(deps, item) : await registerHtml(deps, item);
    if (!result.ok) {
      return result;
    }
    outcomes.push(result.value);
  }
  return { ok: true, value: outcomes };
}
