import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { ISOInstantSchema, Sha256Schema } from "@ehime-vote-navigator/contracts";
import type { DatasetRecord, RealSource } from "@ehime-vote-navigator/contracts";
import { encodeCanonicalJson, sha256Hex } from "@ehime-vote-navigator/domain";
import { z } from "zod";

import { atomicWriteImmutableFile } from "../../store/atomicFiles.js";
import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";
import { fail, succeed } from "../draft/types.js";
import type { Outcome } from "../draft/types.js";
import { readDatasetRecords } from "./datasetLedger.js";
import { latestRevisionOf, readRealSources } from "./sourceRecords.js";
import { previewDatasetReview, previewSourceReview, recordDatasetReview, recordSourceReview } from "./sourceReview.js";
import type { DatasetReviewUpdate, SourceReviewUpdate } from "./sourceReview.js";
import { datasetRecordPath, isSafeRecordName, sourceRecordPath } from "./storeLayout.js";
import type { IntakeStore } from "./storeLayout.js";

/**
 * The registration of what a person decided about a data set (`real review ...`): the terms of use, the check for a note of its own,
 * the sending to an external AI and the adoption, with the person, the time and the reason. It writes with `recordSourceReview` and
 * `recordDatasetReview`, and adds three things around them:
 *
 *   - Input, check and registration are three steps. The person writes the decisions in a request file (input). `planReview` reads the
 *     records and shows what would be written, and the SHA-256 of that plan, and writes nothing (check). `registerReview` writes only the
 *     plan whose SHA-256 the person gives, after the person has said yes (registration; the questions are asked by the command).
 *   - Nothing is decided here. A decision that the request does not state is not changed. There is no default that says `CONFIRMED`,
 *     `ALLOWED` or `ADOPTED`, and every decision needs its reason.
 *   - The record of every source of the data set (its latest revision) and the ledger get the same decisions, or none of them does: a
 *     write that fails puts back what was written before it, and `reviewStatus` reports a data set whose records disagree.
 *
 * Each registration is kept as a file that is never written over (`data/real/review-log/regional-values/<datasetKey>/<id>.json`), with
 * the request, the person who registered it, the time, and the SHA-256 of each record before and after. It holds what the records do not
 * have a place for: who checked the terms of use, and the reason of a decision that the contract keeps no text for.
 */

const Text = z.string().min(1).max(2000).regex(/\S/u);
const PersonId = z.string().min(1).max(64).regex(/\S/u);

const DecisionsSchema = z
  .object({
    usage: z.object({ status: z.enum(["CONFIRMED", "UNKNOWN", "RESTRICTED"]), checkedTarget: Text, evidence: Text }).strict().optional(),
    datasetNote: z.object({ hasSpecificNote: z.boolean(), noteSummary: Text.optional(), basis: Text }).strict().optional(),
    transmission: z.object({ status: z.enum(["ALLOWED", "DENIED", "UNKNOWN"]), evidence: Text }).strict().optional(),
    adoption: z.object({ status: z.enum(["ADOPTED", "REJECTED", "CANDIDATE"]), reason: Text }).strict().optional(),
  })
  .strict();

/** The request that a person writes: one data set, its sources at their latest revision, one reviewer and one time, and the decisions. */
export const ReviewRequestSchema = z
  .object({
    schemaVersion: z.literal(1),
    datasetKey: z.string().min(1).max(64),
    sources: z.array(z.object({ sourceId: z.string().min(1).max(64), revision: z.string().min(1).max(16) }).strict()).min(1),
    reviewer: PersonId,
    reviewedAt: ISOInstantSchema,
    decisions: DecisionsSchema,
  })
  .strict();

export type ReviewRequest = z.infer<typeof ReviewRequestSchema>;
export type ReviewDecisions = ReviewRequest["decisions"];

export const REVIEW_ITEMS = ["usage", "datasetNote", "transmission", "adoption"] as const;
export type ReviewItem = (typeof REVIEW_ITEMS)[number];

export const REVIEW_PLAN_REFUSALS = [
  "REVIEW_EMPTY",
  "REVIEW_NO_CHANGE",
  "REVIEW_INVALID",
  "REVIEWED_AT_IN_FUTURE",
  "DATASET_NOT_FOUND",
  "SOURCES_MISMATCH",
  "SOURCE_NOT_FOUND",
  "SOURCE_NOT_LATEST",
  "STORE_READ_FAILED",
] as const;

export const REVIEW_REGISTER_REFUSALS = ["PLAN_CHANGED", "RECORD_CHANGED", "WRITE_FAILED", "WRITE_MISMATCH", "LOG_WRITE_FAILED", "ROLLBACK_FAILED"] as const;

export type ReviewRefusalCode = (typeof REVIEW_PLAN_REFUSALS)[number] | (typeof REVIEW_REGISTER_REFUSALS)[number];

/** Why nothing is registered: a code, the names of the items or the records concerned, never a value of a record. */
export type ReviewPlanRefusal = Readonly<{ code: ReviewRefusalCode; fields?: readonly string[]; targets?: readonly string[]; reason?: string }>;

export type ReviewTarget = Readonly<{
  kind: "SOURCE" | "DATASET";
  /** `<sourceId>/<revision>` or the data set key. */
  id: string;
  relativePath: string;
  beforeSha256: string;
  afterSha256: string;
  beforeBytes: Uint8Array;
  afterBytes: Uint8Array;
  changed: readonly ReviewItem[];
}>;

export type ReviewPlan = Readonly<{
  request: ReviewRequest;
  sourceUpdate: SourceReviewUpdate;
  datasetUpdate: DatasetReviewUpdate;
  targets: readonly ReviewTarget[];
  /** The decisions that make a data set usable, sendable or adopted, where the record does not say so yet. A person is asked about them by name. */
  permissive: readonly ReviewItem[];
  planSha256: string;
}>;

/** How far in the future a time of review may be (a clock that is a little ahead), before it is taken as a mistake. */
const FUTURE_TOLERANCE_MS = 5 * 60 * 1000;

/** Where the registrations are kept: next to the records, as the originals are (`data/real/review-log/regional-values`). */
export function reviewLogRoot(store: IntakeStore): string {
  return join(store.root.rootDir, "..", "review-log", "regional-values");
}

function updatesOf(request: ReviewRequest): Readonly<{ source: SourceReviewUpdate; dataset: DatasetReviewUpdate }> {
  const { reviewer, reviewedAt, decisions } = request;
  const source: Record<string, unknown> = {};
  if (decisions.usage !== undefined) {
    // The contract keeps the date of the check only, in the calendar of the time that the person wrote.
    source.usage = { status: decisions.usage.status, checkedAt: reviewedAt.slice(0, 10), checkedTarget: decisions.usage.checkedTarget, evidence: decisions.usage.evidence };
  }
  if (decisions.datasetNote !== undefined) {
    source.datasetNote = {
      hasSpecificNote: decisions.datasetNote.hasSpecificNote,
      ...(decisions.datasetNote.noteSummary === undefined ? {} : { noteSummary: decisions.datasetNote.noteSummary }),
      checkedBy: reviewer,
      checkedAt: reviewedAt,
    };
  }
  if (decisions.transmission !== undefined) {
    source.transmission =
      decisions.transmission.status === "UNKNOWN"
        ? { status: "UNKNOWN" }
        : { status: decisions.transmission.status, checkedBy: reviewer, checkedAt: reviewedAt, evidence: decisions.transmission.evidence };
  }
  const dataset: Record<string, unknown> = { ...source };
  if (decisions.adoption !== undefined) {
    dataset.adoption =
      decisions.adoption.status === "CANDIDATE" ? { status: "CANDIDATE" } : { status: decisions.adoption.status, decidedBy: reviewer, decidedAt: reviewedAt, reason: decisions.adoption.reason };
  }
  return { source: source as SourceReviewUpdate, dataset: dataset as DatasetReviewUpdate };
}

function changedItems(before: Readonly<Record<string, unknown>>, after: Readonly<Record<string, unknown>>, items: readonly ReviewItem[]): ReviewItem[] {
  return items.filter((item) => encodeCanonicalJsonText(before[item]) !== encodeCanonicalJsonText(after[item]));
}

function encodeCanonicalJsonText(value: unknown): string {
  return value === undefined ? "undefined" : new TextDecoder().decode(encodeCanonicalJson(value));
}

const PERMISSIVE: Readonly<Record<string, string>> = { usage: "CONFIRMED", transmission: "ALLOWED", adoption: "ADOPTED" };

function statusOf(value: unknown): string | null {
  return typeof value === "object" && value !== null && "status" in value ? String((value as { status: unknown }).status) : null;
}

async function readBytes(path: string): Promise<Uint8Array | null> {
  try {
    return new Uint8Array(await readFile(path));
  } catch {
    return null;
  }
}

function absolute(store: IntakeStore, relativePath: string): string {
  return join(store.root.rootDir, ...relativePath.split("/"));
}

/** What a registration of the request would write, read from the records as they are now, or why it would write nothing. Writes nothing. */
export async function planReview(store: IntakeStore, request: ReviewRequest, now: Date): Promise<Outcome<ReviewPlan, ReviewPlanRefusal>> {
  const given = REVIEW_ITEMS.filter((item) => request.decisions[item] !== undefined);
  if (given.length === 0) {
    return fail({ code: "REVIEW_EMPTY" });
  }
  if (Date.parse(request.reviewedAt) > now.getTime() + FUTURE_TOLERANCE_MS) {
    return fail({ code: "REVIEWED_AT_IN_FUTURE" });
  }
  if (!isSafeRecordName(request.datasetKey) || request.sources.some((source) => !isSafeRecordName(source.sourceId) || !isSafeRecordName(source.revision))) {
    return fail({ code: "REVIEW_INVALID", fields: ["datasetKey", "sources"] });
  }

  const datasets = await readDatasetRecords(store);
  if (!datasets.ok) {
    return fail({ code: "STORE_READ_FAILED", reason: datasets.error.cause });
  }
  const dataset = datasets.value.find((record) => record.datasetKey === request.datasetKey);
  if (dataset === undefined) {
    return fail({ code: "DATASET_NOT_FOUND" });
  }
  // Every source of the data set, each once: the ledger and its sources are kept the same.
  const requested = request.sources.map((source) => source.sourceId);
  const expected = [...dataset.sourceIds].sort();
  if (new Set(requested).size !== requested.length || JSON.stringify([...requested].sort()) !== JSON.stringify(expected)) {
    return fail({ code: "SOURCES_MISMATCH", targets: expected });
  }
  const sources = await readRealSources(store);
  if (!sources.ok) {
    return fail({ code: "STORE_READ_FAILED", reason: sources.error.cause });
  }

  const { source: sourceUpdate, dataset: datasetUpdate } = updatesOf(request);
  const targets: ReviewTarget[] = [];
  for (const wanted of request.sources) {
    const current = sources.value.find((source) => source.sourceId === wanted.sourceId && source.revision === wanted.revision);
    if (current === undefined) {
      return fail({ code: "SOURCE_NOT_FOUND", targets: [`${wanted.sourceId}/${wanted.revision}`] });
    }
    const latest = latestRevisionOf(sources.value, wanted.sourceId);
    if (!latest.ok) {
      return fail({ code: "STORE_READ_FAILED", reason: latest.error.cause });
    }
    if (latest.value?.revision !== wanted.revision) {
      return fail({ code: "SOURCE_NOT_LATEST", targets: [`${wanted.sourceId}/${wanted.revision}`] });
    }
    // A request that decides only the adoption leaves the record of a source as it is (a source has no adoption).
    let after: RealSource = current;
    if (Object.keys(sourceUpdate).length > 0) {
      const preview = previewSourceReview(current, sourceUpdate);
      if (!preview.ok) {
        return fail({ code: "REVIEW_INVALID", fields: preview.error.fields ?? [], targets: [`${wanted.sourceId}/${wanted.revision}`] });
      }
      after = preview.value;
    }
    targets.push(await targetOf(store, "SOURCE", `${current.sourceId}/${current.revision}`, sourceRecordPath(current.sourceId, current.revision), current, after, ["usage", "datasetNote", "transmission"]));
  }
  const datasetPreview = previewDatasetReview(dataset, datasetUpdate);
  if (!datasetPreview.ok) {
    return fail({ code: "REVIEW_INVALID", fields: datasetPreview.error.fields ?? [], targets: [dataset.datasetKey] });
  }
  targets.push(await targetOf(store, "DATASET", dataset.datasetKey, datasetRecordPath(dataset.datasetKey), dataset, datasetPreview.value, REVIEW_ITEMS));
  if (targets.some((target) => target.beforeBytes.byteLength === 0)) {
    return fail({ code: "STORE_READ_FAILED", reason: "READ_FAILED" });
  }
  if (targets.every((target) => target.changed.length === 0)) {
    return fail({ code: "REVIEW_NO_CHANGE" });
  }

  const permissive = REVIEW_ITEMS.filter((item) => {
    const wanted = PERMISSIVE[item];
    return wanted !== undefined && statusOf(request.decisions[item]) === wanted && targets.some((target) => target.changed.includes(item));
  });
  const planSha256 = sha256Hex(
    encodeCanonicalJson({
      schemaVersion: 1,
      request,
      targets: targets.map((target) => ({ kind: target.kind, relativePath: target.relativePath, beforeSha256: target.beforeSha256, afterSha256: target.afterSha256 })),
    }),
  );
  return succeed({ request, sourceUpdate, datasetUpdate, targets, permissive, planSha256 });
}

async function targetOf(
  store: IntakeStore,
  kind: "SOURCE" | "DATASET",
  id: string,
  relativePath: string,
  before: RealSource | DatasetRecord,
  after: RealSource | DatasetRecord,
  items: readonly ReviewItem[],
): Promise<ReviewTarget> {
  const beforeBytes = (await readBytes(absolute(store, relativePath))) ?? new Uint8Array(0);
  const afterBytes = encodeCanonicalJson(after);
  return {
    kind,
    id,
    relativePath,
    beforeSha256: sha256Hex(beforeBytes),
    afterSha256: sha256Hex(afterBytes),
    beforeBytes,
    afterBytes,
    changed: changedItems(before as unknown as Record<string, unknown>, after as unknown as Record<string, unknown>, items),
  };
}

const ReviewLogTargetSchema = z
  .object({ kind: z.enum(["SOURCE", "DATASET"]), id: z.string().min(1), relativePath: z.string().min(1), beforeSha256: Sha256Schema, afterSha256: Sha256Schema })
  .strict();

/** One registration, as it is kept. It is written once and never written over. */
export const ReviewLogEntrySchema = z
  .object({
    schemaVersion: z.literal(1),
    registrationId: z.string().min(1).max(64),
    registeredAt: ISOInstantSchema,
    registrar: PersonId,
    planSha256: Sha256Schema,
    request: ReviewRequestSchema,
    targets: z.array(ReviewLogTargetSchema).min(1),
    confirmations: z.array(z.string().min(1)).min(1),
  })
  .strict();

export type ReviewLogEntry = z.infer<typeof ReviewLogEntrySchema>;

export type RegisteredReview = Readonly<{ registrationId: string; logRelativePath: string; logSha256: string; targets: readonly ReviewTarget[] }>;

function compactInstant(date: Date): string {
  return date.toISOString().replace(/[-:]/gu, "").replace(/\.\d{3}Z$/u, "Z");
}

/** Puts back the records that were written, with the bytes that they had. The names of the records that could not be put back. */
async function putBack(store: IntakeStore, written: readonly ReviewTarget[]): Promise<readonly string[]> {
  const left: string[] = [];
  for (const target of [...written].reverse()) {
    const now = await readBytes(absolute(store, target.relativePath));
    if (now !== null && sha256Hex(now) === target.beforeSha256) {
      // A write that failed before it replaced the record: there is nothing to put back.
      continue;
    }
    try {
      await atomicReplaceFile({
        allowedRoot: store.root.rootDir,
        relativePath: target.relativePath,
        bytes: target.beforeBytes,
        ...(store.operations === undefined ? {} : { operations: store.operations }),
      });
    } catch {
      left.push(target.id);
    }
  }
  return left;
}

/**
 * Writes the plan: the records of the sources, then the ledger, then the registration. It is called only after the person said yes to
 * the plan whose SHA-256 is `plan.planSha256`. A record that is not the one that the plan was made from is not written over; a write that
 * fails, or that does not give the record that the plan shows, puts back every record written before it.
 */
export async function registerReview(
  store: IntakeStore,
  plan: ReviewPlan,
  context: Readonly<{ registrar: string; now: Date; confirmations: readonly string[] }>,
): Promise<Outcome<RegisteredReview, ReviewPlanRefusal>> {
  for (const target of plan.targets) {
    const current = await readBytes(absolute(store, target.relativePath));
    if (current === null || sha256Hex(current) !== target.beforeSha256) {
      return fail({ code: "RECORD_CHANGED", targets: [target.id] });
    }
  }

  const written: ReviewTarget[] = [];
  const failWith = async (code: ReviewRefusalCode, target: ReviewTarget): Promise<Outcome<never, ReviewPlanRefusal>> => {
    const left = await putBack(store, written);
    return left.length === 0 ? fail({ code, targets: [target.id] }) : fail({ code: "ROLLBACK_FAILED", targets: left, reason: code });
  };
  for (const target of plan.targets) {
    if (target.changed.length > 0) {
      const result =
        target.kind === "SOURCE"
          ? await recordSourceReview(store, { sourceId: target.id.split("/")[0] ?? "", revision: target.id.split("/")[1] ?? "" }, plan.sourceUpdate)
          : await recordDatasetReview(store, target.id, plan.datasetUpdate);
      // A write that failed may have left the new record or the old one: either way it is put back with the rest.
      written.push(target);
      if (!result.ok) {
        return failWith("WRITE_FAILED", target);
      }
      const now = await readBytes(absolute(store, target.relativePath));
      if (now === null || sha256Hex(now) !== target.afterSha256) {
        return failWith("WRITE_MISMATCH", target);
      }
    }
  }

  const registrationId = `${compactInstant(context.now)}-${plan.planSha256.slice(0, 12)}`;
  const entry: ReviewLogEntry = {
    schemaVersion: 1,
    registrationId,
    registeredAt: context.now.toISOString() as ReviewLogEntry["registeredAt"],
    registrar: context.registrar,
    planSha256: plan.planSha256 as ReviewLogEntry["planSha256"],
    request: plan.request,
    targets: plan.targets.map((target) => ({
      kind: target.kind,
      id: target.id,
      relativePath: target.relativePath,
      beforeSha256: target.beforeSha256 as ReviewLogEntry["planSha256"],
      afterSha256: target.afterSha256 as ReviewLogEntry["planSha256"],
    })),
    confirmations: [...context.confirmations],
  };
  const checked = ReviewLogEntrySchema.safeParse(entry);
  const logRelativePath = `${plan.request.datasetKey}/${registrationId}.json`;
  const logBytes = encodeCanonicalJson(entry);
  try {
    if (!checked.success) {
      throw new Error("invalid entry");
    }
    await mkdir(join(reviewLogRoot(store), plan.request.datasetKey), { recursive: true });
    await atomicWriteImmutableFile({
      allowedRoot: reviewLogRoot(store),
      relativePath: logRelativePath,
      bytes: logBytes,
      ...(store.operations === undefined ? {} : { operations: store.operations }),
    });
  } catch {
    const last = plan.targets[plan.targets.length - 1] ?? plan.targets[0];
    return last === undefined ? fail({ code: "LOG_WRITE_FAILED" }) : failWith("LOG_WRITE_FAILED", last);
  }
  return succeed({ registrationId, logRelativePath, logSha256: sha256Hex(logBytes), targets: plan.targets });
}

// ---------------------------------------------------------------------------
// The state of the reviews
// ---------------------------------------------------------------------------

export type ItemAgreement = "MATCH" | "MISMATCH";

export type SourceAgreement = Readonly<{
  sourceId: string;
  revision: string | null;
  /** For each review that a source and the ledger both keep: whether they are the same. `null` when the source has no record. */
  items: Readonly<Record<"usage" | "datasetNote" | "transmission", ItemAgreement>> | null;
}>;

export type DatasetReviewState = Readonly<{
  datasetKey: string;
  usage: string;
  datasetNote: "CHECKED" | "UNCHECKED";
  transmission: string;
  adoption: string;
  sources: readonly SourceAgreement[];
  consistent: boolean;
  registrations: number;
  lastRegistration: Readonly<{ registrationId: string; registeredAt: string; registrar: string }> | null;
  /** Files of the log of this data set that are not a valid registration. */
  invalidLogFiles: number;
}>;

async function logEntriesOf(store: IntakeStore, datasetKey: string): Promise<Readonly<{ entries: readonly ReviewLogEntry[]; invalid: number }>> {
  let names: string[];
  try {
    names = (await readdir(join(reviewLogRoot(store), datasetKey))).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return { entries: [], invalid: 0 };
  }
  const entries: ReviewLogEntry[] = [];
  let invalid = 0;
  for (const name of names) {
    try {
      const parsed = ReviewLogEntrySchema.safeParse(JSON.parse(await readFile(join(reviewLogRoot(store), datasetKey, name), "utf8")));
      if (parsed.success && `${parsed.data.registrationId}.json` === name && parsed.data.request.datasetKey === datasetKey) {
        entries.push(parsed.data);
      } else {
        invalid += 1;
      }
    } catch {
      invalid += 1;
    }
  }
  return { entries, invalid };
}

/** For each data set (or the one named): its decisions, whether its sources keep the same ones, and its registrations. Writes nothing. */
export async function reviewStatus(store: IntakeStore, only?: string): Promise<Outcome<readonly DatasetReviewState[], ReviewPlanRefusal>> {
  const datasets = await readDatasetRecords(store);
  if (!datasets.ok) {
    return fail({ code: "STORE_READ_FAILED", reason: datasets.error.cause });
  }
  const sources = await readRealSources(store);
  if (!sources.ok) {
    return fail({ code: "STORE_READ_FAILED", reason: sources.error.cause });
  }
  const chosen = only === undefined ? datasets.value : datasets.value.filter((dataset) => dataset.datasetKey === only);
  if (only !== undefined && chosen.length === 0) {
    return fail({ code: "DATASET_NOT_FOUND" });
  }
  const same = (first: unknown, second: unknown): ItemAgreement => (encodeCanonicalJsonText(first) === encodeCanonicalJsonText(second) ? "MATCH" : "MISMATCH");
  const states: DatasetReviewState[] = [];
  for (const dataset of [...chosen].sort((first, second) => (first.datasetKey < second.datasetKey ? -1 : 1))) {
    const agreements: SourceAgreement[] = [];
    for (const sourceId of [...dataset.sourceIds].sort()) {
      const latest = latestRevisionOf(sources.value, sourceId);
      const source = latest.ok ? latest.value : undefined;
      agreements.push(
        source === undefined
          ? { sourceId, revision: null, items: null }
          : {
              sourceId,
              revision: source.revision,
              items: { usage: same(source.usage, dataset.usage), datasetNote: same(source.datasetNote, dataset.datasetNote), transmission: same(source.transmission, dataset.transmission) },
            },
      );
    }
    const log = await logEntriesOf(store, dataset.datasetKey);
    const last = log.entries[log.entries.length - 1];
    states.push({
      datasetKey: dataset.datasetKey,
      usage: dataset.usage.status,
      datasetNote: dataset.datasetNote === null ? "UNCHECKED" : "CHECKED",
      transmission: dataset.transmission.status,
      adoption: dataset.adoption.status,
      sources: agreements,
      consistent: agreements.every((agreement) => agreement.items !== null && Object.values(agreement.items).every((item) => item === "MATCH")),
      registrations: log.entries.length,
      lastRegistration: last === undefined ? null : { registrationId: last.registrationId, registeredAt: last.registeredAt, registrar: last.registrar },
      invalidLogFiles: log.invalid,
    });
  }
  return succeed(states);
}

/** The request that a person starts from: the data set, its sources at their latest revision, and no decision. Nothing in it decides. */
export async function reviewTemplate(store: IntakeStore, datasetKey: string): Promise<Outcome<Readonly<Record<string, unknown>>, ReviewPlanRefusal>> {
  const datasets = await readDatasetRecords(store);
  if (!datasets.ok) {
    return fail({ code: "STORE_READ_FAILED", reason: datasets.error.cause });
  }
  const dataset = datasets.value.find((record) => record.datasetKey === datasetKey);
  if (dataset === undefined) {
    return fail({ code: "DATASET_NOT_FOUND" });
  }
  const sources = await readRealSources(store);
  if (!sources.ok) {
    return fail({ code: "STORE_READ_FAILED", reason: sources.error.cause });
  }
  const listed: { sourceId: string; revision: string }[] = [];
  for (const sourceId of [...dataset.sourceIds].sort()) {
    const latest = latestRevisionOf(sources.value, sourceId);
    if (!latest.ok || latest.value === undefined) {
      return fail({ code: "SOURCE_NOT_FOUND", targets: [sourceId] });
    }
    listed.push({ sourceId, revision: latest.value.revision });
  }
  return succeed({ schemaVersion: 1, datasetKey, sources: listed, reviewer: "", reviewedAt: "", decisions: {} });
}
