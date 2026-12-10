import { readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  ISODateSchema,
  ISOInstantSchema,
  isValidIngestSourceId,
  isValidOfficialUrl,
  type SourceTypeSchema,
} from "@ehime-vote-navigator/contracts";
import { encodeCanonicalJson, sha256Hex, type Result } from "@ehime-vote-navigator/domain";
import { z } from "zod";

import { resolveReview, type ApprovalFile } from "./approvals.js";
import type { ExportFactInput, ExportMaterialInput } from "./exportSchema.js";
import { ELECTION_FACT_KINDS, type ElectionFactKind } from "./facts.js";

/*
 * Election information entered by a person on the local election admin screen
 * (`data/real/election/manual-entries.json`, Git ignored): schedule dates and voting
 * figures, each with the official URL and the type of the document it was read from.
 *
 * A manual entry is never approved by this code: its source has no confirmed usage
 * review and is not adopted, so it stays PENDING in the export, as the approval rules
 * of `approvals.ts` require. The official documents themselves are never written here.
 */

/** Below `data/real`, with `/` as the separator. */
export const MANUAL_ENTRIES_RELATIVE_PATH = "election/manual-entries.json";

/** Every fact kind except the bulletin notice, which only a document can carry. */
export const MANUAL_FACT_KINDS = ELECTION_FACT_KINDS.filter(
  (kind): kind is Exclude<ElectionFactKind, "bulletin-notice"> => kind !== "bulletin-notice",
);
export type ManualFactKind = (typeof MANUAL_FACT_KINDS)[number];

export const MANUAL_DATE_KINDS: readonly ManualFactKind[] = ["announcement-date", "election-date", "term-end-date"];
export const MANUAL_PERCENT_KINDS: readonly ManualFactKind[] = [
  "turnout-percent",
  "previous-turnout-percent",
  "early-voters-percent",
];
/** Votes may carry fractions (apportioned votes); the other counts are whole persons. */
export const MANUAL_VOTE_KINDS: readonly ManualFactKind[] = [
  "candidate-votes",
  "valid-votes",
  "invalid-votes",
  "total-ballots",
];

/** The bulletin is not a role a manual source can take: its body needs the original and OCR review. */
export const MANUAL_SOURCE_ROLES = ["SCHEDULE", "COUNT", "TURNOUT", "EARLY_VOTING"] as const;
/** The source types of the Source Manifest, except OCR derivatives (they need the OCR human review). */
export const MANUAL_SOURCE_TYPES = [
  "official-result",
  "official-order",
  "election-bulletin",
  "candidate-policy",
  "party-policy",
] as const satisfies readonly z.infer<typeof SourceTypeSchema>[];

export const MANUAL_ADOPTION_REASON =
  "管理画面から手入力した出典です。人が原本と利用条件を確認するまで、正式には採用しません。";
export const MANUAL_USAGE_EVIDENCE =
  "管理画面から手入力した出典で、利用条件はまだ確認していません。人による確認が必要です。";
export const MANUAL_CHECK = "管理画面の入力検査（形式と値の範囲）。原本との照合は未実施";

function codePoints(value: string): number {
  return Array.from(value).length;
}

function text(max: number, label: string) {
  return z
    .string()
    .refine((value) => value.trim() !== "", `${label}を入力してください`)
    .refine((value) => codePoints(value) <= max, `${label}は${max}文字以内にしてください`);
}

const DateTextSchema = z
  .string()
  .refine((value) => ISODateSchema.safeParse(value).success, "日付は 2027-04-25 のように、実在する年-月-日で入力してください");

export const ManualSourceSchema = z
  .object({
    issuer: text(100, "発行元"),
    officialUrl: z
      .string()
      .refine(isValidOfficialUrl, "出典URLは https:// で始まるURLにしてください（空白や認証情報は含めません）"),
    publishedAt: DateTextSchema,
    role: z.enum(MANUAL_SOURCE_ROLES, { message: "資料の内容を選んでください" }),
    sourceId: z
      .string()
      .refine(
        (value) => value.startsWith("manual-") && isValidIngestSourceId(value),
        "出典の識別番号が正しくありません（出典を追加し直してください）",
      ),
    sourceType: z.enum(MANUAL_SOURCE_TYPES, { message: "資料種別を選んでください" }),
    title: text(100, "資料名"),
  })
  .strict();

export const ManualEntrySchema = z
  .object({
    candidateId: z.string().min(1, "候補者IDを入力してください").nullable(),
    kind: z.enum(MANUAL_FACT_KINDS as [ManualFactKind, ...ManualFactKind[]], { message: "項目が正しくありません" }),
    note: text(200, "備考").nullable(),
    sourceId: z.string().min(1, "出典を選んでください"),
    valueDate: DateTextSchema.nullable(),
    valueNumber: z.number({ message: "数値が正しくありません" }).nullable(),
  })
  .strict();

/** What the admin screen sends for one election: no timestamps, those are set when it is saved. */
export const ManualElectionDraftSchema = z
  .object({
    electionId: z.string().min(1),
    entries: z.array(ManualEntrySchema).max(200),
    sources: z.array(ManualSourceSchema).max(20),
  })
  .strict();

export const ManualElectionSchema = ManualElectionDraftSchema.extend({ enteredAt: ISOInstantSchema }).strict();

export const ManualEntriesFileSchema = z
  .object({
    elections: z.array(ManualElectionSchema),
    schemaVersion: z.literal(1),
  })
  .strict();

export type ManualSource = z.infer<typeof ManualSourceSchema>;
export type ManualEntry = z.infer<typeof ManualEntrySchema>;
export type ManualElectionDraft = z.infer<typeof ManualElectionDraftSchema>;
export type ManualElection = z.infer<typeof ManualElectionSchema>;
export type ManualEntriesFile = z.infer<typeof ManualEntriesFileSchema>;

export const EMPTY_MANUAL_ENTRIES: ManualEntriesFile = Object.freeze({ elections: [], schemaVersion: 1 });

export type ManualIssue = Readonly<{ message: string; path: string }>;

/**
 * Reads the manual entries. A missing file means no entries; a file that cannot be read,
 * parsed or validated is an error and is never skipped (fail closed).
 */
export async function readManualEntries(
  realDataRoot: string,
): Promise<Result<ManualEntriesFile, Readonly<{ code: "MANUAL_ENTRIES_INVALID" }>>> {
  let textValue: string;
  try {
    textValue = await readFile(join(realDataRoot, ...MANUAL_ENTRIES_RELATIVE_PATH.split("/")), "utf8");
  } catch (error) {
    const missing =
      typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
    return missing ? { ok: true, value: EMPTY_MANUAL_ENTRIES } : { ok: false, error: { code: "MANUAL_ENTRIES_INVALID" } };
  }
  try {
    const parsed = ManualEntriesFileSchema.safeParse(JSON.parse(textValue.replace(/^\uFEFF/u, "")));
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, error: { code: "MANUAL_ENTRIES_INVALID" } };
  } catch {
    return { ok: false, error: { code: "MANUAL_ENTRIES_INVALID" } };
  }
}

function decimals(value: number): number {
  const [, fraction = ""] = String(value).split(".");
  return fraction.length;
}

/**
 * Checks one election's entries against the election: every source is unique and not one
 * of the registered documents, every entry points at a source, candidate votes point at a
 * candidate of the election, one value per item, and each value has the shape of its item.
 */
export function checkManualElection(
  draft: Readonly<{
    /** null: an item that did not pass its own schema (already reported); it keeps its index. */
    entries: readonly (ManualEntry | null)[];
    sources: readonly (ManualSource | null)[];
  }>,
  election: Readonly<{ candidates: readonly Readonly<{ candidateId: string }>[]; electionDate: string }>,
  reservedSourceIds: ReadonlySet<string>,
  pathPrefix: string,
  /** Source IDs of every source, including ones that failed their schema, so entries are not blamed for them. */
  knownSourceIds: ReadonlySet<string> = new Set(),
): readonly ManualIssue[] {
  const issues: ManualIssue[] = [];
  const add = (path: string, message: string) => issues.push({ message, path: `${pathPrefix}.${path}` });

  const sourceIds = new Set<string>(knownSourceIds);
  const seenSources = new Set<string>();
  draft.sources.forEach((source, index) => {
    if (source === null) {
      return;
    }
    if (seenSources.has(source.sourceId)) {
      add(`sources[${index}].sourceId`, "同じ出典IDが2つあります");
    }
    if (reservedSourceIds.has(source.sourceId)) {
      add(`sources[${index}].sourceId`, "登録済みの公式資料と同じ出典IDは使えません");
    }
    seenSources.add(source.sourceId);
    sourceIds.add(source.sourceId);
  });

  const candidateIds = new Set(election.candidates.map((candidate) => String(candidate.candidateId)));
  const keys = new Set<string>();
  draft.entries.forEach((entry, index) => {
    if (entry === null) {
      return;
    }
    const at = `entries[${index}]`;
    if (!sourceIds.has(entry.sourceId)) {
      add(`${at}.sourceId`, "出典の一覧にない出典が選ばれています。出典を選び直してください");
    }
    if (entry.kind === "candidate-votes") {
      if (entry.candidateId === null || !candidateIds.has(entry.candidateId)) {
        add(`${at}.candidateId`, "得票数は、この選挙の候補者に結びつけてください");
      }
    } else if (entry.candidateId !== null) {
      add(`${at}.candidateId`, "候補者に結びつけられるのは得票数だけです");
    }
    const key = `${entry.kind}:${entry.candidateId ?? ""}`;
    if (keys.has(key)) {
      add(at, "同じ項目の値が2つあります");
    }
    keys.add(key);

    if (MANUAL_DATE_KINDS.includes(entry.kind)) {
      if (entry.valueDate === null || entry.valueNumber !== null) {
        add(`${at}.valueDate`, "日付を入力してください");
      } else if (entry.kind === "election-date" && entry.valueDate !== election.electionDate) {
        add(`${at}.valueDate`, "投票日の値は、選挙の投票日と同じにしてください");
      }
      return;
    }
    if (entry.valueNumber === null || entry.valueDate !== null) {
      add(`${at}.valueNumber`, "数値を入力してください");
      return;
    }
    const value = entry.valueNumber;
    if (MANUAL_PERCENT_KINDS.includes(entry.kind)) {
      if (value < 0 || value > 100 || decimals(value) > 2) {
        add(`${at}.valueNumber`, "割合は0〜100の数値（小数第2位まで）にしてください");
      }
    } else if (MANUAL_VOTE_KINDS.includes(entry.kind)) {
      if (value < 0 || decimals(value) > 3) {
        add(`${at}.valueNumber`, "票数は0以上の数値（小数第3位まで）にしてください");
      }
    } else if (value < 0 || !Number.isInteger(value)) {
      add(`${at}.valueNumber`, "人数は0以上の整数にしてください");
    }
  });
  return issues;
}

const JST_OFFSET_MILLISECONDS = 9 * 60 * 60 * 1000;

function japanDate(instant: string): string {
  return new Date(Date.parse(instant) + JST_OFFSET_MILLISECONDS).toISOString().slice(0, 10);
}

/** The text shown on the screens, in the notation of the official sheets (separators and %). */
export function manualValueText(entry: Pick<ManualEntry, "kind" | "valueDate" | "valueNumber">): string {
  if (entry.valueDate !== null) {
    return entry.valueDate;
  }
  const value = entry.valueNumber ?? 0;
  if (MANUAL_PERCENT_KINDS.includes(entry.kind)) {
    return `${value.toFixed(2)}%`;
  }
  return value.toLocaleString("en-US", { maximumFractionDigits: 3 });
}

/** The export materials and facts of one election's manual entries. Nothing here approves a fact. */
export function manualExportParts(
  manual: ManualElection,
  approvals: ApprovalFile,
): Readonly<{ facts: readonly ExportFactInput[]; materials: readonly ExportMaterialInput[] }> {
  const checkedAt = japanDate(manual.enteredAt);
  const checksums = new Map(
    manual.sources.map((source) => [source.sourceId, sha256Hex(encodeCanonicalJson(source))] as const),
  );
  const materials = manual.sources.map(
    (source): ExportMaterialInput => ({
      adoptionDecision: "EXCLUDED",
      adoptionReason: MANUAL_ADOPTION_REASON,
      issuer: source.issuer,
      officialUrl: source.officialUrl,
      publishedAt: source.publishedAt,
      retrievedAt: checkedAt,
      revision: "r1",
      role: source.role,
      sha256: checksums.get(source.sourceId) ?? "",
      sourceId: source.sourceId,
      sourceType: source.sourceType,
      textLayer: "MANUAL",
      title: source.title,
      usage: { checkedAt, evidence: MANUAL_USAGE_EVIDENCE, status: "UNKNOWN" },
    }),
  );
  const unconfirmed = { adoptionDecision: "EXCLUDED", usage: { status: "UNKNOWN" } } as const;
  const facts = manual.entries.map((entry): ExportFactInput => {
    const factId = `${entry.sourceId}.${entry.kind}${entry.candidateId === null ? "" : `.${entry.candidateId}`}`;
    const valueText = manualValueText(entry);
    return {
      candidateId: entry.candidateId,
      checks: [MANUAL_CHECK],
      factId,
      kind: entry.kind,
      locator: { kind: "manual-entry" },
      note: entry.note,
      quote: valueText,
      review: resolveReview({ factId }, unconfirmed, approvals),
      revision: "r1",
      sourceChecksum: checksums.get(entry.sourceId) ?? "",
      sourceId: entry.sourceId,
      valueDate: entry.valueDate,
      valueNumber: entry.valueNumber,
      valueText,
    };
  });
  return { facts, materials };
}
