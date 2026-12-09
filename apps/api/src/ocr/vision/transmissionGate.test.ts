import { describe, expect, it } from "vitest";

import { manifestRecord } from "../../../../../tests/harness/ocr-vision/manifest.js";
import {
  NO_APPROVALS,
  TransmissionApprovalFileSchema,
  evaluateTransmissionGate,
  type TransmissionApprovalFile,
} from "./transmissionGate.js";

const HAIKU = "jp.anthropic.claude-haiku-5-5";
const OPUS = "jp.anthropic.claude-opus-5-5";
const SHA = "a".repeat(64);
const OTHER_SHA = "b".repeat(64);

/** The file as a person would write it, before it is read (the fields are plain text and numbers). */
function rawApprovals(overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    approvals: [
      {
        approvedAt: "2099-04-13T01:00:00.000Z",
        approvedBy: "reviewer-1",
        basis: "利用条件のページと、外部AIへの送信の方針を確認した。",
        modelIds: [HAIKU],
        revision: "r1",
        sha256: SHA,
        sourceId: "test-source",
        ...overrides,
      },
    ],
    schemaVersion: 1,
  };
}

/** The file as the code reads it: checked, with the branded types. */
function approvals(overrides: Readonly<Record<string, unknown>> = {}): TransmissionApprovalFile {
  return TransmissionApprovalFileSchema.parse(rawApprovals(overrides));
}

const CONFIRMED = manifestRecord({ sha256: SHA, usage: "CONFIRMED" });

describe("the transmission gate", () => {
  it("opens only for a confirmed document, its exact bytes, a written approval and an approved model", () => {
    const gate = evaluateTransmissionGate({ approvals: approvals(), contentSha256: SHA, manifest: CONFIRMED, modelId: HAIKU });

    expect(gate).toEqual({
      ok: true,
      value: { approvedBy: "reviewer-1", kind: "TRANSMISSION_GATE_OPEN", modelId: HAIKU, revision: "r1", sha256: SHA, sourceId: "test-source" },
    });
  });

  it("is closed when the document is not in the Source Manifest", () => {
    expect(evaluateTransmissionGate({ approvals: approvals(), contentSha256: SHA, manifest: undefined, modelId: HAIKU })).toEqual({
      error: ["MANIFEST_NOT_FOUND"],
      ok: false,
    });
  });

  it.each(["UNKNOWN", "RESTRICTED"] as const)("is closed while the terms of use are %s, even with a written approval", (usage) => {
    const gate = evaluateTransmissionGate({
      approvals: approvals(),
      contentSha256: SHA,
      manifest: manifestRecord({ sha256: SHA, usage }),
      modelId: HAIKU,
    });

    expect(gate).toEqual({ error: ["USAGE_NOT_CONFIRMED"], ok: false });
  });

  it("is closed without a written approval, even when the terms of use are confirmed", () => {
    expect(evaluateTransmissionGate({ approvals: NO_APPROVALS, contentSha256: SHA, manifest: CONFIRMED, modelId: HAIKU })).toEqual({
      error: ["APPROVAL_MISSING"],
      ok: false,
    });
  });

  it("is closed for a model that the approval does not name", () => {
    expect(evaluateTransmissionGate({ approvals: approvals(), contentSha256: SHA, manifest: CONFIRMED, modelId: OPUS })).toEqual({
      error: ["MODEL_NOT_APPROVED"],
      ok: false,
    });
  });

  it("is closed when the bytes are not the ones of the record (the file changed)", () => {
    const gate = evaluateTransmissionGate({ approvals: approvals(), contentSha256: OTHER_SHA, manifest: CONFIRMED, modelId: HAIKU });

    // The approval is for another checksum, and the record is for another file: both are named.
    expect(gate).toEqual({ error: ["CHECKSUM_MISMATCH", "APPROVAL_MISSING"], ok: false });
  });

  it("is closed for an approval of another revision or another source", () => {
    expect(evaluateTransmissionGate({ approvals: approvals({ revision: "r2" }), contentSha256: SHA, manifest: CONFIRMED, modelId: HAIKU }).ok).toBe(false);
    expect(
      evaluateTransmissionGate({ approvals: approvals({ sourceId: "other-source" }), contentSha256: SHA, manifest: CONFIRMED, modelId: HAIKU }).ok,
    ).toBe(false);
  });

  it("names every reason when several apply", () => {
    const gate = evaluateTransmissionGate({
      approvals: NO_APPROVALS,
      contentSha256: OTHER_SHA,
      manifest: manifestRecord({ sha256: SHA, usage: "UNKNOWN" }),
      modelId: HAIKU,
    });

    expect(gate).toEqual({ error: ["USAGE_NOT_CONFIRMED", "CHECKSUM_MISMATCH", "APPROVAL_MISSING"], ok: false });
  });
});

describe("the approval file", () => {
  it("is read strictly: a missing field, an extra field or a model list that is empty is refused", () => {
    const good = rawApprovals();
    expect(TransmissionApprovalFileSchema.safeParse(good).success).toBe(true);
    expect(TransmissionApprovalFileSchema.safeParse({ ...good, extra: 1 }).success).toBe(false);
    expect(TransmissionApprovalFileSchema.safeParse(rawApprovals({ modelIds: [] })).success).toBe(false);
    expect(TransmissionApprovalFileSchema.safeParse(rawApprovals({ approvedBy: "" })).success).toBe(false);
    expect(TransmissionApprovalFileSchema.safeParse(rawApprovals({ sha256: "xyz" })).success).toBe(false);
    expect(TransmissionApprovalFileSchema.safeParse(rawApprovals({ note: "extra field in an approval" })).success).toBe(false);
    expect(TransmissionApprovalFileSchema.safeParse({ approvals: [], schemaVersion: 2 }).success).toBe(false);
  });
});
