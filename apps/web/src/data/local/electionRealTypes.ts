/*
 * 選挙の実データ（公式資料から取り込んだもの）の表示用の型。
 * `npm run election-real -- build` が data/real/election/export/election-real.json に書く
 * ファイルの形（apps/api/src/election/real/exportSchema.ts）と同じにする。
 *
 * このファイルは型だけを持つ。実データの中身はこのリポジトリに置かない（data/real は Git 管理外）。
 * 実データを読み込むのはローカル検証用の分析者モードだけで、公開版（Visitor Build）には含まれない。
 */

export type RealReviewStatus = "PENDING" | "APPROVED" | "REJECTED";

export const REAL_FACT_KINDS = [
  "announcement-date",
  "election-date",
  "term-end-date",
  "candidate-votes",
  "valid-votes",
  "invalid-votes",
  "total-ballots",
  "count-sheet-voters",
  "electorate",
  "voters",
  "abstentions",
  "turnout-percent",
  "previous-turnout-percent",
  "early-voters-total",
  "early-voters-percent",
  "bulletin-notice",
] as const;

export type RealFactKind = (typeof REAL_FACT_KINDS)[number];

export type RealFactLocator =
  | Readonly<{ kind: "pdf-page"; page: number }>
  | Readonly<{ kind: "text-lines"; startLine: number; endLine: number }>
  /** 分析者モードの「選挙情報の更新」画面で人が手入力した値（資料の中の位置はない） */
  | Readonly<{ kind: "manual-entry" }>;

export type RealFact = Readonly<{
  candidateId: string | null;
  checks: readonly string[];
  factId: string;
  kind: RealFactKind;
  locator: RealFactLocator;
  note: string | null;
  quote: string;
  review: Readonly<{
    blockedBy: "USAGE_NOT_CONFIRMED" | "NOT_ADOPTED" | null;
    reviewedAt: string | null;
    reviewerId: string | null;
    status: RealReviewStatus;
  }>;
  sourceId: string;
  valueDate: string | null;
  valueNumber: number | null;
  valueText: string;
}>;

export const REAL_MATERIAL_ROLES = ["SCHEDULE", "COUNT", "TURNOUT", "EARLY_VOTING", "BULLETIN"] as const;

export type RealMaterialRole = (typeof REAL_MATERIAL_ROLES)[number];

export type RealUsageStatus = "CONFIRMED" | "UNKNOWN" | "RESTRICTED";

export type RealMaterial = Readonly<{
  adoptionDecision: "ADOPTED" | "EXCLUDED";
  adoptionReason: string;
  issuer: string;
  officialUrl: string;
  publishedAt: string;
  retrievedAt: string;
  role: RealMaterialRole;
  sha256: string;
  sourceId: string;
  /** MANUAL: 「選挙情報の更新」画面で手入力した出典（資料の文字は読み取っていない） */
  textLayer: "TEXT" | "HEADER_ONLY" | "NONE" | "HTML_TEXT" | "MANUAL";
  title: string;
  usage: Readonly<{
    checkedAt: string;
    evidence: string;
    status: RealUsageStatus;
  }>;
}>;

export type ElectionRealData = Readonly<{
  candidates: readonly Readonly<{ candidateId: string; name: string; nameForms: readonly string[] }>[];
  counts: Readonly<{
    approvedFacts: number;
    confirmedMaterials: number;
    facts: number;
    materials: number;
    pendingFacts: number;
  }>;
  election: Readonly<{ electionDate: string; electionId: string; name: string }>;
  facts: readonly RealFact[];
  findings: readonly Readonly<{ code: string; message: string; sourceId: string }>[];
  generatedAt: string;
  materials: readonly RealMaterial[];
  policy: Readonly<{
    reasons: readonly Readonly<{ code: string; message: string; sourceId: string | null }>[];
    status: "NOT_READY";
  }>;
}>;
