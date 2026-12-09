import { UsageReviewSchema } from "@ehime-vote-navigator/contracts";
import { describe, expect, it } from "vitest";

import { ApprovalFileSchema, EMPTY_APPROVALS, resolveReview } from "./approvals.js";

function usage(status: "CONFIRMED" | "UNKNOWN" | "RESTRICTED") {
  return UsageReviewSchema.parse({
    checkedAt: "2026-12-08",
    checkedTarget: "テスト用の確認先",
    evidence: "テスト用の根拠",
    status,
  });
}

const FACT = { factId: "source.kind" };
const APPROVED = ApprovalFileSchema.parse({
  approvals: [{ factId: "source.kind", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "tester-1", status: "APPROVED" }],
  schemaVersion: 1,
});
const REJECTED = ApprovalFileSchema.parse({
  approvals: [{ factId: "source.kind", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "tester-1", status: "REJECTED" }],
  schemaVersion: 1,
});

describe("resolveReview", () => {
  it("leaves a fact without a decision PENDING, whatever the source's state", () => {
    expect(resolveReview(FACT, { adoptionDecision: "ADOPTED", usage: usage("CONFIRMED") }, EMPTY_APPROVALS)).toEqual({
      blockedBy: null,
      reviewedAt: null,
      reviewerId: null,
      status: "PENDING",
    });
  });

  it("counts an approval only for a usage-confirmed and adopted source", () => {
    expect(resolveReview(FACT, { adoptionDecision: "ADOPTED", usage: usage("CONFIRMED") }, APPROVED)).toEqual({
      blockedBy: null,
      reviewedAt: "2026-12-09T01:00:00Z",
      reviewerId: "tester-1",
      status: "APPROVED",
    });
  });

  it.each(["UNKNOWN", "RESTRICTED"] as const)("ignores an approval while the usage is %s", (status) => {
    expect(resolveReview(FACT, { adoptionDecision: "ADOPTED", usage: usage(status) }, APPROVED)).toEqual({
      blockedBy: "USAGE_NOT_CONFIRMED",
      reviewedAt: null,
      reviewerId: null,
      status: "PENDING",
    });
  });

  it("ignores an approval while the source is not adopted", () => {
    expect(resolveReview(FACT, { adoptionDecision: "EXCLUDED", usage: usage("CONFIRMED") }, APPROVED)).toMatchObject({
      blockedBy: "NOT_ADOPTED",
      status: "PENDING",
    });
  });

  it("keeps a rejection whatever the source's state", () => {
    expect(resolveReview(FACT, { adoptionDecision: "EXCLUDED", usage: usage("UNKNOWN") }, REJECTED)).toMatchObject({
      status: "REJECTED",
      reviewerId: "tester-1",
    });
  });
});

describe("ApprovalFileSchema", () => {
  it("allows one decision per fact", () => {
    const entry = { factId: "a", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "r", status: "APPROVED" };

    expect(ApprovalFileSchema.safeParse({ approvals: [entry, entry], schemaVersion: 1 }).success).toBe(false);
  });

  it("refuses extra keys, an empty reviewer and a status that is not a decision", () => {
    const entry = { factId: "a", reviewedAt: "2026-12-09T01:00:00Z", reviewerId: "r", status: "APPROVED" };

    expect(ApprovalFileSchema.safeParse({ approvals: [{ ...entry, extra: 1 }], schemaVersion: 1 }).success).toBe(false);
    expect(ApprovalFileSchema.safeParse({ approvals: [{ ...entry, reviewerId: " " }], schemaVersion: 1 }).success).toBe(false);
    expect(ApprovalFileSchema.safeParse({ approvals: [{ ...entry, status: "PENDING" }], schemaVersion: 1 }).success).toBe(false);
  });
});
