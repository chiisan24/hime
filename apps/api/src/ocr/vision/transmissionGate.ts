import {
  ISOInstantSchema,
  NonEmptyStringSchema,
  RevisionSchema,
  Sha256Schema,
  SourceIdSchema,
  type SourceManifestRecord,
} from "@ehime-vote-navigator/contracts";
import type { Result } from "@ehime-vote-navigator/domain";
import { z } from "zod";

/**
 * The gate before an image of a real document is sent to an external AI service (Amazon Bedrock).
 * It opens only when two things that a person decided are on record:
 *
 *  1. The Source Manifest records that the terms of use of the document were checked and allow the use
 *     (`usage.status` is `CONFIRMED`), and the record is of the very file that is about to be sent
 *     (its checksum is the SHA-256 of the bytes).
 *  2. The person who may decide it wrote an approval for exactly this document (source, revision and
 *     SHA-256) and exactly this model, in `data/real/ocr-vision/transmission-approvals.json`.
 *
 * Nothing in this code writes an approval. The file is made by a person, and a change of the document
 * (another checksum) or of the model needs a new approval. Images drawn by this repository (the
 * synthetic samples) are not documents and do not pass through this gate; they are sent only after
 * the plan is approved (see `plan.ts`).
 */

export const TRANSMISSION_APPROVAL_RELATIVE_PATH = "ocr-vision/transmission-approvals.json";

export const TransmissionApprovalSchema = z
  .object({
    approvedAt: ISOInstantSchema,
    approvedBy: NonEmptyStringSchema,
    /** Why it is allowed: where the terms of use and the policy on external AI were checked. */
    basis: NonEmptyStringSchema,
    modelIds: z.array(NonEmptyStringSchema).min(1),
    revision: RevisionSchema,
    sha256: Sha256Schema,
    sourceId: SourceIdSchema,
  })
  .strict();

export const TransmissionApprovalFileSchema = z
  .object({
    approvals: z.array(TransmissionApprovalSchema),
    schemaVersion: z.literal(1),
  })
  .strict();

export type TransmissionApproval = z.infer<typeof TransmissionApprovalSchema>;
export type TransmissionApprovalFile = z.infer<typeof TransmissionApprovalFileSchema>;

export const NO_APPROVALS: TransmissionApprovalFile = Object.freeze({ approvals: [], schemaVersion: 1 });

export const GATE_REFUSALS = [
  "APPROVAL_MISSING",
  "CHECKSUM_MISMATCH",
  "MANIFEST_NOT_FOUND",
  "MODEL_NOT_APPROVED",
  "USAGE_NOT_CONFIRMED",
] as const;
export type GateRefusal = (typeof GATE_REFUSALS)[number];

/** Proof that the gate was open for one document and one model. Only `evaluateTransmissionGate` makes one. */
export type OpenTransmissionGate = Readonly<{
  approvedBy: string;
  kind: "TRANSMISSION_GATE_OPEN";
  modelId: string;
  revision: string;
  sha256: string;
  sourceId: string;
}>;

export function evaluateTransmissionGate(
  input: Readonly<{
    approvals: TransmissionApprovalFile;
    /** The SHA-256 of the bytes that are about to be sent. */
    contentSha256: string;
    /** The Source Manifest record of the document, or `undefined` when there is none. */
    manifest: SourceManifestRecord | undefined;
    modelId: string;
  }>,
): Result<OpenTransmissionGate, readonly GateRefusal[]> {
  const { approvals, contentSha256, manifest, modelId } = input;
  if (manifest === undefined) {
    return { ok: false, error: ["MANIFEST_NOT_FOUND"] };
  }

  const refusals: GateRefusal[] = [];
  if (manifest.usage.status !== "CONFIRMED") {
    refusals.push("USAGE_NOT_CONFIRMED");
  }
  if (manifest.sourceChecksum !== contentSha256) {
    refusals.push("CHECKSUM_MISMATCH");
  }

  const forDocument = approvals.approvals.filter(
    (entry) =>
      entry.sourceId === manifest.sourceId && entry.revision === manifest.revision && entry.sha256 === contentSha256,
  );
  if (forDocument.length === 0) {
    refusals.push("APPROVAL_MISSING");
  }
  const approval = forDocument.find((entry) => entry.modelIds.includes(modelId));
  if (forDocument.length > 0 && approval === undefined) {
    refusals.push("MODEL_NOT_APPROVED");
  }

  if (refusals.length > 0 || approval === undefined) {
    return { ok: false, error: refusals };
  }
  return {
    ok: true,
    value: Object.freeze({
      approvedBy: approval.approvedBy,
      kind: "TRANSMISSION_GATE_OPEN" as const,
      modelId,
      revision: manifest.revision,
      sha256: contentSha256,
      sourceId: manifest.sourceId,
    }),
  };
}
