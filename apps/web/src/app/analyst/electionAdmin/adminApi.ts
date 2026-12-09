/*
 * 分析者モードの「選挙情報の更新」画面が使う、ローカル専用APIのクライアントと型。
 * API は `npm run election-admin` が 127.0.0.1:8787 だけで起動する（apps/api/src/election/admin）。
 * API は、ローカルの Vite（127.0.0.1:5173 など）からの要求だけを受け付け、保存には確認用の値（nonce）が要る。
 * このファイルは src/app/analyst/ の中だけで使う（利用者向けの公開ビルドには入らない。scripts/build-boundary.mjs）。
 */

export const ELECTION_ADMIN_API_ORIGIN = "http://127.0.0.1:8787";
export const ELECTION_ADMIN_API_PREFIX = "/api/v1/election-admin";
const SESSION_PATH = "/api/v1/session";
const NONCE_HEADER = "x-ehime-local-nonce";

export type AdminElectionStatus = "PAST" | "CURRENT" | "PLANNED";
export type AdminReviewStatus = "PENDING" | "APPROVED" | "REJECTED";
export type AdminUsageStatus = "CONFIRMED" | "UNKNOWN" | "RESTRICTED";

export type AdminCandidate = Readonly<{ candidateId: string; name: string; nameForms: readonly string[] }>;

export type AdminElection = Readonly<{
  candidates: readonly AdminCandidate[];
  electionDate: string;
  electionId: string;
  name: string;
  status: AdminElectionStatus;
}>;

export type AdminSource = Readonly<{
  issuer: string;
  officialUrl: string;
  publishedAt: string;
  role: string;
  sourceId: string;
  sourceType: string;
  title: string;
}>;

export type AdminEntry = Readonly<{
  candidateId: string | null;
  kind: string;
  note: string | null;
  sourceId: string;
  valueDate: string | null;
  valueNumber: number | null;
}>;

export type AdminManualElection = Readonly<{
  electionId: string;
  enteredAt?: string;
  entries: readonly AdminEntry[];
  sources: readonly AdminSource[];
}>;

export type AdminDisplayedValue = Readonly<{
  adoptionDecision: "ADOPTED" | "EXCLUDED" | null;
  blockedBy: "USAGE_NOT_CONFIRMED" | "NOT_ADOPTED" | null;
  candidateId: string | null;
  kind: string;
  origin: "MANUAL" | "DOCUMENT";
  reviewStatus: AdminReviewStatus;
  sourceTitle: string | null;
  usageStatus: AdminUsageStatus | null;
  valueDate: string | null;
  valueText: string;
}>;

export type AdminSummary = Readonly<{
  candidates: readonly Readonly<{ candidateId: string; name: string }>[];
  counts: Readonly<{
    approvedFacts: number;
    confirmedMaterials: number;
    facts: number;
    materials: number;
    pendingFacts: number;
  }>;
  displayed: readonly AdminDisplayedValue[];
  election: Readonly<{ electionDate: string; electionId: string; name: string; status: string }>;
  findings: readonly Readonly<{ code: string; message: string; sourceId: string }>[];
  generatedAt: string;
  materials: readonly Readonly<{
    adoptionDecision: "ADOPTED" | "EXCLUDED";
    issuer: string;
    officialUrl: string;
    origin: "MANUAL" | "DOCUMENT";
    publishedAt: string;
    role: string;
    sourceId: string;
    sourceType: string;
    title: string;
    usageEvidence: string;
    usageStatus: AdminUsageStatus;
  }>[];
}>;

export type AdminState = Readonly<{
  current: AdminSummary | null;
  currentError: string | null;
  localElections: readonly AdminElection[];
  manual: readonly AdminManualElection[];
  plan: Readonly<{ electionId: string; sourceIds: readonly string[] }> | null;
  trackedElections: readonly Readonly<{ electionId: string; name: string; status: string }>[];
}>;

export type AdminIssue = Readonly<{ message: string; path: string }>;

export type AdminChanges = Readonly<{
  exportElection: Readonly<{ from: string | null; to: string }>;
  localRegistry: "CREATED" | "UPDATED" | "UNCHANGED";
  manualEntries: "CREATED" | "UPDATED" | "UNCHANGED";
}>;

export type AdminPreview =
  | Readonly<{ issues: readonly AdminIssue[]; valid: false }>
  | Readonly<{ changes: AdminChanges; summary: AdminSummary; valid: true }>;

export type AdminSaveOutcome = Readonly<{ backup: string | null; changes: AdminChanges; summary: AdminSummary }>;

/** 下書きの選挙。新規登録のフォームでは、状態がまだ選ばれていないことがある（空のまま送り、検査で知らせる） */
export type AdminElectionDraft = Readonly<Omit<AdminElection, "status"> & { status: AdminElectionStatus | "" }>;

/** 画面から送る下書き（ファイルの場所やコマンドは含めない） */
export type AdminDraft = Readonly<{
  elections: readonly AdminElectionDraft[];
  manual: readonly Readonly<{ electionId: string; entries: readonly AdminEntry[]; sources: readonly AdminSource[] }>[];
  targetElectionId: string;
}>;

export type AdminResult<T> =
  | Readonly<{ data: T; ok: true }>
  | Readonly<{
      /** 技術的な情報（コマンド、ファイル、エラーコード）。画面では「詳しい情報」に出す */
      detail?: string;
      issues: readonly AdminIssue[];
      message: string;
      ok: false;
      status: number | null;
    }>;

export type ElectionAdminClient = Readonly<{
  loadState: () => Promise<AdminResult<AdminState>>;
  preview: (draft: AdminDraft) => Promise<AdminResult<AdminPreview>>;
  save: (draft: AdminDraft) => Promise<AdminResult<AdminSaveOutcome>>;
}>;

export type AdminFetcher = (url: string, init: RequestInit) => Promise<Response>;

const CONNECTION_FAILED = "更新用の機能に接続できません。更新用の機能を起動してから、もう一度お試しください。";
const CONNECTION_DETAIL = `別のターミナルで npm.cmd run election-admin を起動してください（ローカルAPI ${ELECTION_ADMIN_API_ORIGIN}）。`;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createElectionAdminClient(fetcher: AdminFetcher = (url, init) => fetch(url, init)): ElectionAdminClient {
  let nonce: string | null = null;

  async function call<T>(path: string, init: RequestInit = {}): Promise<AdminResult<T>> {
    let response: Response;
    try {
      response = await fetcher(`${ELECTION_ADMIN_API_ORIGIN}${path}`, { cache: "no-store", credentials: "omit", ...init });
    } catch {
      return { detail: CONNECTION_DETAIL, issues: [], message: CONNECTION_FAILED, ok: false, status: null };
    }
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (response.ok && isRecord(body) && body["ok"] === true && "data" in body) {
      return { data: body["data"] as T, ok: true };
    }
    const error = isRecord(body) && isRecord(body["error"]) ? body["error"] : {};
    const code = typeof error["code"] === "string" ? error["code"] : "UNKNOWN";
    const detail = typeof error["detail"] === "string" ? ` ${error["detail"]}` : "";
    // The local boundary answers in English (Host, Origin, nonce): show a plain message and keep it as a detail.
    const plain = code !== "LOCAL_REQUEST_REJECTED" && typeof error["message"] === "string";
    return {
      detail: `HTTP ${response.status} code=${code}${detail}${plain ? "" : ` ${String(error["message"] ?? "")}`}`.trim(),
      issues: Array.isArray(error["issues"]) ? (error["issues"] as AdminIssue[]) : [],
      message: plain ? String(error["message"]) : "更新用の機能が要求を受け付けませんでした。画面を読み込み直してから、もう一度お試しください。",
      ok: false,
      status: response.status,
    };
  }

  async function post<T>(path: string, draft: AdminDraft, retry = true): Promise<AdminResult<T>> {
    if (nonce === null) {
      const session = await call<{ nonce?: unknown }>(SESSION_PATH);
      if (!session.ok) {
        return session;
      }
      nonce = typeof session.data.nonce === "string" ? session.data.nonce : null;
      if (nonce === null) {
        return { detail: CONNECTION_DETAIL, issues: [], message: CONNECTION_FAILED, ok: false, status: null };
      }
    }
    const result = await call<T>(path, {
      body: JSON.stringify(draft),
      headers: { "Content-Type": "application/json", [NONCE_HEADER]: nonce },
      method: "POST",
    });
    // The API makes a new nonce when it restarts: ask for it once more.
    if (!result.ok && result.status === 403 && retry) {
      nonce = null;
      return post(path, draft, false);
    }
    return result;
  }

  return {
    loadState: () => call<AdminState>(`${ELECTION_ADMIN_API_PREFIX}/state`),
    preview: (draft) => post<AdminPreview>(`${ELECTION_ADMIN_API_PREFIX}/preview`, draft),
    save: (draft) => post<AdminSaveOutcome>(`${ELECTION_ADMIN_API_PREFIX}/save`, draft),
  };
}
