/*
 * 画面のテスト用の、架空の選挙の書き出しデータ（election-real.json と同じ形）。
 * 実在の選挙・候補者・資料とは関係がない。実データは、このリポジトリに置かない（data/real は Git 管理外）。
 * 候補者の得票数は、並び順と得票順が一致しないようにしてある（画面が得票順に並べ替えないことの確認）。
 */

type Json = Record<string, unknown>;

const SCHEDULE_SHA = "a".repeat(64);
const COUNT_SHA = "b".repeat(64);
const TURNOUT_SHA = "c".repeat(64);
const BULLETIN_SHA = "d".repeat(64);

function material(
  sourceId: string,
  role: string,
  title: string,
  sha256: string,
  options: { confirmed?: boolean; textLayer?: string } = {},
): Json {
  const confirmed = options.confirmed === true;
  return {
    adoptionDecision: confirmed ? "ADOPTED" : "EXCLUDED",
    adoptionReason: confirmed ? "テスト用に、利用条件を確認済みとして採用した資料です。" : "利用条件が不明なため、候補として管理します。",
    issuer: "架空県選挙管理委員会",
    officialUrl: `https://example.invalid/${sourceId}`,
    publishedAt: "2099-04-10",
    retrievedAt: "2099-04-12",
    revision: "r1",
    role,
    sha256,
    sourceId,
    sourceType: "OFFICIAL_PDF",
    textLayer: options.textLayer ?? "TEXT",
    title,
    usage: {
      checkedAt: "2099-04-12",
      evidence: confirmed ? "テスト用の確認記録" : "利用条件のページに再利用の可否の記載がありません",
      status: confirmed ? "CONFIRMED" : "UNKNOWN",
    },
  };
}

function fact(
  sourceId: string,
  sourceChecksum: string,
  kind: string,
  value: { date?: string; number?: number; text: string },
  options: { approved?: boolean; candidateId?: string; note?: string; page?: number; quote?: string } = {},
): Json {
  const candidateSuffix = options.candidateId === undefined ? "" : `.${options.candidateId}`;
  return {
    candidateId: options.candidateId ?? null,
    checks: ["row-anchor", "sum-check"],
    factId: `${sourceId}.${kind}${candidateSuffix}`,
    kind,
    locator: { kind: "pdf-page", page: options.page ?? 1 },
    note: options.note ?? null,
    quote: options.quote ?? `テスト資料の原文 ${value.text}`,
    review:
      options.approved === true
        ? { blockedBy: null, reviewedAt: "2099-04-13T00:00:00.000Z", reviewerId: "tester", status: "APPROVED" }
        : { blockedBy: null, reviewedAt: null, reviewerId: null, status: "PENDING" },
    revision: "r1",
    sourceChecksum,
    sourceId,
    valueDate: value.date ?? null,
    valueNumber: value.number ?? null,
    valueText: value.text,
  };
}

export const SYNTHETIC_CANDIDATE_NAMES = ["テスト 一郎", "テスト 二郎", "テスト 三郎"] as const;

/** 架空の選挙の書き出しデータ。呼ぶたびに新しいオブジェクトを返す（テストが書き換えてよい） */
export function syntheticElectionRealExport(): Json {
  const facts = [
    fact("test-schedule", SCHEDULE_SHA, "announcement-date", { date: "2099-03-20", text: "2099-03-20" }),
    fact("test-schedule", SCHEDULE_SHA, "election-date", { date: "2099-04-05", text: "2099-04-05" }),
    fact("test-schedule", SCHEDULE_SHA, "term-end-date", { date: "2099-04-30", text: "2099-04-30" }),
    fact("test-count", COUNT_SHA, "candidate-votes", { number: 2100, text: "2,100" }, { approved: true, candidateId: "test-a" }),
    fact("test-count", COUNT_SHA, "candidate-votes", { number: 9300, text: "9,300" }, { approved: true, candidateId: "test-b" }),
    fact("test-count", COUNT_SHA, "candidate-votes", { number: 4500, text: "4,500" }, { approved: true, candidateId: "test-c" }),
    fact("test-count", COUNT_SHA, "valid-votes", { number: 15900, text: "15,900" }, { approved: true }),
    fact("test-count", COUNT_SHA, "invalid-votes", { number: 100, text: "100" }, { approved: true }),
    fact("test-count", COUNT_SHA, "total-ballots", { number: 16000, text: "16,000" }, { approved: true }),
    fact("test-count", COUNT_SHA, "count-sheet-voters", { number: 16000, text: "16,000" }, { approved: true }),
    fact("test-turnout", TURNOUT_SHA, "electorate", { number: 40000, text: "40,000" }),
    fact("test-turnout", TURNOUT_SHA, "voters", { number: 16000, text: "16,000" }),
    fact("test-turnout", TURNOUT_SHA, "abstentions", { number: 24000, text: "24,000" }),
    fact("test-turnout", TURNOUT_SHA, "turnout-percent", { number: 40, text: "40.00%" }, { note: "テスト用の備考です。" }),
    fact("test-turnout", TURNOUT_SHA, "previous-turnout-percent", { number: 35.5, text: "35.50%" }),
    fact("test-turnout", TURNOUT_SHA, "early-voters-total", { number: 5000, text: "5,000" }),
    fact("test-turnout", TURNOUT_SHA, "early-voters-percent", { number: 12.5, text: "12.5%" }),
  ];
  const approvedFacts = facts.filter((entry) => (entry["review"] as Json)["status"] === "APPROVED").length;

  return {
    candidates: [
      { candidateId: "test-a", name: SYNTHETIC_CANDIDATE_NAMES[0], nameForms: ["テスト 一郎", "テスト一郎"] },
      { candidateId: "test-b", name: SYNTHETIC_CANDIDATE_NAMES[1], nameForms: ["テスト 二郎", "テスト二郎"] },
      { candidateId: "test-c", name: SYNTHETIC_CANDIDATE_NAMES[2], nameForms: ["テスト 三郎", "テスト三郎"] },
    ],
    counts: {
      approvedFacts,
      confirmedMaterials: 1,
      facts: facts.length,
      materials: 4,
      pendingFacts: facts.length - approvedFacts,
    },
    dataKind: "REAL_AI",
    election: { electionDate: "2099-04-05", electionId: "test-governor-2099", name: "架空県知事選挙（テスト）", status: "PAST" },
    facts,
    findings: [],
    generatedAt: "2099-04-14T00:00:00.000Z",
    kind: "ELECTION_REAL_LOCAL_EXPORT",
    materials: [
      material("test-schedule", "SCHEDULE", "テスト用の日程表", SCHEDULE_SHA, { textLayer: "HTML_TEXT" }),
      material("test-count", "COUNT", "テスト用の開票結果", COUNT_SHA, { confirmed: true }),
      material("test-turnout", "TURNOUT", "テスト用の投票率の表", TURNOUT_SHA),
      material("test-bulletin", "BULLETIN", "テスト用の選挙公報", BULLETIN_SHA, { textLayer: "HEADER_ONLY" }),
    ],
    policy: {
      reasons: [
        {
          code: "BULLETIN_BODY_NOT_IN_TEXT_LAYER",
          message: "選挙公報の本文は画像で、文字の抽出にはOCRと人による原本との照合が必要です。",
          sourceId: "test-bulletin",
        },
        {
          code: "BULLETIN_USAGE_NOT_CONFIRMED",
          message: "選挙公報の利用条件が未確認のため、正式な情報としては扱いません。",
          sourceId: "test-bulletin",
        },
      ],
      status: "NOT_READY",
    },
    publication: "LOCAL_ONLY",
    schemaVersion: 1,
  };
}
