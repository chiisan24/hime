import {
  REAL_FACT_KINDS,
  REAL_MATERIAL_ROLES,
  type ElectionRealData,
  type RealFact,
  type RealFactKind,
  type RealFactLocator,
  type RealMaterial,
  type RealReviewStatus,
} from "./electionRealTypes.js";

/*
 * 選挙の実データの書き出しファイル（data/real/election/export/election-real.json）を読み取って検査する。
 * 形が合わないときは、画面に出さずにエラーとして返す（推測で補わない）。
 * 承認の扱いは API 側（apps/api/src/election/real/approvals.ts）と同じにする：
 * 「承認済み」にできるのは、利用条件が確認済み（CONFIRMED）で、採用（ADOPTED）の資料の事実だけ。
 * 書き出しファイルがその条件を破っていたら、承認済みの表示にせず、ファイル全体を読み込まない。
 *
 * このファイルは、ローカル検証用の分析者モードだけが読み込む（#local-election）。公開ビルドには入らない。
 */

export type ElectionRealParseResult =
  | Readonly<{ ok: true; data: ElectionRealData }>
  | Readonly<{ ok: false; errors: readonly string[] }>;

type UnknownRecord = Readonly<Record<string, unknown>>;

const REVIEW_STATUSES: readonly RealReviewStatus[] = ["PENDING", "APPROVED", "REJECTED"];
const USAGE_STATUSES = ["CONFIRMED", "UNKNOWN", "RESTRICTED"] as const;
const ADOPTION_DECISIONS = ["ADOPTED", "EXCLUDED"] as const;
const TEXT_LAYERS = ["TEXT", "HEADER_ONLY", "NONE", "HTML_TEXT", "MANUAL"] as const;
const BLOCKED_BY = ["USAGE_NOT_CONFIRMED", "NOT_ADOPTED"] as const;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/u;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value);
}

class Reader {
  readonly errors: string[] = [];

  string(owner: UnknownRecord, key: string, path: string): string {
    const value = owner[key];
    if (typeof value !== "string" || value === "") {
      this.errors.push(`${path}.${key}: 空でない文字列が必要です`);
      return "";
    }
    return value;
  }

  nullableString(owner: UnknownRecord, key: string, path: string): string | null {
    const value = owner[key];
    if (value === null) {
      return null;
    }
    return this.string(owner, key, path);
  }

  date(owner: UnknownRecord, key: string, path: string): string {
    const value = this.string(owner, key, path);
    if (value !== "" && !ISO_DATE.test(value)) {
      this.errors.push(`${path}.${key}: YYYY-MM-DD の日付が必要です`);
    }
    return value;
  }

  nullableDate(owner: UnknownRecord, key: string, path: string): string | null {
    return owner[key] === null ? null : this.date(owner, key, path);
  }

  count(owner: UnknownRecord, key: string, path: string): number {
    const value = owner[key];
    if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
      this.errors.push(`${path}.${key}: 0以上の整数が必要です`);
      return 0;
    }
    return value;
  }

  record(owner: UnknownRecord, key: string, path: string): UnknownRecord {
    const value = owner[key];
    if (!isRecord(value)) {
      this.errors.push(`${path}.${key}: オブジェクトが必要です`);
      return {};
    }
    return value;
  }

  array(owner: UnknownRecord, key: string, path: string): readonly unknown[] {
    const value = owner[key];
    if (!Array.isArray(value)) {
      this.errors.push(`${path}.${key}: 配列が必要です`);
      return [];
    }
    return value as readonly unknown[];
  }

  oneOf<T extends string>(owner: UnknownRecord, key: string, path: string, options: readonly T[], fallback: T): T {
    const value = owner[key];
    if (!isOneOf(options, value)) {
      this.errors.push(`${path}.${key}: ${options.join(" / ")} のどれかが必要です`);
      return fallback;
    }
    return value;
  }
}

function readLocator(reader: Reader, owner: UnknownRecord, path: string): RealFactLocator {
  const locator = reader.record(owner, "locator", path);
  const here = `${path}.locator`;
  if (locator["kind"] === "pdf-page") {
    return { kind: "pdf-page", page: reader.count(locator, "page", here) };
  }
  if (locator["kind"] === "text-lines") {
    return {
      kind: "text-lines",
      startLine: reader.count(locator, "startLine", here),
      endLine: reader.count(locator, "endLine", here),
    };
  }
  if (locator["kind"] === "manual-entry") {
    return { kind: "manual-entry" };
  }
  reader.errors.push(`${here}.kind: pdf-page / text-lines / manual-entry のどれかが必要です`);
  return { kind: "pdf-page", page: 0 };
}

function readMaterial(reader: Reader, raw: unknown, path: string): RealMaterial {
  const item = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) {
    reader.errors.push(`${path}: オブジェクトが必要です`);
  }
  const usage = reader.record(item, "usage", path);
  return {
    adoptionDecision: reader.oneOf(item, "adoptionDecision", path, ADOPTION_DECISIONS, "EXCLUDED"),
    adoptionReason: reader.string(item, "adoptionReason", path),
    issuer: reader.string(item, "issuer", path),
    officialUrl: reader.string(item, "officialUrl", path),
    publishedAt: reader.date(item, "publishedAt", path),
    retrievedAt: reader.date(item, "retrievedAt", path),
    role: reader.oneOf(item, "role", path, REAL_MATERIAL_ROLES, "SCHEDULE"),
    sha256: reader.string(item, "sha256", path),
    sourceId: reader.string(item, "sourceId", path),
    textLayer: reader.oneOf(item, "textLayer", path, TEXT_LAYERS, "NONE"),
    title: reader.string(item, "title", path),
    usage: {
      checkedAt: reader.date(usage, "checkedAt", `${path}.usage`),
      evidence: reader.string(usage, "evidence", `${path}.usage`),
      status: reader.oneOf(usage, "status", `${path}.usage`, USAGE_STATUSES, "UNKNOWN"),
    },
  };
}

function readFact(reader: Reader, raw: unknown, path: string): RealFact {
  const item = isRecord(raw) ? raw : {};
  if (!isRecord(raw)) {
    reader.errors.push(`${path}: オブジェクトが必要です`);
  }
  const review = reader.record(item, "review", path);
  const reviewPath = `${path}.review`;
  const valueNumber = item["valueNumber"];
  if (valueNumber !== null && typeof valueNumber !== "number") {
    reader.errors.push(`${path}.valueNumber: 数値または null が必要です`);
  }
  const blockedBy = review["blockedBy"];
  if (blockedBy !== null && !isOneOf(BLOCKED_BY, blockedBy)) {
    reader.errors.push(`${reviewPath}.blockedBy: ${BLOCKED_BY.join(" / ")} または null が必要です`);
  }
  const kind: RealFactKind = reader.oneOf(item, "kind", path, REAL_FACT_KINDS, "election-date");
  return {
    candidateId: reader.nullableString(item, "candidateId", path),
    checks: reader.array(item, "checks", path).filter((check): check is string => typeof check === "string"),
    factId: reader.string(item, "factId", path),
    kind,
    locator: readLocator(reader, item, path),
    note: reader.nullableString(item, "note", path),
    quote: reader.string(item, "quote", path),
    review: {
      blockedBy: isOneOf(BLOCKED_BY, blockedBy) ? blockedBy : null,
      reviewedAt: reader.nullableString(review, "reviewedAt", reviewPath),
      reviewerId: reader.nullableString(review, "reviewerId", reviewPath),
      status: reader.oneOf(review, "status", reviewPath, REVIEW_STATUSES, "PENDING"),
    },
    sourceId: reader.string(item, "sourceId", path),
    valueDate: reader.nullableDate(item, "valueDate", path),
    valueNumber: typeof valueNumber === "number" ? valueNumber : null,
    valueText: reader.string(item, "valueText", path),
  };
}

/** 書き出しファイルの中身（JSON を読んだ値）を検査して、画面で使う形にする */
export function parseElectionRealData(raw: unknown): ElectionRealParseResult {
  if (!isRecord(raw)) {
    return { ok: false, errors: ["先頭: オブジェクトが必要です"] };
  }
  const reader = new Reader();

  if (raw["kind"] !== "ELECTION_REAL_LOCAL_EXPORT") {
    reader.errors.push("kind: ELECTION_REAL_LOCAL_EXPORT が必要です");
  }
  if (raw["schemaVersion"] !== 1) {
    reader.errors.push("schemaVersion: 1 が必要です");
  }
  if (raw["publication"] !== "LOCAL_ONLY") {
    reader.errors.push("publication: LOCAL_ONLY が必要です（公開用のファイルは読み込みません）");
  }
  if (raw["dataKind"] !== "REAL_AI") {
    reader.errors.push("dataKind: REAL_AI が必要です");
  }

  const electionRaw = reader.record(raw, "election", "");
  const election = {
    electionDate: reader.date(electionRaw, "electionDate", "election"),
    electionId: reader.string(electionRaw, "electionId", "election"),
    name: reader.string(electionRaw, "name", "election"),
  };

  const candidates = reader.array(raw, "candidates", "").map((entry, index) => {
    const path = `candidates[${index}]`;
    const item = isRecord(entry) ? entry : {};
    if (!isRecord(entry)) {
      reader.errors.push(`${path}: オブジェクトが必要です`);
    }
    return {
      candidateId: reader.string(item, "candidateId", path),
      name: reader.string(item, "name", path),
      nameForms: reader.array(item, "nameForms", path).filter((form): form is string => typeof form === "string"),
    };
  });
  if (candidates.length === 0) {
    reader.errors.push("candidates: 候補者が1人以上必要です");
  }

  const materials = reader.array(raw, "materials", "").map((entry, index) => readMaterial(reader, entry, `materials[${index}]`));
  const facts = reader.array(raw, "facts", "").map((entry, index) => readFact(reader, entry, `facts[${index}]`));

  const policyRaw = reader.record(raw, "policy", "");
  if (policyRaw["status"] !== "NOT_READY") {
    reader.errors.push("policy.status: NOT_READY が必要です（政策の要約と比較は、このファイルからは表示しません）");
  }
  const reasons = reader.array(policyRaw, "reasons", "policy").map((entry, index) => {
    const path = `policy.reasons[${index}]`;
    const item = isRecord(entry) ? entry : {};
    return {
      code: reader.string(item, "code", path),
      message: reader.string(item, "message", path),
      sourceId: reader.nullableString(item, "sourceId", path),
    };
  });

  const findings = reader.array(raw, "findings", "").map((entry, index) => {
    const path = `findings[${index}]`;
    const item = isRecord(entry) ? entry : {};
    return {
      code: reader.string(item, "code", path),
      message: reader.string(item, "message", path),
      sourceId: reader.string(item, "sourceId", path),
    };
  });

  const countsRaw = reader.record(raw, "counts", "");
  const counts = {
    approvedFacts: reader.count(countsRaw, "approvedFacts", "counts"),
    confirmedMaterials: reader.count(countsRaw, "confirmedMaterials", "counts"),
    facts: reader.count(countsRaw, "facts", "counts"),
    materials: reader.count(countsRaw, "materials", "counts"),
    pendingFacts: reader.count(countsRaw, "pendingFacts", "counts"),
  };

  // 参照の整合：事実は、書き出しに含まれる資料と候補者だけを指す
  const sourceIds = new Set(materials.map((material) => material.sourceId));
  const candidateIds = new Set(candidates.map((candidate) => candidate.candidateId));
  const materialById = new Map(materials.map((material) => [material.sourceId, material] as const));
  const seenFactIds = new Set<string>();
  facts.forEach((fact, index) => {
    const path = `facts[${index}]`;
    if (seenFactIds.has(fact.factId)) {
      reader.errors.push(`${path}.factId: 重複しています (${fact.factId})`);
    }
    seenFactIds.add(fact.factId);
    if (!sourceIds.has(fact.sourceId)) {
      reader.errors.push(`${path}.sourceId: 書き出しに含まれない資料を指しています (${fact.sourceId})`);
    }
    if (fact.candidateId !== null && !candidateIds.has(fact.candidateId)) {
      reader.errors.push(`${path}.candidateId: 書き出しに含まれない候補者を指しています (${fact.candidateId})`);
    }
    if ((fact.kind === "candidate-votes") !== (fact.candidateId !== null)) {
      reader.errors.push(`${path}: 候補者別の得票数だけが候補者IDを持つ必要があります`);
    }
    if (fact.valueNumber === null && fact.valueDate === null && fact.kind !== "bulletin-notice") {
      reader.errors.push(`${path}: 数値または日付の値が必要です`);
    }
    // 承認済みにできるのは、利用条件が確認済み（CONFIRMED）で、採用（ADOPTED）の資料だけ
    const material = materialById.get(fact.sourceId);
    if (
      fact.review.status === "APPROVED" &&
      (material === undefined || material.usage.status !== "CONFIRMED" || material.adoptionDecision !== "ADOPTED")
    ) {
      reader.errors.push(`${path}.review: 利用条件が確認済みで採用の資料でない事実は、承認済みにできません`);
    }
  });

  const approvedFacts = facts.filter((fact) => fact.review.status === "APPROVED").length;
  if (counts.facts !== facts.length || counts.approvedFacts !== approvedFacts) {
    reader.errors.push("counts: 事実の件数が、facts の中身と合いません");
  }
  if (counts.materials !== materials.length) {
    reader.errors.push("counts: 資料の件数が、materials の中身と合いません");
  }

  const generatedAt = reader.string(raw, "generatedAt", "");

  if (reader.errors.length > 0) {
    return { ok: false, errors: reader.errors };
  }
  return {
    ok: true,
    data: { candidates, counts, election, facts, findings, generatedAt, materials, policy: { reasons, status: "NOT_READY" } },
  };
}
