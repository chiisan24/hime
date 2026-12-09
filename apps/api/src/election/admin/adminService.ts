import { mkdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

import { ElectionDefinitionSchema } from "@ehime-vote-navigator/contracts";
import { loadRegistry, type RegisteredElection, type Result, type ValidatedRegistry } from "@ehime-vote-navigator/domain";
import { z } from "zod";

import { createStoragePathConfig } from "../../config/paths.js";
import type { PdfTextExtractor } from "../../extract/pdfTextExtractor.js";
import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";
import { composeElectionRealExport, serializeElectionRealExport } from "../real/buildExport.js";
import { ELECTION_REAL_EXPORT_RELATIVE_PATH, ElectionRealExportSchema, type ElectionRealExport } from "../real/exportSchema.js";
import { LOCAL_ELECTIONS_RELATIVE_PATH } from "../real/localRegistry.js";
import {
  MANUAL_ENTRIES_RELATIVE_PATH,
  ManualEntriesFileSchema,
  ManualEntrySchema,
  ManualSourceSchema,
  checkManualElection,
  readManualEntries,
  type ManualElection,
  type ManualElectionDraft,
  type ManualEntriesFile,
  type ManualEntry,
  type ManualSource,
} from "../real/manualEntries.js";
import { MATERIAL_PLAN_RELATIVE_PATH, MaterialPlanSchema, type MaterialPlan } from "../real/plan.js";
import { readRegistryFile, serializeRegistry } from "../registryFile.js";

/*
 * The local election admin: reads the elections of `data/real/election/elections-local.json`
 * and the values of `data/real/election/manual-entries.json`, checks a draft from the admin
 * screen, previews the display data it would produce, and saves it.
 *
 * - Every path is fixed here; a request carries data only (no path, no command).
 * - The tracked files (`config/`) and the official documents (`data/real/raw`) are only read.
 * - Nothing is written unless the whole draft is valid and the display data can be built.
 * - Before a save, the current files are copied to `data/real/election/history/<time>/`;
 *   when a write fails, the files already written are put back.
 * - Nothing is approved here: manual values stay PENDING (see manualEntries.ts).
 */

export const ADMIN_HISTORY_RELATIVE_ROOT = "election/history";

export type AdminIssue = Readonly<{ message: string; path: string }>;

export type ElectionAdminErrorCode =
  | "REGISTRY_INVALID"
  | "MANUAL_ENTRIES_INVALID"
  | "PLAN_INVALID"
  | "DRAFT_INVALID"
  | "BUILD_FAILED"
  | "BACKUP_FAILED"
  | "SAVE_FAILED"
  | "ROLLBACK_FAILED";

export type ElectionAdminError = Readonly<{
  code: ElectionAdminErrorCode;
  /** A build error code or the backup folder below data/real; never a document value. */
  detail?: string;
  issues?: readonly AdminIssue[];
  message: string;
}>;

/** Plain messages for the person at the screen; the files concerned go to `detail` (shown as technical details). */
const ERROR_MESSAGES: Readonly<Record<ElectionAdminErrorCode, string>> = {
  REGISTRY_INVALID: "登録済みの選挙の情報を読み込めないか、内容に誤りがあります。",
  MANUAL_ENTRIES_INVALID: "保存済みの日程・投票情報・出典を読み込めないか、内容に誤りがあります。",
  PLAN_INVALID: "公式資料の登録内容に誤りがあります。",
  DRAFT_INVALID: "入力内容に直す点があるため、保存していません。",
  BUILD_FAILED: "確認画面に表示するデータを作れなかったため、保存していません。",
  BACKUP_FAILED: "今の内容の控えを残せなかったため、保存していません。",
  SAVE_FAILED: "保存に失敗したため、元の内容に戻しました。",
  ROLLBACK_FAILED: "保存に失敗し、元の内容への戻しも終わりませんでした。控えのファイルから戻してください。",
};

const ERROR_DETAILS: Readonly<Partial<Record<ElectionAdminErrorCode, string>>> = {
  REGISTRY_INVALID: "config/election/elections.json と data/real/election/elections-local.json を確認してください。",
  MANUAL_ENTRIES_INVALID: "data/real/election/manual-entries.json を確認してください。",
  PLAN_INVALID: "config/election/real-materials.json を確認してください。",
};

function adminError(
  code: ElectionAdminErrorCode,
  extra: Readonly<{ detail?: string; issues?: readonly AdminIssue[] }> = {},
): Result<never, ElectionAdminError> {
  const detail = extra.detail ?? ERROR_DETAILS[code];
  return {
    ok: false,
    error: { code, message: ERROR_MESSAGES[code], ...extra, ...(detail === undefined ? {} : { detail }) },
  };
}

const FACT_LABELS: Readonly<Record<string, string>> = {
  "announcement-date": "告示日",
  "election-date": "投票日の出典",
  "term-end-date": "任期満了日",
  "candidate-votes": "得票数",
  "valid-votes": "有効投票数",
  "invalid-votes": "無効投票数",
  "total-ballots": "投票総数",
  "count-sheet-voters": "投票者数（開票結果表）",
  electorate: "有権者数",
  voters: "投票者数",
  abstentions: "棄権者数",
  "turnout-percent": "投票率",
  "previous-turnout-percent": "前回の投票率",
  "early-voters-total": "期日前投票者数",
  "early-voters-percent": "期日前投票者の割合",
};

/* ---------- Summaries of the display data (what the LOCAL_REAL screens show) ---------- */

export type DisplayedValue = Readonly<{
  adoptionDecision: "ADOPTED" | "EXCLUDED" | null;
  blockedBy: "USAGE_NOT_CONFIRMED" | "NOT_ADOPTED" | null;
  candidateId: string | null;
  kind: string;
  origin: "MANUAL" | "DOCUMENT";
  reviewStatus: "PENDING" | "APPROVED" | "REJECTED";
  sourceTitle: string | null;
  usageStatus: "CONFIRMED" | "UNKNOWN" | "RESTRICTED" | null;
  valueDate: string | null;
  valueText: string;
}>;

export type ExportSummary = Readonly<{
  candidates: readonly Readonly<{ candidateId: string; name: string }>[];
  counts: ElectionRealExport["counts"];
  /** The first value of each item, which is the one the screens show. */
  displayed: readonly DisplayedValue[];
  election: Readonly<{ electionDate: string; electionId: string; name: string; status: string }>;
  findings: readonly Readonly<{ code: string; message: string; sourceId: string }>[];
  generatedAt: string;
  materials: readonly Readonly<{
    adoptionDecision: "ADOPTED" | "EXCLUDED";
    issuer: string;
    officialUrl: string;
    origin: "MANUAL" | "DOCUMENT";
    publishedAt: string;
    role: string;
    sourceId: string;
    sourceType: string;
    title: string;
    usageEvidence: string;
    usageStatus: "CONFIRMED" | "UNKNOWN" | "RESTRICTED";
  }>[];
}>;

export function summarizeExport(data: ElectionRealExport): ExportSummary {
  const materialById = new Map(data.materials.map((material) => [String(material.sourceId), material] as const));
  const seen = new Set<string>();
  const displayed: DisplayedValue[] = [];
  for (const fact of data.facts) {
    const key = `${fact.kind}:${fact.candidateId ?? ""}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const material = materialById.get(String(fact.sourceId));
    displayed.push({
      adoptionDecision: material?.adoptionDecision ?? null,
      blockedBy: fact.review.blockedBy,
      candidateId: fact.candidateId,
      kind: fact.kind,
      origin: fact.locator.kind === "manual-entry" ? "MANUAL" : "DOCUMENT",
      reviewStatus: fact.review.status,
      sourceTitle: material?.title ?? null,
      usageStatus: material?.usage.status ?? null,
      valueDate: fact.valueDate,
      valueText: fact.valueText,
    });
  }
  return {
    candidates: data.candidates.map(({ candidateId, name }) => ({ candidateId, name })),
    counts: data.counts,
    displayed,
    election: data.election,
    findings: data.findings,
    generatedAt: data.generatedAt,
    materials: data.materials.map((material) => ({
      adoptionDecision: material.adoptionDecision,
      issuer: material.issuer,
      officialUrl: material.officialUrl,
      origin: material.textLayer === "MANUAL" ? "MANUAL" : "DOCUMENT",
      publishedAt: material.publishedAt,
      role: material.role,
      sourceId: material.sourceId,
      sourceType: material.sourceType,
      title: material.title,
      usageEvidence: material.usage.evidence,
      usageStatus: material.usage.status,
    })),
  };
}

/* ---------- Reading the current files ---------- */

/** The local file has the shape of the registry file; unknown top-level keys are dropped. */
const LocalRegistryFileSchema = z.object({
  elections: z.array(ElectionDefinitionSchema),
  schemaVersion: z.literal(1),
});

type LocalElection = z.infer<typeof ElectionDefinitionSchema>;

type Context = Readonly<{
  current: ElectionRealExport | null;
  currentError: string | null;
  exportBytes: Uint8Array | null;
  localBytes: Uint8Array | null;
  localElections: readonly LocalElection[];
  manual: ManualEntriesFile;
  manualBytes: Uint8Array | null;
  plan: MaterialPlan | null;
  trackedElections: readonly unknown[];
  trackedRegistry: ValidatedRegistry;
}>;

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
}

function parseJson(bytes: Uint8Array): unknown {
  return JSON.parse(new TextDecoder().decode(bytes).replace(/^\uFEFF/u, ""));
}

function sameBytes(left: Uint8Array | null, right: Uint8Array): boolean {
  return left !== null && left.byteLength === right.byteLength && left.every((value, index) => value === right[index]);
}

export type AdminState = Readonly<{
  current: ExportSummary | null;
  currentError: string | null;
  localElections: readonly LocalElection[];
  manual: readonly ManualElection[];
  plan: Readonly<{ electionId: string; sourceIds: readonly string[] }> | null;
  trackedElections: readonly Readonly<{ electionId: string; name: string; status: string }>[];
}>;

export type AdminChanges = Readonly<{
  exportElection: Readonly<{ from: string | null; to: string }>;
  localRegistry: "CREATED" | "UPDATED" | "UNCHANGED";
  manualEntries: "CREATED" | "UPDATED" | "UNCHANGED";
}>;

export type AdminPreview =
  | Readonly<{ issues: readonly AdminIssue[]; valid: false }>
  | Readonly<{ changes: AdminChanges; summary: ExportSummary; valid: true }>;

export type AdminSaveOutcome = Readonly<{
  /** The folder below data/real that holds the files as they were before this save. */
  backup: string | null;
  changes: AdminChanges;
  summary: ExportSummary;
}>;

export type ElectionAdminService = Readonly<{
  preview: (draft: unknown) => Promise<Result<AdminPreview, ElectionAdminError>>;
  save: (draft: unknown) => Promise<Result<AdminSaveOutcome, ElectionAdminError>>;
  state: () => Promise<Result<AdminState, ElectionAdminError>>;
}>;

export type ElectionAdminDeps = Readonly<{
  /** Test seam for the PDF text layer; pdfjs-dist is used by default. */
  extractor?: PdfTextExtractor;
  now?: () => Date;
  workspaceRoot: string;
}>;

/* ---------- Checking a draft ---------- */

const DraftShapeSchema = z
  .object({
    elections: z.array(z.unknown()).max(50),
    manual: z.array(z.unknown()).max(50),
    targetElectionId: z.string().max(64),
  })
  .strict();

/** The outline of one election's manual values; its sources and entries are checked one by one. */
const ManualBlockShapeSchema = z
  .object({
    electionId: z.string().min(1).max(64),
    entries: z.array(z.unknown()).max(200),
    sources: z.array(z.unknown()).max(20),
  })
  .strict();

type ValidDraft = Readonly<{
  elections: readonly LocalElection[];
  manual: readonly ManualElectionDraft[];
  registry: ValidatedRegistry;
  target: RegisteredElection;
}>;

function pathText(prefix: string, path: readonly PropertyKey[]): string {
  return path.reduce<string>(
    (text, segment) => (typeof segment === "number" ? `${text}[${segment}]` : `${text}.${String(segment)}`),
    prefix,
  );
}

function registryMessage(issue: z.core.$ZodIssue): string {
  if (issue.code === "unrecognized_keys") {
    return "不要な項目があります";
  }
  const names = issue.path.filter((segment): segment is string => typeof segment === "string");
  const last = names.at(-1);
  const inCandidate = names.includes("candidates") && last !== "candidates";
  switch (last) {
    case "electionId":
      return "選挙IDは半角の英数字とハイフン（64文字以内）にしてください";
    case "name":
      return inCandidate ? "候補者の氏名を50文字以内で入力してください" : "選挙名を100文字以内で入力してください";
    case "electionDate":
      return "投票日を YYYY-MM-DD の実在する日付で入力してください";
    case "status":
      return "選挙の状態を選んでください";
    case "candidates":
      return "候補者を1〜20人登録してください";
    case "candidateId":
      return "候補者IDを64文字以内で入力してください";
    case "nameForms":
      return "氏名の表記を1つ以上（各50文字以内）入力してください";
    default:
      return "値が正しくありません";
  }
}

/** Puts a readable place (election, candidate, source or item) in front of each message. */
function locate(issue: AdminIssue, elections: readonly unknown[], manual: readonly unknown[]): AdminIssue {
  const read = (value: unknown, key: string): unknown =>
    typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  const label = (value: unknown): string => (typeof value === "string" && value.trim() !== "" ? value : "");
  const parts: string[] = [];

  const election = /^elections\[(\d+)\](?:\.candidates\[(\d+)\])?/u.exec(issue.path);
  if (election !== null) {
    const entry = elections[Number(election[1])];
    parts.push(`選挙「${label(read(entry, "name")) || label(read(entry, "electionId")) || "新しい選挙"}」`);
    if (election[2] !== undefined) {
      const candidates = read(entry, "candidates");
      const candidate = Array.isArray(candidates) ? (candidates as unknown[])[Number(election[2])] : undefined;
      parts.push(`候補者${Number(election[2]) + 1}${label(read(candidate, "name")) === "" ? "" : `（${label(read(candidate, "name"))}）`}`);
    }
  }
  const block = /^manual\[(\d+)\](?:\.(sources|entries)\[(\d+)\])?/u.exec(issue.path);
  if (block?.[2] !== undefined && block[3] !== undefined) {
    const list = read(manual[Number(block[1])], block[2]);
    const item = Array.isArray(list) ? (list as unknown[])[Number(block[3])] : undefined;
    if (block[2] === "sources") {
      parts.push(`出典${Number(block[3]) + 1}${label(read(item, "title")) === "" ? "" : `（${label(read(item, "title"))}）`}`);
    } else {
      const kind = label(read(item, "kind"));
      parts.push(FACT_LABELS[kind] ?? "入力値");
    }
  }
  return parts.length === 0 ? issue : { message: `${parts.join(" ")}: ${issue.message}`, path: issue.path };
}

function validateDraft(raw: unknown, context: Context): Result<ValidDraft, readonly AdminIssue[]> {
  const shape = DraftShapeSchema.safeParse(raw);
  if (!shape.success) {
    return { ok: false, error: [{ message: "送信した内容の形が正しくありません", path: "" }] };
  }
  const issues: AdminIssue[] = [];

  const local = LocalRegistryFileSchema.safeParse({ elections: shape.data.elections, schemaVersion: 1 });
  let registry: ValidatedRegistry | undefined;
  if (!local.success) {
    for (const issue of local.error.issues) {
      issues.push({ message: registryMessage(issue), path: pathText("", issue.path).replace(/^\./u, "") });
    }
  } else {
    local.data.elections.forEach((election, index) => {
      if (election.status === "CURRENT") {
        issues.push({
          message: "選挙の状態は「過去の選挙」か「予定の選挙」にしてください（「現在の選挙」はこの画面では登録できません）",
          path: `elections[${index}].status`,
        });
      }
    });
    const combined = loadRegistry({
      elections: [...context.trackedElections, ...local.data.elections],
      schemaVersion: 1,
    });
    if (combined.ok) {
      registry = combined.value;
    } else {
      if (combined.error.violations.includes("DUPLICATE_ELECTION_ID")) {
        issues.push({ message: "同じ選挙ID（選挙の識別番号）の選挙が、すでに登録されています", path: "elections" });
      }
      if (combined.error.violations.includes("DUPLICATE_CANDIDATE_ID")) {
        issues.push({ message: "同じ選挙の中に、候補者ID（候補者の識別番号）が同じ候補者がいます", path: "elections" });
      }
    }
  }

  const localIds = new Set(local.success ? local.data.elections.map((election) => String(election.electionId)) : []);
  const target = localIds.has(shape.data.targetElectionId)
    ? registry?.elections.find((election) => election.electionId === shape.data.targetElectionId)
    : undefined;
  if (local.success && !localIds.has(shape.data.targetElectionId)) {
    issues.push({ message: "更新する選挙を選んでください", path: "targetElectionId" });
  }

  const reserved = new Set((context.plan?.materials ?? []).map((material) => String(material.sourceId)));
  const manual: ManualElectionDraft[] = [];
  const sourceCounts = new Map<string, number>();
  shape.data.manual.forEach((rawBlock, index) => {
    const prefix = `manual[${index}]`;
    const block = ManualBlockShapeSchema.safeParse(rawBlock);
    if (!block.success) {
      issues.push({ message: "日程・投票情報・出典の形が正しくありません", path: prefix });
      return;
    }
    // Each source and entry is checked on its own, so one bad item does not hide the others.
    const parseItems = <T>(items: readonly unknown[], schema: z.ZodType<T>, name: string): (T | null)[] =>
      items.map((item, itemIndex) => {
        const parsed = schema.safeParse(item);
        if (!parsed.success) {
          for (const issue of parsed.error.issues) {
            issues.push({ message: issue.message, path: pathText(`${prefix}.${name}[${itemIndex}]`, issue.path) });
          }
        }
        return parsed.success ? parsed.data : null;
      });
    const sources = parseItems(block.data.sources, ManualSourceSchema, "sources");
    const entries = parseItems(block.data.entries, ManualEntrySchema, "entries");
    const { electionId } = block.data;

    if (sourceCounts.has(electionId)) {
      issues.push({ message: "同じ選挙の日程・投票情報・出典が、2つに分かれています", path: `${prefix}.electionId` });
    }
    sourceCounts.set(electionId, block.data.sources.length);
    const election = local.success ? local.data.elections.find((entry) => entry.electionId === electionId) : undefined;
    if (local.success && election === undefined) {
      issues.push({ message: "日程・投票情報・出典が、登録していない選挙に結びついています", path: `${prefix}.electionId` });
    } else if (election !== undefined) {
      const known = new Set(
        block.data.sources
          .map((item) => (typeof item === "object" && item !== null ? (item as { sourceId?: unknown }).sourceId : undefined))
          .filter((sourceId): sourceId is string => typeof sourceId === "string"),
      );
      issues.push(...checkManualElection({ entries, sources }, election, reserved, prefix, known));
    }
    const validSources = sources.filter((source): source is ManualSource => source !== null);
    const validEntries = entries.filter((entry): entry is ManualEntry => entry !== null);
    if (validSources.length === sources.length && validEntries.length === entries.length) {
      manual.push({ electionId, entries: validEntries, sources: validSources });
    }
  });

  if (target !== undefined) {
    const documents = context.plan?.electionId === target.electionId ? context.plan.materials.length : 0;
    if (documents + (sourceCounts.get(target.electionId) ?? 0) === 0) {
      issues.push({ message: "出典を1件以上登録してください（画面に出す情報には、出典が必要です）", path: "manual" });
    }
  }

  if (issues.length > 0 || !local.success || registry === undefined || target === undefined) {
    const located = issues.map((issue) => locate(issue, shape.data.elections, shape.data.manual));
    return { ok: false, error: located.length > 0 ? located : [{ message: "入力内容を確認してください", path: "" }] };
  }
  return { ok: true, value: { elections: local.data.elections, manual, registry, target } };
}

/* ---------- Writing ---------- */

function serializeLocalRegistry(elections: readonly LocalElection[]): Uint8Array {
  const body = {
    schemaVersion: 1,
    elections: elections.map((election) => ({
      electionId: election.electionId,
      name: election.name,
      electionDate: election.electionDate,
      status: election.status,
      candidates: election.candidates.map((candidate) => ({
        candidateId: candidate.candidateId,
        name: candidate.name,
        nameForms: [...candidate.nameForms],
      })),
    })),
  };
  return new TextEncoder().encode(`${JSON.stringify(body, null, 2)}\n`);
}

/** Keeps the time of an unchanged election's entries; empty elections are dropped. */
function nextManualFile(drafts: readonly ManualElectionDraft[], previous: ManualEntriesFile, now: Date): ManualEntriesFile {
  const contentOf = (block: Pick<ManualElectionDraft, "entries" | "sources">) =>
    JSON.stringify({ entries: block.entries, sources: block.sources });
  const elections = drafts
    .filter((block) => block.sources.length > 0 || block.entries.length > 0)
    .map((block) => {
      const before = previous.elections.find((entry) => entry.electionId === block.electionId);
      const enteredAt = before !== undefined && contentOf(before) === contentOf(block) ? before.enteredAt : now.toISOString();
      return { ...block, enteredAt };
    });
  return ManualEntriesFileSchema.parse({ elections, schemaVersion: 1 });
}

function changeOf(previous: Uint8Array | null, next: Uint8Array): "CREATED" | "UPDATED" | "UNCHANGED" {
  if (previous === null) {
    return "CREATED";
  }
  return sameBytes(previous, next) ? "UNCHANGED" : "UPDATED";
}

function historyStamp(now: Date): string {
  return now.toISOString().replace(/[-:.]/gu, "");
}

export function createElectionAdminService(deps: ElectionAdminDeps): ElectionAdminService {
  const { realDataRoot } = createStoragePathConfig(deps.workspaceRoot);
  const now = deps.now ?? (() => new Date());
  const pathOf = (relativePath: string) => join(realDataRoot, ...relativePath.split("/"));

  async function readOptional(relativePath: string): Promise<Uint8Array | null> {
    try {
      return new Uint8Array(await readFile(pathOf(relativePath)));
    } catch (error) {
      if (isMissing(error)) {
        return null;
      }
      throw error;
    }
  }

  async function readPlan(): Promise<Result<MaterialPlan | null, ElectionAdminError>> {
    let text: string;
    try {
      text = await readFile(resolve(deps.workspaceRoot, ...MATERIAL_PLAN_RELATIVE_PATH.split("/")), "utf8");
    } catch (error) {
      return isMissing(error) ? { ok: true, value: null } : adminError("PLAN_INVALID");
    }
    try {
      const parsed = MaterialPlanSchema.safeParse(JSON.parse(text.replace(/^\uFEFF/u, "")));
      return parsed.success ? { ok: true, value: parsed.data } : adminError("PLAN_INVALID");
    } catch {
      return adminError("PLAN_INVALID");
    }
  }

  async function loadContext(): Promise<Result<Context, ElectionAdminError>> {
    const tracked = await readRegistryFile({ workspaceRoot: deps.workspaceRoot });
    if (!tracked.ok) {
      return adminError("REGISTRY_INVALID");
    }
    const trackedElections = (
      JSON.parse(new TextDecoder().decode(serializeRegistry(tracked.value))) as { elections: readonly unknown[] }
    ).elections;

    let localBytes: Uint8Array | null;
    let localElections: readonly LocalElection[] = [];
    try {
      localBytes = await readOptional(LOCAL_ELECTIONS_RELATIVE_PATH);
      if (localBytes !== null) {
        const parsed = LocalRegistryFileSchema.safeParse(parseJson(localBytes));
        const combined = parsed.success
          ? loadRegistry({ elections: [...trackedElections, ...parsed.data.elections], schemaVersion: 1 })
          : undefined;
        if (!parsed.success || combined?.ok !== true) {
          return adminError("REGISTRY_INVALID");
        }
        localElections = parsed.data.elections;
      }
    } catch {
      return adminError("REGISTRY_INVALID");
    }

    const manual = await readManualEntries(realDataRoot);
    let manualBytes: Uint8Array | null;
    try {
      manualBytes = await readOptional(MANUAL_ENTRIES_RELATIVE_PATH);
    } catch {
      return adminError("MANUAL_ENTRIES_INVALID");
    }
    if (!manual.ok) {
      return adminError("MANUAL_ENTRIES_INVALID");
    }

    const plan = await readPlan();
    if (!plan.ok) {
      return plan;
    }

    // The current display data is only shown; a missing or broken file is rebuilt by the next save.
    let exportBytes: Uint8Array | null = null;
    let current: ElectionRealExport | null = null;
    let currentError: string | null = null;
    try {
      exportBytes = await readOptional(ELECTION_REAL_EXPORT_RELATIVE_PATH);
      if (exportBytes === null) {
        currentError = "表示用データ（data/real/election/export/election-real.json）はまだありません。";
      } else {
        const parsed = ElectionRealExportSchema.safeParse(parseJson(exportBytes));
        current = parsed.success ? parsed.data : null;
        currentError = parsed.success ? null : "表示用データの形が正しくありません。保存すると作り直します。";
      }
    } catch {
      exportBytes = null;
      currentError = "表示用データを読み込めません。保存すると作り直します。";
    }

    return {
      ok: true,
      value: {
        current,
        currentError,
        exportBytes,
        localBytes,
        localElections,
        manual: manual.value,
        manualBytes,
        plan: plan.value,
        trackedElections,
        trackedRegistry: tracked.value,
      },
    };
  }

  type Prepared = Readonly<{
    changes: AdminChanges;
    context: Context;
    data: ElectionRealExport;
    files: Readonly<{ export: Uint8Array; local: Uint8Array; manual: Uint8Array }>;
  }>;

  async function prepare(raw: unknown, at: Date): Promise<Result<Prepared, ElectionAdminError>> {
    const context = await loadContext();
    if (!context.ok) {
      return context;
    }
    const draft = validateDraft(raw, context.value);
    if (!draft.ok) {
      return adminError("DRAFT_INVALID", { issues: draft.error });
    }
    const manualFile = nextManualFile(draft.value.manual, context.value.manual, at);
    const composed = await composeElectionRealExport({
      electionId: draft.value.target.electionId,
      ...(deps.extractor === undefined ? {} : { extractor: deps.extractor }),
      manual: manualFile.elections.find((entry) => entry.electionId === draft.value.target.electionId),
      now: () => at,
      plan: context.value.plan,
      realDataRoot,
      registry: draft.value.registry,
    });
    if (!composed.ok) {
      return adminError("BUILD_FAILED", { detail: composed.error.code });
    }
    const files = {
      export: serializeElectionRealExport(composed.value),
      local: serializeLocalRegistry(draft.value.elections),
      manual: new TextEncoder().encode(`${JSON.stringify(manualFile, null, 2)}\n`),
    };
    return {
      ok: true,
      value: {
        changes: {
          exportElection: { from: context.value.current?.election.name ?? null, to: draft.value.target.name },
          localRegistry: changeOf(context.value.localBytes, files.local),
          manualEntries: changeOf(context.value.manualBytes, files.manual),
        },
        context: context.value,
        data: composed.value,
        files,
      },
    };
  }

  /** Writes the steps in order; on a failure, puts back the files already written. */
  async function writeAll(
    steps: readonly Readonly<{ bytes: Uint8Array; previous: Uint8Array | null; relativePath: string }>[],
  ): Promise<"WRITTEN" | "ROLLED_BACK" | "ROLLBACK_FAILED"> {
    const written: (typeof steps)[number][] = [];
    for (const step of steps) {
      if (sameBytes(step.previous, step.bytes)) {
        continue;
      }
      try {
        await atomicReplaceFile({ allowedRoot: realDataRoot, bytes: step.bytes, relativePath: step.relativePath });
        written.push(step);
      } catch {
        for (const done of written.reverse()) {
          try {
            if (done.previous === null) {
              await rm(pathOf(done.relativePath), { force: true });
            } else {
              await atomicReplaceFile({ allowedRoot: realDataRoot, bytes: done.previous, relativePath: done.relativePath });
            }
          } catch {
            return "ROLLBACK_FAILED";
          }
        }
        return "ROLLED_BACK";
      }
    }
    return "WRITTEN";
  }

  let queue: Promise<unknown> = Promise.resolve();
  function exclusive<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  }

  return {
    async state() {
      const context = await loadContext();
      if (!context.ok) {
        return context;
      }
      const { value } = context;
      return {
        ok: true,
        value: {
          current: value.current === null ? null : summarizeExport(value.current),
          currentError: value.currentError,
          localElections: value.localElections,
          manual: value.manual.elections,
          plan:
            value.plan === null
              ? null
              : { electionId: value.plan.electionId, sourceIds: value.plan.materials.map((material) => material.sourceId) },
          trackedElections: value.trackedRegistry.elections.map(({ electionId, name, status }) => ({
            electionId,
            name,
            status,
          })),
        },
      };
    },

    async preview(raw) {
      const prepared = await prepare(raw, now());
      if (!prepared.ok) {
        return prepared.error.code === "DRAFT_INVALID"
          ? { ok: true, value: { issues: prepared.error.issues ?? [], valid: false } }
          : prepared;
      }
      return {
        ok: true,
        value: { changes: prepared.value.changes, summary: summarizeExport(prepared.value.data), valid: true },
      };
    },

    save(raw) {
      return exclusive(async (): Promise<Result<AdminSaveOutcome, ElectionAdminError>> => {
        const at = now();
        const prepared = await prepare(raw, at);
        if (!prepared.ok) {
          return prepared;
        }
        const { context, files } = prepared.value;
        try {
          await mkdir(realDataRoot, { recursive: true });
        } catch {
          return adminError("SAVE_FAILED");
        }

        // Keep the current files before anything is replaced (the originals are never lost).
        const previous = [
          ["elections-local.json", context.localBytes],
          ["manual-entries.json", context.manualBytes],
          ["election-real.json", context.exportBytes],
        ] as const;
        const backup = previous.some(([, bytes]) => bytes !== null)
          ? `${ADMIN_HISTORY_RELATIVE_ROOT}/${historyStamp(at)}`
          : null;
        try {
          for (const [name, bytes] of previous) {
            if (backup !== null && bytes !== null) {
              await atomicReplaceFile({ allowedRoot: realDataRoot, bytes, relativePath: `${backup}/${name}` });
            }
          }
        } catch {
          return adminError("BACKUP_FAILED");
        }

        // The display data is written last, so the screens never see it before its sources.
        const result = await writeAll([
          { bytes: files.local, previous: context.localBytes, relativePath: LOCAL_ELECTIONS_RELATIVE_PATH },
          { bytes: files.manual, previous: context.manualBytes, relativePath: MANUAL_ENTRIES_RELATIVE_PATH },
          { bytes: files.export, previous: context.exportBytes, relativePath: ELECTION_REAL_EXPORT_RELATIVE_PATH },
        ]);
        if (result !== "WRITTEN") {
          return adminError(result === "ROLLED_BACK" ? "SAVE_FAILED" : "ROLLBACK_FAILED", {
            ...(backup === null ? {} : { detail: `data/real/${backup}` }),
          });
        }
        return {
          ok: true,
          value: {
            backup: backup === null ? null : `data/real/${backup}`,
            changes: prepared.value.changes,
            summary: summarizeExport(prepared.value.data),
          },
        };
      });
    },
  };
}
