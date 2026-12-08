import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { SourceManifestRecord } from "@ehime-vote-navigator/contracts";
import {
  sha256Hex,
  validateDataBoundary,
  type RegisteredElection,
  type Result,
  type ValidatedRegistry,
} from "@ehime-vote-navigator/domain";

import { createFileStageStore } from "../../analysis/stageStore.js";
import { INJECTED_EXTRACTOR_ID, extractAndStore } from "../../extract/storedExtraction.js";
import { PDFJS_EXTRACTOR_ID, createPdfjsTextExtractor } from "../../extract/pdfjsTextExtractor.js";
import type { PdfTextExtractor } from "../../extract/pdfTextExtractor.js";
import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";
import {
  APPROVAL_FILE_RELATIVE_PATH,
  ApprovalFileSchema,
  EMPTY_APPROVALS,
  resolveReview,
  type ApprovalFile,
} from "./approvals.js";
import {
  ELECTION_REAL_EXPORT_RELATIVE_PATH,
  ELECTION_REAL_EXPORT_STORAGE_PATH,
  ElectionRealExportSchema,
  type ElectionRealExport,
  type ExportMaterial,
} from "./exportSchema.js";
import { extractElectionFacts, type FactSource } from "./facts.js";
import { createManifestStore } from "./manifestStore.js";
import { htmlToTextLines } from "./officialText.js";
import type { MaterialPlan } from "./plan.js";

export const BUILD_ERROR_CODES = [
  "UNKNOWN_ELECTION",
  "MANIFEST_MISSING",
  "RAW_UNREADABLE",
  "CHECKSUM_MISMATCH",
  "EXTRACTION_FAILED",
  "APPROVALS_INVALID",
  "EXPORT_INVALID",
  "BOUNDARY_REJECTED",
  "WRITE_FAILED",
] as const;

export type BuildErrorCode = (typeof BUILD_ERROR_CODES)[number];
export type BuildError = Readonly<{ code: BuildErrorCode; sourceId?: string }>;

export type BuildExportDeps = Readonly<{
  /** Test seam for the PDF text layer; pdfjs-dist is used by default. */
  extractor?: PdfTextExtractor;
  now: () => Date;
  plan: MaterialPlan;
  realDataRoot: string;
  registry: ValidatedRegistry;
}>;

export type BuildExportOutcome = Readonly<{
  contentHash: string;
  export: ElectionRealExport;
  relativePath: string;
}>;

function fail(code: BuildErrorCode, sourceId?: string): Result<never, BuildError> {
  return { ok: false, error: { code, ...(sourceId === undefined ? {} : { sourceId }) } };
}

async function readApprovals(realDataRoot: string): Promise<Result<ApprovalFile, BuildError>> {
  let text: string;
  try {
    text = await readFile(join(realDataRoot, ...APPROVAL_FILE_RELATIVE_PATH.split("/")), "utf8");
  } catch (error) {
    const missing =
      typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
    return missing ? { ok: true, value: EMPTY_APPROVALS } : fail("APPROVALS_INVALID");
  }
  try {
    const parsed = ApprovalFileSchema.safeParse(JSON.parse(text.replace(/^\uFEFF/u, "")));
    return parsed.success ? { ok: true, value: parsed.data } : fail("APPROVALS_INVALID");
  } catch {
    return fail("APPROVALS_INVALID");
  }
}

function officialUrlOf(record: SourceManifestRecord): string | undefined {
  return record.reference.kind === "url" ? record.reference.url : undefined;
}

type LoadedSource = Readonly<{
  factSource: FactSource;
  record: SourceManifestRecord;
  /** Whether any page has text (PDF) or the page has lines (HTML). */
  hasText: boolean;
}>;

async function loadSource(
  deps: BuildExportDeps,
  election: RegisteredElection,
  record: SourceManifestRecord,
  role: FactSource["role"],
  format: "pdf" | "html",
): Promise<Result<LoadedSource, BuildError>> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(
      await readFile(join(deps.realDataRoot, "raw", ...record.rawSnapshotRelativePath.split("/"))),
    );
  } catch {
    return fail("RAW_UNREADABLE", record.sourceId);
  }
  if (sha256Hex(bytes) !== record.sourceChecksum) {
    return fail("CHECKSUM_MISMATCH", record.sourceId);
  }

  const base = { revision: record.revision, role, sourceChecksum: record.sourceChecksum, sourceId: record.sourceId };
  if (format === "html") {
    const lines = htmlToTextLines(new TextDecoder("utf-8").decode(bytes));
    return { ok: true, value: { factSource: { ...base, lines }, hasText: lines.length > 0, record } };
  }

  const stored = await extractAndStore({
    bytes,
    candidates: election.candidates,
    extractor: deps.extractor ?? createPdfjsTextExtractor(),
    extractorId: deps.extractor === undefined ? PDFJS_EXTRACTOR_ID : INJECTED_EXTRACTOR_ID,
    now: deps.now,
    revision: record.revision,
    sourceId: record.sourceId,
    sourceSha256: record.sourceChecksum,
    store: createFileStageStore({ realDataRoot: deps.realDataRoot }),
  });
  if (!stored.ok) {
    return fail("EXTRACTION_FAILED", record.sourceId);
  }
  const pages = stored.value.output.pages.map((page) => page.text);
  return {
    ok: true,
    value: {
      factSource: { ...base, pages },
      hasText: pages.some((text) => text.trim() !== ""),
      record,
    },
  };
}

/**
 * Builds the local-only export of official election data from the registered materials:
 * reads each raw file (checking its SHA-256), takes its text layer through the existing
 * EXTRACT stage, reads facts with fixed rules, applies the human decisions of the
 * approval file, and writes one validated file below `data/real`. Nothing here calls
 * Bedrock or any network, and nothing is approved by this code.
 */
export async function buildElectionRealExport(
  deps: BuildExportDeps,
): Promise<Result<BuildExportOutcome, BuildError>> {
  const election = deps.registry.elections.find((entry) => entry.electionId === deps.plan.electionId);
  if (election === undefined) {
    return fail("UNKNOWN_ELECTION");
  }

  let latest: readonly SourceManifestRecord[];
  try {
    latest = await createManifestStore(deps.realDataRoot).listLatest();
  } catch {
    return fail("MANIFEST_MISSING");
  }
  const loaded: LoadedSource[] = [];
  for (const item of deps.plan.materials) {
    const record = latest.find((entry) => entry.sourceId === item.sourceId && entry.electionId === election.electionId);
    if (record === undefined) {
      return fail("MANIFEST_MISSING", item.sourceId);
    }
    const source = await loadSource(deps, election, record, item.role, item.format);
    if (!source.ok) {
      return source;
    }
    loaded.push(source.value);
  }

  const approvals = await readApprovals(deps.realDataRoot);
  if (!approvals.ok) {
    return approvals;
  }

  const extraction = extractElectionFacts(
    election,
    loaded.map(({ factSource }) => factSource),
  );
  const recordOf = new Map<string, SourceManifestRecord>(
    loaded.map(({ record }) => [String(record.sourceId), record] as const),
  );

  const facts = extraction.facts.map((fact) => {
    const record = recordOf.get(fact.sourceId);
    return {
      candidateId: fact.candidateId,
      checks: [...fact.checks],
      factId: fact.factId,
      kind: fact.kind,
      locator: fact.locator,
      note: fact.note,
      quote: fact.quote,
      review:
        record === undefined
          ? { blockedBy: null, reviewedAt: null, reviewerId: null, status: "PENDING" as const }
          : resolveReview(fact, record, approvals.value),
      revision: fact.revision,
      sourceChecksum: fact.sourceChecksum,
      sourceId: fact.sourceId,
      valueDate: fact.valueDate,
      valueNumber: fact.valueNumber,
      valueText: fact.valueText,
    };
  });

  const materials: ExportMaterial[] = [];
  for (const item of deps.plan.materials) {
    const source = loaded.find(({ record }) => record.sourceId === item.sourceId);
    const officialUrl = source === undefined ? undefined : officialUrlOf(source.record);
    if (source === undefined || officialUrl === undefined) {
      return fail("EXPORT_INVALID", item.sourceId);
    }
    const { record } = source;
    const textLayer: ExportMaterial["textLayer"] =
      item.format === "html"
        ? "HTML_TEXT"
        : !source.hasText
          ? "NONE"
          : item.role === "BULLETIN" && extraction.bulletinBody === "NOT_IN_TEXT_LAYER"
            ? "HEADER_ONLY"
            : "TEXT";
    materials.push({
      adoptionDecision: record.adoptionDecision,
      adoptionReason: record.adoptionReason,
      issuer: record.issuer,
      officialUrl,
      publishedAt: record.publishedAt,
      retrievedAt: record.retrievedAt,
      revision: record.revision,
      role: item.role,
      sha256: record.sourceChecksum,
      sourceId: record.sourceId,
      sourceType: record.sourceType,
      textLayer,
      title: record.title,
      usage: {
        checkedAt: record.usage.checkedAt,
        evidence: record.usage.evidence,
        status: record.usage.status,
      },
    });
  }

  const bulletin = materials.find((material) => material.role === "BULLETIN");
  const reasons: ElectionRealExport["policy"]["reasons"] =
    bulletin === undefined
      ? [{ code: "BULLETIN_NOT_REGISTERED", message: "選挙公報が登録されていないため、政策は表示できません。", sourceId: null }]
      : [
          ...(extraction.bulletinBody !== "IN_TEXT_LAYER"
            ? [
                {
                  code: "BULLETIN_BODY_NOT_IN_TEXT_LAYER" as const,
                  message:
                    "選挙公報の本文は画像で、文字の抽出にはOCRと人による原本との照合が必要です。照合が終わるまで政策の文は表示しません。",
                  sourceId: bulletin.sourceId,
                },
              ]
            : []),
          ...(bulletin.usage.status !== "CONFIRMED"
            ? [
                {
                  code: "BULLETIN_USAGE_NOT_CONFIRMED" as const,
                  message: "選挙公報の利用条件が未確認のため、正式な情報としては扱いません。",
                  sourceId: bulletin.sourceId,
                },
              ]
            : []),
        ];
  const policyReasons =
    reasons.length > 0
      ? reasons
      : [
          {
            code: "POLICY_UNITS_NOT_BUILT" as const,
            message: "政策の文は、原本との照合と人の承認が済んだものだけを扱います。まだ政策単位を作っていないため、政策は表示しません。",
            sourceId: bulletin?.sourceId ?? null,
          },
        ];

  const candidate = election.candidates.map(({ candidateId, name, nameForms }) => ({
    candidateId,
    name,
    nameForms: [...nameForms],
  }));
  const approvedFacts = facts.filter((fact) => fact.review.status === "APPROVED").length;
  const parsed = ElectionRealExportSchema.safeParse({
    candidates: candidate,
    counts: {
      approvedFacts,
      confirmedMaterials: materials.filter((material) => material.usage.status === "CONFIRMED").length,
      facts: facts.length,
      materials: materials.length,
      pendingFacts: facts.filter((fact) => fact.review.status === "PENDING").length,
    },
    dataKind: "REAL_AI",
    election: {
      electionDate: election.electionDate,
      electionId: election.electionId,
      name: election.name,
      status: election.status,
    },
    facts,
    findings: extraction.findings.map(({ code, message, sourceId }) => ({ code, message, sourceId })),
    generatedAt: deps.now().toISOString(),
    kind: "ELECTION_REAL_LOCAL_EXPORT",
    materials,
    policy: { reasons: policyReasons, status: "NOT_READY" },
    publication: "LOCAL_ONLY",
    schemaVersion: 1,
  });
  if (!parsed.success) {
    return fail("EXPORT_INVALID");
  }

  const boundary = validateDataBoundary({
    dataKind: "REAL_AI",
    records: [{ dataKind: "REAL_AI", payload: JSON.parse(JSON.stringify(parsed.data)) as unknown, recordId: "election-real-export" }],
    scope: "SCREEN",
    storagePath: ELECTION_REAL_EXPORT_STORAGE_PATH,
  });
  if (!boundary.ok) {
    return fail("BOUNDARY_REJECTED");
  }

  try {
    const written = await atomicReplaceFile({
      allowedRoot: deps.realDataRoot,
      bytes: new TextEncoder().encode(`${JSON.stringify(parsed.data, null, 2)}\n`),
      relativePath: ELECTION_REAL_EXPORT_RELATIVE_PATH,
    });
    return {
      ok: true,
      value: { contentHash: written.contentHash, export: parsed.data, relativePath: written.relativePath },
    };
  } catch {
    return fail("WRITE_FAILED");
  }
}
