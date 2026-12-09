import type {
  AdminDraft,
  AdminElection,
  AdminElectionDraft,
  AdminElectionStatus,
  AdminEntry,
  AdminManualElection,
  AdminSource,
} from "./adminApi.js";

/*
 * 「選挙情報の更新」画面の入力フォームの形と、APIに送る下書きへの変換。
 * 画面（ElectionAdminPage.tsx）と、ファイルからの取り込み（importFile.ts）の両方で使う。
 */

export type FieldDefinition = Readonly<{
  /** 取り込みファイルでの項目名 */
  fileKey: string;
  /** APIでの項目（manual-entries.json の kind） */
  kind: string;
  label: string;
  type: "date" | "number";
  unit?: string;
}>;

export const SCHEDULE_FIELDS: readonly FieldDefinition[] = [
  { fileKey: "announcementDate", kind: "announcement-date", label: "告示日", type: "date" },
  { fileKey: "termEndDate", kind: "term-end-date", label: "任期満了日", type: "date" },
];

export const VOTING_FIELDS: readonly FieldDefinition[] = [
  { fileKey: "electorate", kind: "electorate", label: "有権者数", type: "number", unit: "人" },
  { fileKey: "voters", kind: "voters", label: "投票者数", type: "number", unit: "人" },
  { fileKey: "abstentions", kind: "abstentions", label: "棄権者数", type: "number", unit: "人" },
  { fileKey: "turnoutPercent", kind: "turnout-percent", label: "投票率", type: "number", unit: "%" },
  { fileKey: "previousTurnoutPercent", kind: "previous-turnout-percent", label: "前回の投票率", type: "number", unit: "%" },
  { fileKey: "earlyVotersTotal", kind: "early-voters-total", label: "期日前投票者数（累計）", type: "number", unit: "人" },
  { fileKey: "earlyVotersPercent", kind: "early-voters-percent", label: "期日前投票者の割合（累計）", type: "number", unit: "%" },
  { fileKey: "validVotes", kind: "valid-votes", label: "有効投票数", type: "number", unit: "票" },
  { fileKey: "invalidVotes", kind: "invalid-votes", label: "無効投票数", type: "number", unit: "票" },
  { fileKey: "totalBallots", kind: "total-ballots", label: "投票総数（有効＋無効）", type: "number", unit: "票" },
  { fileKey: "countSheetVoters", kind: "count-sheet-voters", label: "投票者数（開票結果表）", type: "number", unit: "人" },
];

export const VOTES_FIELD: FieldDefinition = {
  fileKey: "votes",
  kind: "candidate-votes",
  label: "得票数",
  type: "number",
  unit: "票",
};

export const KIND_LABELS: Readonly<Record<string, string>> = {
  "election-date": "選挙期日（投票日）",
  "candidate-votes": "得票数",
  "bulletin-notice": "選挙公報の注記",
  ...Object.fromEntries([...SCHEDULE_FIELDS, ...VOTING_FIELDS].map((field) => [field.kind, field.label])),
};

export const SOURCE_TYPE_OPTIONS: readonly (readonly [string, string])[] = [
  ["official-result", "公式の結果（開票結果・投票率など）"],
  ["official-order", "公式の告示・日程"],
  ["election-bulletin", "選挙公報"],
  ["candidate-policy", "候補者の政策資料"],
  ["party-policy", "政党の政策資料"],
];

export const ROLE_OPTIONS: readonly (readonly [string, string])[] = [
  ["SCHEDULE", "選挙日程"],
  ["COUNT", "開票結果"],
  ["TURNOUT", "投票率"],
  ["EARLY_VOTING", "期日前投票"],
];

export const STATUS_OPTIONS: readonly (readonly [AdminElectionStatus, string])[] = [
  ["PAST", "過去の選挙"],
  ["PLANNED", "予定の選挙"],
];

export type CandidateRow = Readonly<{ candidateId: string; key: number; name: string; nameForms: string }>;
export type ValueCell = Readonly<{ note: string | null; sourceId: string; value: string }>;

export type ElectionForm = Readonly<{
  /** 新規登録: 選挙IDを、下書きを作るときに投票日から自動で付ける */
  autoId: boolean;
  candidates: readonly CandidateRow[];
  electionDate: string;
  electionId: string;
  /** 保存済みの候補者ID。追加する候補者には使わない（過去の値と混ざらないように） */
  knownCandidateIds: readonly string[];
  name: string;
  sources: readonly AdminSource[];
  status: AdminElectionStatus | "";
  /** key: 項目（kind）。候補者の得票数は `votes:<候補者の行の key>` */
  values: Readonly<Record<string, ValueCell>>;
}>;

export const EMPTY_CELL: ValueCell = { note: null, sourceId: "", value: "" };

export function votesKey(row: Pick<CandidateRow, "key">): string {
  return `votes:${row.key}`;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

/** 新しい選挙のID。投票日から作り、登録済みのIDと重なるときは番号を足す（半角英数字とハイフンだけ） */
export function generateElectionId(electionDate: string, taken: ReadonlySet<string>): string {
  const base = `election-${DATE_PATTERN.test(electionDate) ? electionDate : "new"}`;
  if (!taken.has(base)) {
    return base;
  }
  for (let number = 2; ; number += 1) {
    const candidate = `${base}-${number}`;
    if (!taken.has(candidate)) {
      return candidate;
    }
  }
}

/** 新しい候補者のID。使用中・保存済みのどのIDとも重ならない candidate-<番号> */
export function nextCandidateId(used: Iterable<string>): string {
  const taken = new Set(used);
  let max = 0;
  for (const id of taken) {
    const match = /^candidate-(\d+)$/u.exec(id);
    if (match !== null) {
      max = Math.max(max, Number(match[1]));
    }
  }
  return `candidate-${max + 1}`;
}

export function nextSourceId(sources: readonly AdminSource[]): string {
  const numbers = sources.map((source) => Number(/^manual-(\d+)$/u.exec(source.sourceId)?.[1] ?? 0));
  return `manual-${Math.max(0, ...numbers) + 1}`;
}

export function emptySource(sources: readonly AdminSource[]): AdminSource {
  return { issuer: "", officialUrl: "", publishedAt: "", role: "", sourceId: nextSourceId(sources), sourceType: "", title: "" };
}

/** 新しい選挙の空のフォーム（候補者1人分の行と、自動で付けた候補者IDを持つ） */
export function newElectionForm(): ElectionForm {
  return {
    autoId: true,
    candidates: [{ candidateId: nextCandidateId([]), key: 1, name: "", nameForms: "" }],
    electionDate: "",
    electionId: "",
    knownCandidateIds: [],
    name: "",
    sources: [],
    status: "",
    values: {},
  };
}

/** 登録済み（または取り込み済み）の選挙と、その日程・投票情報・出典から、フォームを作る */
export function formOf(election: AdminElection, manual: AdminManualElection | undefined): ElectionForm {
  const candidates = election.candidates.map(
    (candidate, index): CandidateRow => ({
      candidateId: candidate.candidateId,
      key: index + 1,
      name: candidate.name,
      nameForms: candidate.nameForms.join("、"),
    }),
  );
  const values: Record<string, ValueCell> = {};
  for (const entry of manual?.entries ?? []) {
    const row = candidates.find((candidate) => candidate.candidateId === entry.candidateId);
    const key = entry.kind === "candidate-votes" ? (row === undefined ? null : votesKey(row)) : entry.kind;
    if (key !== null) {
      values[key] = { note: entry.note, sourceId: entry.sourceId, value: entry.valueDate ?? String(entry.valueNumber ?? "") };
    }
  }
  return {
    autoId: false,
    candidates,
    electionDate: election.electionDate,
    electionId: election.electionId,
    knownCandidateIds: election.candidates.map((candidate) => candidate.candidateId),
    name: election.name,
    sources: manual?.sources ?? [],
    status: election.status === "CURRENT" ? "" : election.status,
    values,
  };
}

function nameFormsOf(row: CandidateRow): string[] {
  const forms = row.nameForms
    .split(/[、,，\n]/u)
    .map((form) => form.trim())
    .filter((form) => form !== "");
  return forms.length > 0 ? forms : [row.name.trim()];
}

/** 画面の数値の入力から、桁区切り・%・単位を除いて数値にする（読めないときは null。保存の前の検査で知らせる） */
export function parseNumber(value: string): number | null {
  const cleaned = value.replace(/[,，%％\s人票]/gu, "");
  const parsed = Number(cleaned);
  return cleaned === "" || !Number.isFinite(parsed) ? null : parsed;
}

function entryOf(kind: string, candidateId: string | null, cell: ValueCell, isDate: boolean): AdminEntry {
  return {
    candidateId,
    kind,
    note: cell.note,
    sourceId: cell.sourceId,
    valueDate: isDate ? cell.value : null,
    valueNumber: isDate ? null : parseNumber(cell.value),
  };
}

/** フォームの選挙と、その日程・投票情報・出典。並びを固定し、変えていない内容は変わらないようにする */
export function partsOf(
  form: ElectionForm,
  takenElectionIds: ReadonlySet<string>,
): Readonly<{ election: AdminElectionDraft; manual: AdminDraft["manual"][number] }> {
  const electionId = form.autoId ? generateElectionId(form.electionDate, takenElectionIds) : form.electionId;
  const filled = (key: string) => (form.values[key]?.value ?? "").trim() !== "";
  const entries: AdminEntry[] = [];
  const dateSource = form.values["election-date"]?.sourceId ?? "";
  if (dateSource !== "") {
    entries.push({ candidateId: null, kind: "election-date", note: null, sourceId: dateSource, valueDate: form.electionDate, valueNumber: null });
  }
  for (const field of [...SCHEDULE_FIELDS, ...VOTING_FIELDS]) {
    if (filled(field.kind)) {
      entries.push(entryOf(field.kind, null, form.values[field.kind] ?? EMPTY_CELL, field.type === "date"));
    }
  }
  for (const row of form.candidates) {
    if (filled(votesKey(row))) {
      entries.push(entryOf("candidate-votes", row.candidateId, form.values[votesKey(row)] ?? EMPTY_CELL, false));
    }
  }
  return {
    election: {
      candidates: form.candidates.map((row) => ({ candidateId: row.candidateId, name: row.name.trim(), nameForms: nameFormsOf(row) })),
      electionDate: form.electionDate,
      electionId,
      name: form.name.trim(),
      status: form.status,
    },
    manual: { electionId, entries, sources: form.sources },
  };
}

/** APIに送る下書き: 登録済みのすべての選挙（フォームの選挙を差し替え、新規なら足す）と、その日程・投票情報・出典 */
export function buildDraft(
  form: ElectionForm,
  elections: readonly AdminElection[],
  manual: readonly AdminManualElection[],
  reservedElectionIds: ReadonlySet<string>,
): AdminDraft {
  const taken = new Set<string>([...reservedElectionIds, ...elections.map((election) => election.electionId)]);
  const parts = partsOf(form, taken);
  const others = manual
    .filter((block) => block.electionId !== parts.election.electionId)
    .map(({ electionId, entries, sources }) => ({ electionId, entries, sources }));
  return {
    elections: form.autoId
      ? [...elections, parts.election]
      : elections.map((election) => (election.electionId === parts.election.electionId ? parts.election : election)),
    manual: [...others, parts.manual],
    targetElectionId: parts.election.electionId,
  };
}
