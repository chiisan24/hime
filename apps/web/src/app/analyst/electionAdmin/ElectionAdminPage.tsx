import { BookOpen, CalendarDays, ClipboardCheck, Eye, FileText, Users } from "lucide-react";
import { useId, useMemo, useState, type ChangeEvent, type MouseEvent, type ReactNode } from "react";

import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, TEXT_BUTTON_CLASS } from "../../../features/values/styles.js";
import { Badge } from "../../../shared/ui/Badge.js";
import { NoticeBar } from "../../../shared/ui/NoticeBar.js";
import { SectionCard } from "../../../shared/ui/SectionCard.js";
import { AppLink } from "../../navigation.js";
import { PageIntro, SECONDARY_LINK_CLASS, StatusPanel } from "../../public/pageParts.js";
import {
  ELECTION_ADMIN_API_ORIGIN,
  createElectionAdminClient,
  type AdminDisplayedValue,
  type AdminElection,
  type AdminIssue,
  type AdminManualElection,
  type AdminPreview,
  type AdminSaveOutcome,
  type AdminSource,
  type AdminState,
  type AdminSummary,
  type ElectionAdminClient,
} from "./adminApi.js";
import {
  EMPTY_CELL,
  KIND_LABELS,
  ROLE_OPTIONS,
  SCHEDULE_FIELDS,
  SOURCE_TYPE_OPTIONS,
  STATUS_OPTIONS,
  VOTES_FIELD,
  VOTING_FIELDS,
  buildDraft,
  emptySource,
  formOf,
  newElectionForm,
  nextCandidateId,
  partsOf,
  votesKey,
  type CandidateRow,
  type ElectionForm,
  type FieldDefinition,
  type ValueCell,
} from "./adminForm.js";
import { decodeImportBytes, parseImportText, type ImportIssue } from "./importFile.js";
import { IMPORT_FORMAT_ROWS, IMPORT_TEMPLATE_FILE_NAME, importTemplateText } from "./importTemplate.js";

/*
 * 分析者モードの「選挙情報の更新」画面（ローカル専用）。入口は3つ:
 *   新しい選挙を登録する / 登録済みの選挙を編集する / ファイルから一括登録する
 * どの入口でも、同じフォームと、ローカルの更新用API（npm run election-admin）の検査・保存を使う。
 * 選挙IDと候補者IDは自動で付け、登録済みのIDは変えない。この画面は何も承認しない
 * （入力した値と出典は「手入力・未承認・利用条件 未確認」として保存される）。
 */

type Mode = "new" | "edit" | "file";

type Notice = Readonly<{ detail?: string; lines: readonly string[]; title: string; tone: "error" | "info" }>;

const INPUT_CLASS =
  "min-h-11 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink focus:border-primary focus:outline-none";
const LABEL_CLASS = "text-sm font-bold text-ink-soft";
const ENTRANCE_CLASS =
  "flex min-h-11 flex-col items-start gap-1 rounded-[var(--radius-card)] border border-line bg-white p-4 text-left shadow-[var(--shadow-card)] transition hover:border-primary/60 aria-pressed:border-primary aria-pressed:ring-2 aria-pressed:ring-primary/30";

const DISCARD_MESSAGE = "保存していない入力があります。入力を破棄して進みますか？";
const IMPORT_REPLACE_MESSAGE = "保存していない入力があります。ファイルの内容で置き換えますか？";

const SOURCE_TYPE_LABELS: Readonly<Record<string, string>> = {
  ...Object.fromEntries(SOURCE_TYPE_OPTIONS),
  "ocr-derivative": "OCRの派生資料",
};
const ROLE_LABELS: Readonly<Record<string, string>> = { ...Object.fromEntries(ROLE_OPTIONS), BULLETIN: "選挙公報" };
const USAGE_LABELS: Readonly<Record<string, string>> = {
  CONFIRMED: "利用条件 確認済み",
  UNKNOWN: "利用条件 未確認",
  RESTRICTED: "利用条件 制限あり",
};
const CHANGE_LABELS: Readonly<Record<string, string>> = {
  CREATED: "新しく登録します",
  UPDATED: "変更します",
  UNCHANGED: "変更はありません",
};

function reviewLabel(value: Pick<AdminDisplayedValue, "blockedBy" | "reviewStatus">): string {
  if (value.reviewStatus === "APPROVED") {
    return "承認済み";
  }
  if (value.reviewStatus === "REJECTED") {
    return "却下";
  }
  if (value.blockedBy === "USAGE_NOT_CONFIRMED") {
    return "未承認（利用条件の確認待ち）";
  }
  return value.blockedBy === "NOT_ADOPTED" ? "未承認（採用前の資料）" : "未承認";
}

function readFileBytes(file: File): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(new Uint8Array(reader.result instanceof ArrayBuffer ? reader.result : new ArrayBuffer(0)));
    };
    reader.onerror = () => {
      reject(new Error("read failed"));
    };
    reader.readAsArrayBuffer(file);
  });
}

function downloadTemplateFile(): void {
  const url = URL.createObjectURL(new Blob([importTemplateText()], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = IMPORT_TEMPLATE_FILE_NAME;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/* ---------- Small parts ---------- */

function Field({ children, label }: Readonly<{ children: (id: string) => ReactNode; label: string }>) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1">
      <label className={LABEL_CLASS} htmlFor={id}>
        {label}
      </label>
      {children(id)}
    </div>
  );
}

function SourceSelect({
  label,
  onChange,
  sources,
  value,
}: Readonly<{ label: string; onChange: (sourceId: string) => void; sources: readonly AdminSource[]; value: string }>) {
  return (
    <select aria-label={`${label}の出典`} className={INPUT_CLASS} onChange={(event) => onChange(event.target.value)} value={value}>
      <option value="">出典を選ぶ</option>
      {sources.map((source, index) => (
        <option key={source.sourceId} value={source.sourceId}>
          {source.title.trim() === "" ? `出典${index + 1}（資料名が未入力）` : source.title}
        </option>
      ))}
    </select>
  );
}

/** 1つの値: 項目名、入力欄（いま確認画面に出ている値）、出典 */
function ValueRow({
  cell,
  field,
  hint,
  label,
  onSource,
  onValue,
  sources,
}: Readonly<{
  cell: ValueCell;
  field: FieldDefinition;
  hint: string | undefined;
  label: string;
  onSource: (sourceId: string) => void;
  onValue: (value: string) => void;
  sources: readonly AdminSource[];
}>) {
  const id = useId();
  return (
    <div className="grid gap-2 py-3 sm:grid-cols-[12rem_1fr_15rem] sm:items-start" data-value-kind={field.kind}>
      <label className={`${LABEL_CLASS} sm:pt-3`} htmlFor={id}>
        {label}
        {field.unit === undefined ? "" : `（${field.unit}）`}
      </label>
      <div className="flex flex-col gap-1">
        <input
          className={INPUT_CLASS}
          id={id}
          inputMode={field.type === "date" ? undefined : "decimal"}
          onChange={(event) => onValue(event.target.value)}
          type={field.type === "date" ? "date" : "text"}
          value={cell.value}
        />
        {hint === undefined ? null : <span className="text-xs text-ink-soft">{hint}</span>}
      </div>
      <SourceSelect label={label} onChange={onSource} sources={sources} value={cell.sourceId} />
    </div>
  );
}

function IssueList({ issues, title }: Readonly<{ issues: readonly AdminIssue[]; title: string }>) {
  return (
    <StatusPanel className="" statusCode="no-data" title={title}>
      <ul className="list-disc space-y-1 pl-5" data-admin-issues="true" role="list">
        {issues.map((issue, index) => (
          <li className="break-words" key={`${issue.path}-${index}`}>
            {issue.message}
          </li>
        ))}
      </ul>
    </StatusPanel>
  );
}

/** ファイルの問題: 場所・内容・直し方 */
function ImportIssueList({ issues }: Readonly<{ issues: readonly ImportIssue[] }>) {
  return (
    <StatusPanel className="" statusCode="no-data" title="ファイルを取り込めませんでした（入力中の内容は変えていません）">
      <ul className="list-disc space-y-2 pl-5" data-import-issues="true" role="list">
        {issues.map((issue, index) => (
          <li className="break-words" key={`${issue.place}-${index}`}>
            <span className="font-bold">{issue.place}</span>：{issue.problem}
            <span className="block text-sm">直し方：{issue.fix}</span>
          </li>
        ))}
      </ul>
    </StatusPanel>
  );
}

/** 確認画面に出る内容: 値ごとの情報のもと（手入力か公式資料か）、承認の状況、利用条件 */
function SummaryView({ summary }: Readonly<{ summary: AdminSummary }>) {
  const candidateName = (candidateId: string | null) =>
    candidateId === null ? "" : `（${summary.candidates.find((candidate) => candidate.candidateId === candidateId)?.name ?? "候補者"}）`;
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-ink">
        <span className="font-bold">{summary.election.name}</span>（投票日 {summary.election.electionDate}）／ 値{" "}
        {summary.counts.facts} 件のうち承認済み {summary.counts.approvedFacts} 件・未承認 {summary.counts.pendingFacts} 件
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[40rem] text-left text-sm" data-admin-summary="true">
          <thead className="text-ink-soft">
            <tr>
              <th className="py-2 pr-3">項目</th>
              <th className="py-2 pr-3">画面に出る値</th>
              <th className="py-2 pr-3">情報のもと</th>
              <th className="py-2">確認の状況</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {summary.displayed.map((value) => (
              <tr data-kind={value.kind} data-origin={value.origin} key={`${value.kind}-${value.candidateId ?? ""}`}>
                <td className="py-2 pr-3 font-bold">
                  {KIND_LABELS[value.kind] ?? value.kind}
                  {candidateName(value.candidateId)}
                </td>
                <td className="py-2 pr-3">{value.valueText}</td>
                <td className="py-2 pr-3">
                  {value.origin === "MANUAL" ? <Badge tone="primary">手入力</Badge> : <Badge>公式資料</Badge>}{" "}
                  {value.sourceTitle ?? "出典なし"}
                </td>
                <td className="py-2">
                  <div className="flex flex-wrap gap-1">
                    <Badge>{reviewLabel(value)}</Badge>
                    {value.usageStatus === null ? null : <Badge>{USAGE_LABELS[value.usageStatus]}</Badge>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div>
        <h3 className="text-base font-bold text-primary-dark">資料と出典（{summary.materials.length}件）</h3>
        <ul className="mt-2 flex flex-col gap-2" role="list">
          {summary.materials.map((material) => (
            <li className="rounded-lg border border-line bg-white p-3 text-sm" key={material.sourceId}>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold">{material.title}</span>
                {material.origin === "MANUAL" ? <Badge tone="primary">手入力の出典</Badge> : <Badge>公式資料</Badge>}
                <Badge>{USAGE_LABELS[material.usageStatus]}</Badge>
                <Badge>{material.adoptionDecision === "ADOPTED" ? "正式採用" : "採用前"}</Badge>
              </div>
              <p className="mt-1 text-ink-soft">
                {SOURCE_TYPE_LABELS[material.sourceType] ?? material.sourceType}・{ROLE_LABELS[material.role] ?? material.role}・
                {material.issuer}・公表日 {material.publishedAt}
              </p>
              <p className="break-all text-xs text-ink-soft">{material.officialUrl}</p>
            </li>
          ))}
        </ul>
      </div>
      {summary.findings.length === 0 ? null : (
        <IssueList
          issues={summary.findings.map((finding) => ({ message: finding.message, path: finding.code }))}
          title="気をつける点"
        />
      )}
    </div>
  );
}

/* ---------- The page ---------- */

export type ElectionAdminViewProps = Readonly<{
  client: ElectionAdminClient;
  /** 未保存の入力を捨てる前の確認（テストでは差し替える） */
  confirmDiscard?: (message: string) => boolean;
  /** 記入例のファイルのダウンロード（テストでは差し替える） */
  downloadTemplate?: () => void;
}>;

export function ElectionAdminView({
  client,
  confirmDiscard = (message) => window.confirm(message),
  downloadTemplate = downloadTemplateFile,
}: ElectionAdminViewProps) {
  const [state, setState] = useState<AdminState | null>(null);
  const [mode, setMode] = useState<Mode | null>(null);
  const [elections, setElections] = useState<readonly AdminElection[]>([]);
  const [manual, setManual] = useState<readonly AdminManualElection[]>([]);
  const [target, setTarget] = useState("");
  const [form, setForm] = useState<ElectionForm | null>(null);
  const [baseline, setBaseline] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [importIssues, setImportIssues] = useState<readonly ImportIssue[] | null>(null);
  const [importNotes, setImportNotes] = useState<readonly string[]>([]);
  const [imported, setImported] = useState<readonly string[]>([]);
  const [preview, setPreview] = useState<Readonly<{ draft: string; result: AdminPreview }> | null>(null);
  const [saved, setSaved] = useState<AdminSaveOutcome | null>(null);

  const reserved = useMemo(
    () => new Set((state?.trackedElections ?? []).map((election) => election.electionId)),
    [state],
  );
  const draft = useMemo(
    () => (form === null ? null : buildDraft(form, elections, manual, reserved)),
    [elections, form, manual, reserved],
  );
  const draftJson = draft === null ? "" : JSON.stringify(draft);
  const dirty = form !== null && draftJson !== baseline;
  const canSave = !busy && draft !== null && preview !== null && preview.result.valid && preview.draft === draftJson;

  function errorNotice(result: Readonly<{ detail?: string; issues: readonly AdminIssue[]; message: string }>): Notice {
    return {
      ...(result.detail === undefined ? {} : { detail: result.detail }),
      lines: result.issues.map((issue) => issue.message),
      title: result.message,
      tone: "error",
    };
  }

  /** フォームを置き換え、その時点の内容を「保存していない入力なし」の基準にする */
  function show(
    next: ElectionForm | null,
    lists: Readonly<{ elections: readonly AdminElection[]; manual: readonly AdminManualElection[]; reserved: ReadonlySet<string> }>,
  ) {
    setForm(next);
    setBaseline(next === null ? "" : JSON.stringify(buildDraft(next, lists.elections, lists.manual, lists.reserved)));
    setPreview(null);
  }

  function mayLeave(): boolean {
    return !dirty || confirmDiscard(DISCARD_MESSAGE);
  }

  async function loadState(): Promise<AdminState | null> {
    setBusy(true);
    const result = await client.loadState();
    setBusy(false);
    if (!result.ok) {
      setNotice(errorNotice(result));
      return null;
    }
    setState(result.data);
    setElections(result.data.localElections);
    setManual(result.data.manual);
    return result.data;
  }

  function listsOf(loaded: AdminState) {
    return {
      elections: loaded.localElections,
      manual: loaded.manual,
      reserved: new Set(loaded.trackedElections.map((election) => election.electionId)),
    };
  }

  async function enter(next: Mode) {
    if (!mayLeave()) {
      return;
    }
    const loaded = await loadState();
    if (loaded === null) {
      return;
    }
    setMode(next);
    setNotice(null);
    setSaved(null);
    setImportIssues(null);
    setImportNotes([]);
    setImported([]);
    const lists = listsOf(loaded);
    if (next === "new") {
      setTarget("");
      show(newElectionForm(), lists);
      return;
    }
    if (next === "edit") {
      const first = loaded.localElections[0];
      setTarget(first?.electionId ?? "");
      show(first === undefined ? null : formOf(first, loaded.manual.find((block) => block.electionId === first.electionId)), lists);
      if (first === undefined) {
        setNotice({ lines: [], title: "登録済みの選挙はありません。「新しい選挙を登録する」か「ファイルから一括登録する」から登録してください。", tone: "info" });
      }
      return;
    }
    setTarget("");
    show(null, lists);
  }

  /** 編集する選挙を選ぶ。編集では未保存の入力を確認してから捨て、一括登録では入力をほかの選挙に移る前に預かる */
  function selectElection(electionId: string) {
    let nextElections = elections;
    let nextManual = manual;
    if (mode === "file" && form !== null) {
      const parts = partsOf(form, reserved);
      nextElections = elections.map((election) =>
        election.electionId === parts.election.electionId ? (parts.election as AdminElection) : election,
      );
      nextManual = [...manual.filter((block) => block.electionId !== parts.election.electionId), parts.manual];
      setElections(nextElections);
      setManual(nextManual);
    } else if (!mayLeave()) {
      return;
    }
    const election = nextElections.find((entry) => entry.electionId === electionId);
    if (election === undefined) {
      return;
    }
    setTarget(electionId);
    const nextForm = formOf(election, nextManual.find((block) => block.electionId === electionId));
    if (mode === "file") {
      setForm(nextForm);
      setPreview(null);
    } else {
      show(nextForm, { elections: nextElections, manual: nextManual, reserved });
    }
  }

  async function runPreviewWith(nextDraft: NonNullable<typeof draft>) {
    setBusy(true);
    setSaved(null);
    const result = await client.preview(nextDraft);
    setBusy(false);
    if (!result.ok) {
      setPreview(null);
      setNotice(errorNotice(result));
      return;
    }
    setNotice(null);
    setPreview({ draft: JSON.stringify(nextDraft), result: result.data });
  }

  async function runSave() {
    if (draft === null) {
      return;
    }
    setBusy(true);
    const result = await client.save(draft);
    setBusy(false);
    if (!result.ok) {
      setNotice(errorNotice(result));
      return;
    }
    const savedId = draft.targetElectionId;
    const loaded = await loadState();
    if (loaded === null) {
      return;
    }
    const election = loaded.localElections.find((entry) => entry.electionId === savedId);
    setMode("edit");
    setTarget(savedId);
    setImported([]);
    setImportNotes([]);
    setImportIssues(null);
    show(election === undefined ? null : formOf(election, loaded.manual.find((block) => block.electionId === savedId)), listsOf(loaded));
    setNotice(null);
    setSaved(result.data);
  }

  async function importFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) {
      return;
    }
    setImportIssues(null);
    setImportNotes([]);
    let bytes: Uint8Array;
    try {
      bytes = await readFileBytes(file);
    } catch {
      setImportIssues([{ fix: "ファイルを選び直してください。", place: "ファイル全体", problem: "ファイルを読み込めませんでした。" }]);
      return;
    }
    const decoded = decodeImportBytes(bytes);
    if (!decoded.ok) {
      setImportIssues(decoded.issues);
      return;
    }
    const result = parseImportText(decoded.text, { elections, manual, reservedElectionIds: reserved });
    if (!result.ok) {
      setImportIssues(result.issues);
      return;
    }
    if (dirty && !confirmDiscard(IMPORT_REPLACE_MESSAGE)) {
      return;
    }
    const ids = result.elections.map((entry) => entry.election.electionId);
    const replaced = new Set(result.elections.filter((entry) => entry.manual !== null).map((entry) => entry.election.electionId));
    const nextElections = [
      ...elections.filter((election) => !ids.includes(election.electionId)),
      ...result.elections.map((entry) => entry.election),
    ];
    const nextManual = [
      ...manual.filter((block) => !replaced.has(block.electionId)),
      ...result.elections.flatMap((entry) => (entry.manual === null ? [] : [entry.manual])),
    ];
    const first = result.elections[0];
    if (first === undefined) {
      return;
    }
    const nextForm = formOf(first.election, nextManual.find((block) => block.electionId === first.election.electionId));
    setElections(nextElections);
    setManual(nextManual);
    setImported(ids);
    setTarget(first.election.electionId);
    setImportNotes(result.notes);
    setForm(nextForm);
    // 取り込んだ内容は、まだ保存していない
    setBaseline("");
    setPreview(null);
    // 既存のAPIの検査で、保存の前に直す点をすぐに知らせる
    await runPreviewWith(buildDraft(nextForm, nextElections, nextManual, reserved));
  }

  const update = (patch: Partial<ElectionForm>) => setForm((current) => (current === null ? current : { ...current, ...patch }));
  const setCell = (key: string, patch: Partial<ValueCell>) =>
    setForm((current) => {
      if (current === null) {
        return current;
      }
      const cell = { ...(current.values[key] ?? EMPTY_CELL), ...patch };
      // 値を入れて出典が未選択なら、1件目の出典を選ぶ（出典のない値は保存できないため）
      const sourceId = cell.sourceId === "" && cell.value.trim() !== "" ? (current.sources[0]?.sourceId ?? "") : cell.sourceId;
      return { ...current, values: { ...current.values, [key]: { ...cell, sourceId } } };
    });
  const setCandidate = (key: number, patch: Partial<CandidateRow>) =>
    setForm((current) =>
      current === null ? current : { ...current, candidates: current.candidates.map((row) => (row.key === key ? { ...row, ...patch } : row)) },
    );
  const setSource = (sourceId: string, patch: Partial<AdminSource>) =>
    setForm((current) =>
      current === null
        ? current
        : { ...current, sources: current.sources.map((source) => (source.sourceId === sourceId ? { ...source, ...patch } : source)) },
    );

  const current = state?.current ?? null;
  const currentOf = (kind: string, candidateId: string | null) => {
    if (current === null || form === null || form.autoId || current.election.electionId !== form.electionId) {
      return undefined;
    }
    const value = current.displayed.find((entry) => entry.kind === kind && entry.candidateId === candidateId);
    return value === undefined
      ? undefined
      : `いま確認画面に出ている値: ${value.valueText}（${value.origin === "MANUAL" ? "手入力" : "公式資料"}・${reviewLabel(value)}）`;
  };

  function valueRow(field: FieldDefinition, key: string, candidateId: string | null, label = field.label) {
    if (form === null) {
      return null;
    }
    return (
      <ValueRow
        cell={form.values[key] ?? EMPTY_CELL}
        field={field}
        hint={currentOf(field.kind, candidateId)}
        key={key}
        label={label}
        onSource={(sourceId) => setCell(key, { sourceId })}
        onValue={(value) => setCell(key, { value })}
        sources={form.sources}
      />
    );
  }

  function openCheck(event: MouseEvent<HTMLAnchorElement>) {
    if (!mayLeave()) {
      event.preventDefault();
    }
  }

  const checkLink = (
    <AppLink className={SECONDARY_LINK_CLASS} onClick={openCheck} to="/analyst/local-check">
      確認画面を開く
    </AppLink>
  );

  const entrances: readonly (readonly [Mode, string, string, typeof CalendarDays])[] = [
    ["new", "新しい選挙を登録する", "選挙名・投票日・候補者などを入力します。識別番号は自動で付けます。", CalendarDays],
    ["edit", "登録済みの選挙を編集する", "保存済みの選挙を選んで、内容を直します。", ClipboardCheck],
    ["file", "ファイルから一括登録する", "記入例のファイルに書いた選挙情報を、まとめて取り込みます。", FileText],
  ];

  return (
    <div className="flex flex-col gap-5">
      <PageIntro
        description="選挙の日程・候補者・投票結果を登録し、直します。保存した内容は、この端末の確認画面にだけ表示され、公開版には表示されません。"
        eyebrow="ローカル分析"
        title="選挙情報の更新"
      />

      <NoticeBar>
        この画面で登録した値は「手入力」として扱われ、未承認のまま保存されます。公式資料から読み取った値とは区別して表示されます。
      </NoticeBar>

      <div className="grid gap-3 md:grid-cols-3" role="group" aria-label="操作を選ぶ">
        {entrances.map(([value, title, description, Icon]) => (
          <button
            aria-pressed={mode === value}
            className={ENTRANCE_CLASS}
            disabled={busy}
            key={value}
            onClick={() => void enter(value)}
            type="button"
          >
            <span className="flex items-center gap-2 font-bold text-primary-dark">
              <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
              {title}
            </span>
            <span className="text-sm text-ink-soft">{description}</span>
          </button>
        ))}
      </div>
      <div>{checkLink}</div>

      {notice === null ? null : notice.tone === "error" && notice.lines.length > 0 ? (
        <IssueList issues={notice.lines.map((message, index) => ({ message, path: String(index) }))} title={notice.title} />
      ) : (
        <StatusPanel className="" statusCode="no-data" title={notice.title}>
          <p>{notice.tone === "error" ? "入力中の内容は画面に残っています。" : "ほかの入口から操作を選んでください。"}</p>
        </StatusPanel>
      )}

      {mode === "edit" && elections.length > 0 ? (
        <SectionCard icon={ClipboardCheck} title="編集する選挙">
          <Field label="選挙を選ぶ">
            {(id) => (
              <select className={INPUT_CLASS} id={id} onChange={(event) => selectElection(event.target.value)} value={target}>
                {elections.map((election) => (
                  <option key={election.electionId} value={election.electionId}>
                    {election.name}（投票日 {election.electionDate}）
                  </option>
                ))}
              </select>
            )}
          </Field>
          <p className="mt-2 text-xs text-ink-soft">
            現在の選挙（{state?.trackedElections.map((election) => election.name).join("、")}）は、この画面では変更できません。
          </p>
        </SectionCard>
      ) : null}

      {mode === "file" ? (
        <SectionCard icon={FileText} title="ファイルから一括登録する">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-ink">
            <li>記入例のファイルをダウンロードし、選挙の情報に書き換えます（文字コードはUTF-8のまま保存します）。</li>
            <li>「ファイルを選ぶ」で取り込みます。取り込む前にファイル全体を確かめ、問題があれば場所と直し方を表示します。</li>
            <li>取り込んだ内容は下のフォームに入ります。足りない項目は、そのまま画面で入力できます。</li>
          </ol>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button className={SECONDARY_BUTTON_CLASS} onClick={downloadTemplate} type="button">
              記入例のファイルをダウンロード
            </button>
            <label className={`${SECONDARY_BUTTON_CLASS} cursor-pointer`}>
              ファイルを選ぶ
              <input accept="application/json,.json" className="sr-only" onChange={(event) => void importFile(event)} type="file" />
            </label>
          </div>
          <details className="mt-3 text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold text-primary">ファイルの書き方（項目の一覧）</summary>
            <p className="mt-1 text-ink-soft">
              「必須」はファイルに必ず書く項目、「保存に必要」はファイルになければ画面で入力する項目、「任意」は書かなくてもよい項目です。
              以前の形式（schemaVersion と elections だけのファイル）も取り込めます。
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="w-full min-w-[40rem] text-left" data-import-format="true">
                <thead className="text-ink-soft">
                  <tr>
                    <th className="py-1 pr-3">項目名</th>
                    <th className="py-1 pr-3">内容</th>
                    <th className="py-1 pr-3">区分</th>
                    <th className="py-1">書き方</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {IMPORT_FORMAT_ROWS.map((row) => (
                    <tr key={row.key}>
                      <td className="py-1 pr-3 font-mono text-xs">{row.key}</td>
                      <td className="py-1 pr-3">{row.label}</td>
                      <td className="py-1 pr-3">{row.need}</td>
                      <td className="break-words py-1">{row.how}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
          {importIssues === null ? null : (
            <div className="mt-3">
              <ImportIssueList issues={importIssues} />
            </div>
          )}
          {importNotes.length === 0 ? null : (
            <div className="mt-3" data-import-notes="true">
              <StatusPanel className="" statusCode="no-data" title="ファイルを取り込みました（まだ保存していません）">
                <ul className="list-disc space-y-1 pl-5" role="list">
                  {importNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </StatusPanel>
            </div>
          )}
          {imported.length > 1 ? (
            <div className="mt-3">
              <Field label="取り込んだ選挙（選ぶと、その選挙のフォームに切り替わります）">
                {(id) => (
                  <select className={INPUT_CLASS} id={id} onChange={(event) => selectElection(event.target.value)} value={target}>
                    {elections
                      .filter((election) => imported.includes(election.electionId))
                      .map((election) => (
                        <option key={election.electionId} value={election.electionId}>
                          {election.name}（投票日 {election.electionDate}）
                        </option>
                      ))}
                  </select>
                )}
              </Field>
            </div>
          ) : null}
        </SectionCard>
      ) : null}

      {form === null ? null : (
        <>
          <SectionCard icon={CalendarDays} title="基本情報と日程">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="選挙名（必須）">
                {(id) => <input className={INPUT_CLASS} id={id} onChange={(event) => update({ name: event.target.value })} value={form.name} />}
              </Field>
              <Field label="投票日（必須）">
                {(id) => (
                  <input className={INPUT_CLASS} id={id} onChange={(event) => update({ electionDate: event.target.value })} type="date" value={form.electionDate} />
                )}
              </Field>
              <Field label="選挙の状態（必須）">
                {(id) => (
                  <select
                    className={INPUT_CLASS}
                    id={id}
                    onChange={(event) => update({ status: event.target.value === "PLANNED" ? "PLANNED" : event.target.value === "PAST" ? "PAST" : "" })}
                    value={form.status}
                  >
                    <option value="">選んでください</option>
                    {STATUS_OPTIONS.map(([value, label]) => (
                      <option key={value} value={value}>
                        {label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="投票日の出典（任意）">
                {(id) => (
                  <select
                    className={INPUT_CLASS}
                    id={id}
                    onChange={(event) => setCell("election-date", { sourceId: event.target.value, value: "" })}
                    value={form.values["election-date"]?.sourceId ?? ""}
                  >
                    <option value="">出典を選ばない</option>
                    {form.sources.map((source, index) => (
                      <option key={source.sourceId} value={source.sourceId}>
                        {source.title.trim() === "" ? `出典${index + 1}（資料名が未入力）` : source.title}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <div className="mt-2 divide-y divide-line">{SCHEDULE_FIELDS.map((field) => valueRow(field, field.kind, null, `${field.label}（任意）`))}</div>
          </SectionCard>

          <SectionCard icon={Users} title="候補者">
            <div className="flex flex-col gap-4">
              {form.candidates.map((row, index) => (
                <div className="rounded-lg border border-line p-3" data-candidate-row={row.key} key={row.key}>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label={`候補者${index + 1}の氏名（必須）`}>
                      {(id) => (
                        <input className={INPUT_CLASS} id={id} onChange={(event) => setCandidate(row.key, { name: event.target.value })} value={row.name} />
                      )}
                    </Field>
                    <Field label="資料に書かれている氏名の書き方（任意。複数は「、」で区切る）">
                      {(id) => (
                        <input
                          className={INPUT_CLASS}
                          id={id}
                          onChange={(event) => setCandidate(row.key, { nameForms: event.target.value })}
                          placeholder="空欄なら氏名と同じ"
                          value={row.nameForms}
                        />
                      )}
                    </Field>
                  </div>
                  {valueRow(VOTES_FIELD, votesKey(row), row.candidateId, `候補者${index + 1}の得票数（任意）`)}
                  <button
                    className={TEXT_BUTTON_CLASS}
                    disabled={form.candidates.length <= 1}
                    onClick={() => {
                      const values = { ...form.values };
                      delete values[votesKey(row)];
                      update({ candidates: form.candidates.filter((candidate) => candidate.key !== row.key), values });
                    }}
                    type="button"
                  >
                    この候補者を外す
                  </button>
                </div>
              ))}
            </div>
            <button
              className={`${SECONDARY_BUTTON_CLASS} mt-3`}
              onClick={() =>
                update({
                  candidates: [
                    ...form.candidates,
                    {
                      candidateId: nextCandidateId([...form.candidates.map((row) => row.candidateId), ...form.knownCandidateIds]),
                      key: Math.max(0, ...form.candidates.map((row) => row.key)) + 1,
                      name: "",
                      nameForms: "",
                    },
                  ],
                })
              }
              type="button"
            >
              候補者を追加する
            </button>
          </SectionCard>

          <SectionCard icon={Eye} title="投票情報（任意）">
            <p className="text-sm text-ink-soft">空欄の項目は保存しません。公式資料から読み取った値があれば、確認画面にはそちらが出ます。</p>
            <div className="mt-2 divide-y divide-line">{VOTING_FIELDS.map((field) => valueRow(field, field.kind, null))}</div>
          </SectionCard>

          <SectionCard icon={BookOpen} title="出典（資料名・URL・資料種別）">
            <p className="text-sm text-ink-soft">値を登録するときは、出典が1件以上必要です（値ごとに、どの出典の値かを選びます）。</p>
            <div className="mt-3 flex flex-col gap-4">
              {form.sources.map((source, index) => (
                <div className="rounded-lg border border-line p-3" data-source-row={index + 1} key={source.sourceId}>
                  <p className="text-xs font-bold text-ink-soft">出典{index + 1}</p>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    <Field label="資料名（必須）">
                      {(id) => <input className={INPUT_CLASS} id={id} onChange={(event) => setSource(source.sourceId, { title: event.target.value })} value={source.title} />}
                    </Field>
                    <Field label="発行元（必須）">
                      {(id) => <input className={INPUT_CLASS} id={id} onChange={(event) => setSource(source.sourceId, { issuer: event.target.value })} value={source.issuer} />}
                    </Field>
                    <Field label="出典のURL（必須。https:// で始まるもの）">
                      {(id) => (
                        <input className={INPUT_CLASS} id={id} inputMode="url" onChange={(event) => setSource(source.sourceId, { officialUrl: event.target.value })} value={source.officialUrl} />
                      )}
                    </Field>
                    <Field label="公表日（必須）">
                      {(id) => (
                        <input className={INPUT_CLASS} id={id} onChange={(event) => setSource(source.sourceId, { publishedAt: event.target.value })} type="date" value={source.publishedAt} />
                      )}
                    </Field>
                    <Field label="資料種別（必須）">
                      {(id) => (
                        <select className={INPUT_CLASS} id={id} onChange={(event) => setSource(source.sourceId, { sourceType: event.target.value })} value={source.sourceType}>
                          <option value="">選んでください</option>
                          {SOURCE_TYPE_OPTIONS.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                    <Field label="資料の内容（必須）">
                      {(id) => (
                        <select className={INPUT_CLASS} id={id} onChange={(event) => setSource(source.sourceId, { role: event.target.value })} value={source.role}>
                          <option value="">選んでください</option>
                          {ROLE_OPTIONS.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      )}
                    </Field>
                  </div>
                  <button
                    className={TEXT_BUTTON_CLASS}
                    onClick={() =>
                      update({
                        sources: form.sources.filter((entry) => entry.sourceId !== source.sourceId),
                        values: Object.fromEntries(
                          Object.entries(form.values).map(([key, cell]) => [key, cell.sourceId === source.sourceId ? { ...cell, sourceId: "" } : cell]),
                        ),
                      })
                    }
                    type="button"
                  >
                    この出典を外す
                  </button>
                </div>
              ))}
            </div>
            <button className={`${SECONDARY_BUTTON_CLASS} mt-3`} onClick={() => update({ sources: [...form.sources, emptySource(form.sources)] })} type="button">
              出典を追加する
            </button>
          </SectionCard>

          <SectionCard icon={ClipboardCheck} title="確認と保存">
            <p className="text-sm text-ink-soft">
              保存の前に、入力内容を確かめて、確認画面にどう出るかを表示します。保存すると、今の内容を控えとして残してから更新します。失敗したときは元の内容に戻します。
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button className={SECONDARY_BUTTON_CLASS} disabled={busy || draft === null} onClick={() => draft !== null && void runPreviewWith(draft)} type="button">
                入力内容を確かめる（まだ保存しません）
              </button>
              <button className={PRIMARY_BUTTON_CLASS} disabled={!canSave} onClick={() => void runSave()} type="button">
                保存する
              </button>
            </div>
            {preview !== null && preview.result.valid && preview.draft !== draftJson ? (
              <p className="mt-2 text-sm font-bold text-accent-dark">確かめたあとに入力が変わりました。もう一度「入力内容を確かめる」を押してください。</p>
            ) : null}
            {preview === null ? null : preview.result.valid ? (
              <div className="mt-4 flex flex-col gap-3" data-admin-preview="true">
                <h3 className="text-base font-bold text-primary-dark">保存するとこうなります（まだ保存していません）</h3>
                <ul className="list-disc pl-5 text-sm" role="list">
                  <li>選挙と候補者の登録内容: {CHANGE_LABELS[preview.result.changes.localRegistry]}</li>
                  <li>日程・投票情報・出典: {CHANGE_LABELS[preview.result.changes.manualEntries]}</li>
                  <li>
                    確認画面: 「{preview.result.changes.exportElection.to}」の内容を表示します
                    {preview.result.changes.exportElection.from !== null &&
                    preview.result.changes.exportElection.from !== preview.result.changes.exportElection.to
                      ? `（いまは「${preview.result.changes.exportElection.from}」を表示しています）`
                      : ""}
                  </li>
                </ul>
                <SummaryView summary={preview.result.summary} />
              </div>
            ) : (
              <div className="mt-4">
                <IssueList issues={preview.result.issues} title="直す点があります（このままでは保存できません）" />
              </div>
            )}
            {saved === null ? null : (
              <div className="mt-4" data-admin-saved="true">
                <StatusPanel className="" statusCode="no-data" title="保存しました">
                  <p>保存した内容は、確認画面に表示されています。</p>
                  <div className="mt-2">{checkLink}</div>
                </StatusPanel>
              </div>
            )}
          </SectionCard>
        </>
      )}

      {state === null ? null : (
        <SectionCard icon={Eye} title="いま確認画面に出ている内容">
          {current === null ? <p className="text-sm text-ink-soft">確認画面に表示する内容は、まだありません。</p> : <SummaryView summary={current} />}
        </SectionCard>
      )}

      <details className="text-sm text-ink-soft" data-technical-details="true">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold text-primary">詳しい情報（開発者向け）</summary>
        <dl className="mt-1 space-y-1 leading-6">
          <div>
            <dt className="inline font-bold">更新用の機能（ローカルAPI）：</dt>
            <dd className="inline">{ELECTION_ADMIN_API_ORIGIN}（npm.cmd run election-admin で起動。127.0.0.1 だけで待ち受け）</dd>
          </div>
          <div>
            <dt className="inline font-bold">保存先（Git管理外）：</dt>
            <dd className="inline">
              data/real/election/elections-local.json、manual-entries.json、export/election-real.json（LOCAL_REAL の表示データ）。控えは data/real/election/history/
            </dd>
          </div>
          {draft === null ? null : (
            <div>
              <dt className="inline font-bold">この選挙のID：</dt>
              <dd className="inline">
                {draft.targetElectionId}（候補者: {draft.elections.find((election) => election.electionId === draft.targetElectionId)?.candidates.map((candidate) => candidate.candidateId).join(", ")}）
              </dd>
            </div>
          )}
          {saved?.backup === undefined || saved.backup === null ? null : (
            <div>
              <dt className="inline font-bold">直前の保存の控え：</dt>
              <dd className="inline">{saved.backup}</dd>
            </div>
          )}
          {notice?.detail === undefined ? null : (
            <div>
              <dt className="inline font-bold">直前のエラーの詳細：</dt>
              <dd className="inline break-all">{notice.detail}</dd>
            </div>
          )}
        </dl>
      </details>
    </div>
  );
}

/** /analyst/election-admin の画面。更新用の機能に接続するのは、入口を選んだときだけ */
export function AnalystElectionAdminPage() {
  const client = useMemo(() => createElectionAdminClient(), []);
  return <ElectionAdminView client={client} />;
}
