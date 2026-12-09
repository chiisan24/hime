import { ISOInstantSchema, NonEmptyStringSchema, type SourceManifestRecord } from "@ehime-vote-navigator/contracts";
import { z } from "zod";

import type { ExtractedFact } from "./facts.js";
import type { ExportFact } from "./exportSchema.js";

/**
 * Human decisions on extracted facts. The file is written by a person (or by a command a
 * person runs); this code never approves anything by itself.
 * A decision counts only while the source's usage review is CONFIRMED and the source
 * is ADOPTED. Without a decision a fact stays PENDING.
 */

export const ApprovalEntrySchema = z
  .object({
    factId: NonEmptyStringSchema,
    reviewedAt: ISOInstantSchema,
    reviewerId: NonEmptyStringSchema,
    status: z.enum(["APPROVED", "REJECTED"]),
  })
  .strict();

export const ApprovalFileSchema = z
  .object({
    approvals: z.array(ApprovalEntrySchema),
    schemaVersion: z.literal(1),
  })
  .strict()
  .superRefine((file, context) => {
    const seen = new Set<string>();
    file.approvals.forEach((entry, index) => {
      if (seen.has(entry.factId)) {
        context.addIssue({
          code: "custom",
          message: "A fact may have only one decision",
          path: ["approvals", index, "factId"],
        });
      }
      seen.add(entry.factId);
    });
  });

export type ApprovalEntry = z.infer<typeof ApprovalEntrySchema>;
export type ApprovalFile = z.infer<typeof ApprovalFileSchema>;

export const EMPTY_APPROVALS: ApprovalFile = Object.freeze({ approvals: [], schemaVersion: 1 });

/** Relative to `data/real`. */
export const APPROVAL_FILE_RELATIVE_PATH = "election/approvals.json";

export function resolveReview(
  fact: Pick<ExtractedFact, "factId">,
  material: Readonly<{
    adoptionDecision: SourceManifestRecord["adoptionDecision"];
    usage: Pick<SourceManifestRecord["usage"], "status">;
  }>,
  approvals: ApprovalFile,
): ExportFact["review"] {
  const entry = approvals.approvals.find((candidate) => candidate.factId === fact.factId);
  if (entry === undefined) {
    return { blockedBy: null, reviewedAt: null, reviewerId: null, status: "PENDING" };
  }
  if (entry.status === "REJECTED") {
    return {
      blockedBy: null,
      reviewedAt: entry.reviewedAt,
      reviewerId: entry.reviewerId,
      status: "REJECTED",
    };
  }
  if (material.usage.status !== "CONFIRMED") {
    return { blockedBy: "USAGE_NOT_CONFIRMED", reviewedAt: null, reviewerId: null, status: "PENDING" };
  }
  if (material.adoptionDecision !== "ADOPTED") {
    return { blockedBy: "NOT_ADOPTED", reviewedAt: null, reviewerId: null, status: "PENDING" };
  }
  return {
    blockedBy: null,
    reviewedAt: entry.reviewedAt,
    reviewerId: entry.reviewerId,
    status: "APPROVED",
  };
}
