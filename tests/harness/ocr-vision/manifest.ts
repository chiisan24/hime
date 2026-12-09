import { SourceManifestRecordSchema, type SourceManifestRecord } from "@ehime-vote-navigator/contracts";

/**
 * A Source Manifest record of a made-up document, for the tests of the transmission gate. It belongs to no real
 * document: the checksum is whatever the test passes, and the URL is a reserved name.
 */
export function manifestRecord(
  input: Readonly<{
    rawSnapshotRelativePath?: string;
    revision?: string;
    sha256: string;
    sourceId?: string;
    usage?: "CONFIRMED" | "RESTRICTED" | "UNKNOWN";
  }>,
): SourceManifestRecord {
  return SourceManifestRecordSchema.parse({
    adoptionDecision: input.usage === "CONFIRMED" ? "ADOPTED" : "EXCLUDED",
    adoptionReason: "テスト用の採否の理由です。",
    adoptionRuleVersion: "test-v1",
    candidateId: null,
    dataKind: "REAL_AI",
    electionCorrespondenceEvidence: "テスト用の選挙との対応の根拠です。",
    electionId: "test-election",
    issuer: "架空県選挙管理委員会",
    publishedAt: "2099-04-10",
    rawSnapshotRelativePath: input.rawSnapshotRelativePath ?? "objects/test.pdf",
    reference: { kind: "url", url: "https://example.invalid/test.pdf" },
    retrievedAt: "2099-04-12",
    revision: input.revision ?? "r1",
    sourceChecksum: input.sha256,
    sourceId: input.sourceId ?? "test-source",
    sourceType: "official-result",
    title: "テスト用の資料",
    usage: {
      checkedAt: "2099-04-12",
      checkedTarget: "https://example.invalid/terms",
      evidence: "テスト用の確認記録です。",
      status: input.usage ?? "UNKNOWN",
    },
  });
}
