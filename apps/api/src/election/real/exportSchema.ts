import {
  AdoptionDecisionSchema,
  ISODateSchema,
  ISOInstantSchema,
  LocatorSchema,
  NonEmptyStringSchema,
  RealAiDataKindSchema,
  RevisionSchema,
  Sha256Schema,
  SourceTypeSchema,
  UsageStatusSchema,
} from "@ehime-vote-navigator/contracts";
import { z } from "zod";

import { ELECTION_FACT_KINDS, FACT_SOURCE_ROLES } from "./facts.js";

/**
 * The local-only export of official election data that the local verification screens read.
 * It is written below `data/real` (Git ignored) and is never part of a public build.
 */

export const REVIEW_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;

export const ExportFactReviewSchema = z
  .object({
    /** Why an APPROVED entry in the approval file does not count. */
    blockedBy: z.enum(["USAGE_NOT_CONFIRMED", "NOT_ADOPTED"]).nullable(),
    reviewedAt: ISOInstantSchema.nullable(),
    reviewerId: NonEmptyStringSchema.nullable(),
    status: z.enum(REVIEW_STATUSES),
  })
  .strict();

/** A value a person entered on the local election admin screen (manualEntries.ts); it has no place in a document. */
export const ManualEntryLocatorSchema = z.object({ kind: z.literal("manual-entry") }).strict();

export const ExportFactSchema = z
  .object({
    candidateId: NonEmptyStringSchema.nullable(),
    checks: z.array(NonEmptyStringSchema).min(1),
    factId: NonEmptyStringSchema,
    kind: z.enum(ELECTION_FACT_KINDS),
    locator: z.union([LocatorSchema, ManualEntryLocatorSchema]),
    note: NonEmptyStringSchema.nullable(),
    quote: NonEmptyStringSchema,
    review: ExportFactReviewSchema,
    revision: RevisionSchema,
    sourceChecksum: Sha256Schema,
    sourceId: NonEmptyStringSchema,
    valueDate: ISODateSchema.nullable(),
    valueNumber: z.number().nullable(),
    valueText: NonEmptyStringSchema,
  })
  .strict();

/** MANUAL: a source entered on the local election admin screen; no document text was read. */
export const TEXT_LAYERS = ["TEXT", "HEADER_ONLY", "NONE", "HTML_TEXT", "MANUAL"] as const;

export const ExportMaterialSchema = z
  .object({
    adoptionDecision: AdoptionDecisionSchema,
    adoptionReason: NonEmptyStringSchema,
    issuer: NonEmptyStringSchema,
    officialUrl: z.string().url(),
    publishedAt: ISODateSchema,
    retrievedAt: ISODateSchema,
    revision: RevisionSchema,
    role: z.enum(FACT_SOURCE_ROLES),
    sha256: Sha256Schema,
    sourceId: NonEmptyStringSchema,
    sourceType: SourceTypeSchema,
    textLayer: z.enum(TEXT_LAYERS),
    title: NonEmptyStringSchema,
    usage: z
      .object({
        checkedAt: ISODateSchema,
        evidence: NonEmptyStringSchema,
        status: UsageStatusSchema,
      })
      .strict(),
  })
  .strict();

export const POLICY_NOT_READY_CODES = [
  "BULLETIN_NOT_REGISTERED",
  "BULLETIN_BODY_NOT_IN_TEXT_LAYER",
  "BULLETIN_USAGE_NOT_CONFIRMED",
  "POLICY_UNITS_NOT_BUILT",
] as const;

export const ExportPolicySchema = z
  .object({
    /** Policy text and comparison need documents that are readable, usage-confirmed and approved. */
    reasons: z
      .array(
        z
          .object({
            code: z.enum(POLICY_NOT_READY_CODES),
            message: NonEmptyStringSchema,
            sourceId: NonEmptyStringSchema.nullable(),
          })
          .strict(),
      )
      .min(1),
    status: z.literal("NOT_READY"),
  })
  .strict();

export const ExportFindingSchema = z
  .object({
    code: NonEmptyStringSchema,
    message: NonEmptyStringSchema,
    sourceId: NonEmptyStringSchema,
  })
  .strict();

export const ELECTION_REAL_EXPORT_RELATIVE_PATH = "election/export/election-real.json";
/** Path from the workspace root, as the data boundary expects it. */
export const ELECTION_REAL_EXPORT_STORAGE_PATH = `data/real/${ELECTION_REAL_EXPORT_RELATIVE_PATH}`;

export const ElectionRealExportSchema = z
  .object({
    candidates: z
      .array(
        z
          .object({
            candidateId: NonEmptyStringSchema,
            name: NonEmptyStringSchema,
            nameForms: z.array(NonEmptyStringSchema).min(1),
          })
          .strict(),
      )
      .min(1),
    counts: z
      .object({
        approvedFacts: z.number().int().nonnegative(),
        confirmedMaterials: z.number().int().nonnegative(),
        facts: z.number().int().nonnegative(),
        materials: z.number().int().nonnegative(),
        pendingFacts: z.number().int().nonnegative(),
      })
      .strict(),
    dataKind: RealAiDataKindSchema,
    election: z
      .object({
        electionDate: ISODateSchema,
        electionId: NonEmptyStringSchema,
        name: NonEmptyStringSchema,
        status: z.enum(["PAST", "CURRENT", "PLANNED"]),
      })
      .strict(),
    facts: z.array(ExportFactSchema),
    findings: z.array(ExportFindingSchema),
    generatedAt: ISOInstantSchema,
    kind: z.literal("ELECTION_REAL_LOCAL_EXPORT"),
    materials: z.array(ExportMaterialSchema).min(1),
    policy: ExportPolicySchema,
    /** This file is for the local verification environment only. */
    publication: z.literal("LOCAL_ONLY"),
    schemaVersion: z.literal(1),
  })
  .strict();

export type ExportFact = z.infer<typeof ExportFactSchema>;
export type ExportMaterial = z.infer<typeof ExportMaterialSchema>;
/** The unbranded shapes, for values that the export schema validates before they are written. */
export type ExportFactInput = z.input<typeof ExportFactSchema>;
export type ExportMaterialInput = z.input<typeof ExportMaterialSchema>;
export type ElectionRealExport = z.infer<typeof ElectionRealExportSchema>;
