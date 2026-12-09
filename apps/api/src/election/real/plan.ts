import {
  AdoptionDecisionSchema,
  ISODateSchema,
  ISOInstantSchema,
  NonEmptyStringSchema,
  Sha256Schema,
  SourceTypeSchema,
  UsageReviewSchema,
  isValidIngestSourceId,
  isValidOfficialUrl,
} from "@ehime-vote-navigator/contracts";
import { z } from "zod";

import { FACT_SOURCE_ROLES } from "./facts.js";

/**
 * The tracked plan of which official documents belong to one election.
 * It holds provenance only (where each file came from, its SHA-256, the usage review
 * and the adoption decision), never the content of a document. The documents
 * themselves stay in `data/real/raw` (Git ignored).
 */

/** A plain file name below `data/real/raw`. */
const PlanFileNameSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/u, "Must be a plain file name")
  .refine((name) => !name.includes(".."), "Must not contain '..'");

export const MaterialPlanItemSchema = z
  .object({
    adoptionDecision: AdoptionDecisionSchema,
    adoptionReason: NonEmptyStringSchema,
    electionCorrespondenceEvidence: NonEmptyStringSchema,
    file: PlanFileNameSchema,
    format: z.enum(["pdf", "html"]),
    issuer: NonEmptyStringSchema,
    officialUrl: z.string().refine(isValidOfficialUrl, "Must be an https URL without credentials"),
    publishedAt: ISODateSchema,
    retrievedAt: ISOInstantSchema,
    role: z.enum(FACT_SOURCE_ROLES),
    sha256: Sha256Schema,
    sourceId: z.string().refine(isValidIngestSourceId, "Invalid source ID"),
    sourceType: SourceTypeSchema,
    title: NonEmptyStringSchema,
    usage: UsageReviewSchema,
  })
  .strict();

export const MaterialPlanSchema = z
  .object({
    adoptionRuleVersion: NonEmptyStringSchema,
    electionId: NonEmptyStringSchema,
    materials: z.array(MaterialPlanItemSchema).min(1),
    schemaVersion: z.literal(1),
  })
  .strict()
  .superRefine((plan, context) => {
    const seen = new Set<string>();
    plan.materials.forEach((material, index) => {
      if (seen.has(material.sourceId)) {
        context.addIssue({
          code: "custom",
          message: "sourceId must be unique in the plan",
          path: ["materials", index, "sourceId"],
        });
      }
      seen.add(material.sourceId);
    });
  });

export type MaterialPlanItem = z.infer<typeof MaterialPlanItemSchema>;
export type MaterialPlan = z.infer<typeof MaterialPlanSchema>;

/** Tracked, relative to the workspace root. */
export const MATERIAL_PLAN_RELATIVE_PATH = "config/election/real-materials.json";
