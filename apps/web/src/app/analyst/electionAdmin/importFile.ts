import type { AdminElection, AdminEntry, AdminManualElection, AdminSource } from "./adminApi.js";
import {
  ROLE_OPTIONS,
  SCHEDULE_FIELDS,
  SOURCE_TYPE_OPTIONS,
  VOTES_FIELD,
  VOTING_FIELDS,
  generateElectionId,
  nextCandidateId,
  type FieldDefinition,
} from "./adminForm.js";

/*
 * 「ファイルから一括登録する」の取り込み。フォームに反映する前に、ファイル全体を検査する。
 * - 文字コード（UTF-8以外・文字化け）、JSONの書き方、項目名、型、必須項目を確かめる。
 * - 問題が1つでもあれば何も反映せず、場所・内容・直し方を返す（今のフォームはそのまま）。
 * - 値の範囲や重複などの細かな検査は、反映したあとに既存のAPIの検査（プレビュー）で行う。
 * - 何も承認しない。取り込んだ値は手入力の値と同じ扱い（未承認・利用条件 未確認）になる。
 * 形式は elections-local.json と互換（schemaVersion と elections だけでも取り込める）。
 */

export type ImportIssue = Readonly<{ fix: string; place: string; problem: string }>;

export type ImportedElection = Readonly<{
  election: AdminElection;
  /** null: 日程・投票情報・得票数・出典がファイルにない（保存済みのものをそのまま使う） */
  manual: Readonly<{ electionId: string; entries: readonly AdminEntry[]; sources: readonly AdminSource[] }> | null;
  /** 登録済みの選挙を更新する（新規登録ではない） */
  update: boolean;
}>;

export type ImportResult =
  | Readonly<{ elections: readonly ImportedElection[]; notes: readonly string[]; ok: true }>
  | Readonly<{ issues: readonly ImportIssue[]; ok: false }>;

export type ImportContext = Readonly<{
  /** 登録済みの選挙（画面で取り込んだ、まだ保存していない選挙を含む）。ファイルで更新できる */
  elections: readonly AdminElection[];
  manual: readonly AdminManualElection[];
  /** この画面では変更できない選挙のID（現在の選挙） */
  reservedElectionIds: ReadonlySet<string>;
}>;

const FILE = "ファイル全体";
const TEMPLATE_HINT = "テンプレートと見比べてください。";

/* ---------- 文字コード ---------- */

/** 文字化けでよく出る文字（UTF-8の日本語を Shift_JIS として読んだときなど）。通常の文章にはまず出てこない */
const MOJIBAKE_MARKERS = /[縺繧繝]/gu;

export function decodeImportBytes(
  bytes: Uint8Array,
): Readonly<{ ok: true; text: string }> | Readonly<{ issues: readonly ImportIssue[]; ok: false }> {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return {
      issues: [
        {
          fix: "テキストエディタでファイルを開き、文字コードを「UTF-8」にして保存し直してから、もう一度取り込んでください。",
          place: FILE,
          problem: "文字コードがUTF-8ではありません（Shift_JIS などで保存されている可能性があります）。",
        },
      ],
      ok: false,
    };
  }
  text = text.replace(/^\uFEFF/u, "");
  if (text.includes("\uFFFD") || (text.match(MOJIBAKE_MARKERS) ?? []).length >= 2) {
    return {
      issues: [
        {
          fix: "文字化けしていない元のファイルを、文字コード「UTF-8」で保存し直してから取り込んでください。",
          place: FILE,
          problem: "文字化けした文字（「�」や「縺」「繧」など）が含まれています。",
        },
      ],
      ok: false,
    };
  }
  return { ok: true, text };
}

/* ---------- 検査の道具 ---------- */

type JsonObject = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const TYPE_NAMES: Readonly<Record<string, string>> = {
  boolean: "true/false",
  number: "数値",
  object: "オブジェクト",
  string: "文字列",
};

function describeType(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "配列";
  }
  return TYPE_NAMES[typeof value] ?? typeof value;
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;

function isRealDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (match === null) {
    return false;
  }
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return date.toISOString().slice(0, 10) === value;
}

class Checker {
  readonly issues: ImportIssue[] = [];

  add(place: string, problem: string, fix: string): void {
    this.issues.push({ fix, place, problem });
  }

  /** オブジェクトであること、使える項目だけであることを確かめる（知らない項目は黙って捨てずに知らせる） */
  object(value: unknown, place: string, allowed: readonly string[], example: string): JsonObject | null {
    if (!isObject(value)) {
      this.add(place, `オブジェクト（{ }）ではなく、${describeType(value)}になっています。`, `${example} のように書いてください。`);
      return null;
    }
    const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
    if (unknown.length > 0) {
      this.add(
        place,
        `使えない項目 ${unknown.map((key) => `「${key}」`).join("")} があります。`,
        `項目名のつづりを確かめるか、その項目を消してください（使える項目: ${allowed.join(", ")}）。`,
      );
    }
    return value;
  }

  /** 文字の項目。required のときは空も認めない */
  text(owner: JsonObject, key: string, place: string, label: string, required: boolean, example: string): string | undefined {
    const value = owner[key];
    if (value === undefined) {
      if (required) {
        this.add(place, `必須の項目「${key}」（${label}）がありません。`, `"${key}": ${example} を書いてください。`);
      }
      return undefined;
    }
    if (typeof value !== "string") {
      this.add(place, `「${key}」（${label}）が${describeType(value)}になっています。`, `"${key}": ${example} のように、引用符で囲んだ文字で書いてください。`);
      return undefined;
    }
    if (required && value.trim() === "") {
      this.add(place, `「${key}」（${label}）が空です。`, `"${key}": ${example} のように書いてください。`);
      return undefined;
    }
    return value;
  }

  date(owner: JsonObject, key: string, place: string, label: string, required: boolean): string | undefined {
    const value = this.text(owner, key, place, label, required, '"2027-04-25"');
    if (value !== undefined && value !== "" && !isRealDate(value)) {
      this.add(place, `「${key}」（${label}）の日付「${value}」が正しくありません。`, '"2027-04-25" のように、実在する年-月-日で書いてください。');
      return undefined;
    }
    return value;
  }

  array(owner: JsonObject, key: string, place: string, label: string, required: boolean, example: string): readonly unknown[] | undefined {
    const value = owner[key];
    if (value === undefined) {
      if (required) {
        this.add(place, `必須の項目「${key}」（${label}）がありません。`, `"${key}": ${example} を書いてください。`);
      }
      return undefined;
    }
    if (!Array.isArray(value)) {
      this.add(place, `「${key}」（${label}）が配列（[ ]）ではなく、${describeType(value)}になっています。`, `"${key}": ${example} のように書いてください。`);
      return undefined;
    }
    return value;
  }
}

class JsonStop extends Error {
  constructor(readonly position: number) {
    super("json syntax");
  }
}

/** JSONの最初の誤りの位置（ブラウザごとに JSON.parse のメッセージが違うため、自分で探す）。見つからなければ -1 */
function findJsonErrorPosition(text: string): number {
  let index = 0;
  const stop = (): never => {
    throw new JsonStop(index);
  };
  const spaces = () => {
    while (index < text.length && " \t\n\r".includes(text[index] ?? "")) {
      index += 1;
    }
  };
  const string = () => {
    index += 1;
    while (index < text.length) {
      const char = text[index] ?? "";
      if (char === '"') {
        index += 1;
        return;
      }
      if (char < " ") {
        stop();
      }
      index += char === "\\" ? 2 : 1;
    }
    stop();
  };
  const value = (): void => {
    spaces();
    const char = text[index];
    if (char === "{" || char === "[") {
      const close = char === "{" ? "}" : "]";
      index += 1;
      spaces();
      if (text[index] === close) {
        index += 1;
        return;
      }
      for (;;) {
        if (close === "}") {
          spaces();
          if (text[index] !== '"') {
            stop();
          }
          string();
          spaces();
          if (text[index] !== ":") {
            stop();
          }
          index += 1;
        }
        value();
        spaces();
        if (text[index] === ",") {
          index += 1;
          continue;
        }
        if (text[index] === close) {
          index += 1;
          return;
        }
        stop();
      }
    }
    if (char === '"') {
      string();
      return;
    }
    const literal = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u.exec(text.slice(index));
    if (literal === null) {
      stop();
    } else {
      index += literal[0].length;
    }
  };
  try {
    value();
    spaces();
    if (index < text.length) {
      stop();
    }
    return -1;
  } catch (error) {
    return error instanceof JsonStop ? error.position : -1;
  }
}

/** JSONの書き方の誤りを、位置（行・文字）と直し方つきで知らせる */
function syntaxIssue(text: string): ImportIssue {
  const position = findJsonErrorPosition(text);
  let where = "";
  if (position >= 0) {
    const before = text.slice(0, position);
    const line = before.split("\n").length;
    const column = before.length - before.lastIndexOf("\n");
    where = `（${line}行目・${column}文字目のあたり）`;
  }
  return {
    fix: `カンマ「,」、かっこ「{ }」「[ ]」、引用符「"」の過不足や、最後の項目のあとの余分なカンマを確かめてください。${TEMPLATE_HINT}`,
    place: FILE,
    problem: `JSONの書き方に誤りがあります${where}。`,
  };
}

/* ---------- 値（数値・日付）と出典 ---------- */

type ValueItem = Readonly<{ sourceRef: string | undefined; value: string }>;

/** 値は `55.5` のように直接書くか、`{ "value": 55.5, "sourceId": "result" }` のように出典つきで書く */
function readValueItem(checker: Checker, raw: unknown, place: string, field: FieldDefinition): ValueItem | undefined {
  const label = `${field.label}（${field.fileKey}）`;
  const example = field.type === "date" ? '"2027-04-18"' : field.unit === "%" ? "55.5" : "12345";
  let value: unknown = raw;
  let sourceRef: string | undefined;
  if (isObject(raw)) {
    const item = checker.object(raw, `${place}の${label}`, ["value", "sourceId"], `{ "value": ${example}, "sourceId": "result" }`);
    if (item === null) {
      return undefined;
    }
    sourceRef = checker.text(item, "sourceId", `${place}の${label}`, "出典の名前", false, '"result"');
    value = item["value"];
    if (value === undefined) {
      checker.add(`${place}の${label}`, "「value」（値）がありません。", `"value": ${example} を書いてください。`);
      return undefined;
    }
  }
  if (field.type === "date") {
    if (typeof value !== "string" || !isRealDate(value)) {
      checker.add(place, `${label}が正しい日付ではありません。`, `${example} のように、実在する年-月-日を引用符で囲んで書いてください。`);
      return undefined;
    }
    return { sourceRef, value };
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    checker.add(place, `${label}が数値ではなく、${describeType(value)}になっています。`, `${example} のように、引用符で囲まずに数字だけで書いてください（「%」や「人」はつけません）。`);
    return undefined;
  }
  return { sourceRef, value: String(value) };
}

const SOURCE_KEYS = ["sourceId", "title", "issuer", "officialUrl", "sourceType", "role", "publishedAt"] as const;
const SOURCE_TYPE_VALUES = SOURCE_TYPE_OPTIONS.map(([value]) => value);
const ROLE_VALUES = ROLE_OPTIONS.map(([value]) => value);

/** 出典。足りない項目は空のまま取り込み、画面で補える（保存の前の検査で知らせる） */
function readSources(
  checker: Checker,
  raw: readonly unknown[],
  place: string,
): Readonly<{ byName: ReadonlyMap<string, string>; sources: readonly AdminSource[] }> {
  const sources: AdminSource[] = [];
  const byName = new Map<string, string>();
  if (raw.length > 20) {
    checker.add(place, `出典が${raw.length}件あります。`, "出典は1つの選挙につき20件までにしてください。");
  }
  raw.forEach((entry, index) => {
    const at = `${place}の出典${index + 1}件目`;
    const source = checker.object(entry, at, SOURCE_KEYS, '{ "title": "開票結果", "officialUrl": "https://…" }');
    if (source === null) {
      return;
    }
    const sourceId = `manual-${index + 1}`;
    const name = checker.text(source, "sourceId", at, "出典の名前", false, '"result"');
    if (name !== undefined) {
      if (byName.has(name)) {
        checker.add(at, `出典の名前「${name}」が、ほかの出典と同じです。`, "出典ごとに違う名前にしてください。");
      }
      byName.set(name, sourceId);
    }
    const sourceType = checker.text(source, "sourceType", at, "資料種別", false, '"official-result"') ?? "";
    if (sourceType !== "" && !SOURCE_TYPE_VALUES.includes(sourceType)) {
      checker.add(at, `資料種別「${sourceType}」は使えません。`, `次のどれかにしてください: ${SOURCE_TYPE_VALUES.join(", ")}`);
    }
    const role = checker.text(source, "role", at, "資料の内容", false, '"COUNT"') ?? "";
    if (role !== "" && !ROLE_VALUES.includes(role)) {
      checker.add(at, `資料の内容「${role}」は使えません。`, `次のどれかにしてください: ${ROLE_VALUES.join(", ")}`);
    }
    const officialUrl = checker.text(source, "officialUrl", at, "出典のURL", false, '"https://example.jp/result"') ?? "";
    if (officialUrl !== "" && !officialUrl.startsWith("https://")) {
      checker.add(at, `出典のURL「${officialUrl}」が https:// で始まっていません。`, "公式サイトの https:// で始まるURLを書いてください。");
    }
    sources.push({
      issuer: checker.text(source, "issuer", at, "発行元", false, '"架空市選挙管理委員会"') ?? "",
      officialUrl,
      publishedAt: checker.date(source, "publishedAt", at, "公表日", false) ?? "",
      role,
      sourceId,
      sourceType,
      title: checker.text(source, "title", at, "資料名", false, '"開票結果"') ?? "",
    });
  });
  return { byName, sources };
}

/* ---------- 選挙 ---------- */

const ELECTION_KEYS = ["electionId", "name", "electionDate", "status", "candidates", "sources", "schedule", "voting"] as const;
const CANDIDATE_KEYS = ["candidateId", "name", "nameForms", "votes"] as const;
const SCHEDULE_KEYS = ["electionDateSourceId", ...SCHEDULE_FIELDS.map((field) => field.fileKey)];
const VOTING_KEYS = VOTING_FIELDS.map((field) => field.fileKey);
const ELECTION_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/u;

export function parseImportText(text: string, context: ImportContext): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { issues: [syntaxIssue(text)], ok: false };
  }

  const checker = new Checker();
  const top = checker.object(data, FILE, ["schemaVersion", "elections"], '{ "schemaVersion": 1, "elections": [ … ] }');
  if (top === null) {
    return { issues: checker.issues, ok: false };
  }
  if (top["schemaVersion"] === undefined) {
    checker.add(FILE, "必須の項目「schemaVersion」（形式の版）がありません。", '"schemaVersion": 1 を書いてください。');
  } else if (top["schemaVersion"] !== 1) {
    checker.add(FILE, `「schemaVersion」が ${JSON.stringify(top["schemaVersion"])} になっています。`, '"schemaVersion": 1 にしてください。');
  }
  const rawElections = checker.array(top, "elections", FILE, "選挙の一覧", true, "[ { … } ]");
  if (rawElections !== undefined && (rawElections.length === 0 || rawElections.length > 50)) {
    checker.add(FILE, `選挙が${rawElections.length}件です。`, "選挙は1件から50件までにしてください。");
  }

  const reserved = context.reservedElectionIds;
  const takenIds = new Set<string>([...reserved, ...context.elections.map((election) => election.electionId)]);
  const usedInFile = new Set<string>();
  const elections: ImportedElection[] = [];
  const notes: string[] = [];

  (rawElections ?? []).forEach((rawElection, electionIndex) => {
    const nameHint = isObject(rawElection) && typeof rawElection["name"] === "string" ? `「${rawElection["name"]}」` : "";
    const place = `${electionIndex + 1}件目の選挙${nameHint}`;
    const election = checker.object(rawElection, place, ELECTION_KEYS, '{ "name": "架空市長選挙", "electionDate": "2027-04-25", … }');
    if (election === null) {
      return;
    }
    const name = checker.text(election, "name", place, "選挙名", true, '"架空市長選挙"');
    const electionDate = checker.date(election, "electionDate", place, "投票日", true);
    const status = checker.text(election, "status", place, "選挙の状態", true, '"PAST"');
    if (status === "CURRENT") {
      checker.add(place, "「status」に CURRENT（現在の選挙）は使えません。", '"PAST"（過去の選挙）か "PLANNED"（予定の選挙）にしてください。');
    } else if (status !== undefined && status !== "PAST" && status !== "PLANNED") {
      checker.add(place, `「status」（選挙の状態）の「${status}」は使えません。`, '"PAST"（過去の選挙）か "PLANNED"（予定の選挙）にしてください。');
    }

    // 選挙ID: 書いてあればその選挙（登録済みなら更新）。なければ、同じ選挙名と投票日の登録済みの選挙を更新するか、新しく付ける
    const givenId = checker.text(election, "electionId", place, "選挙ID", false, '"election-2027-04-25"');
    if (givenId !== undefined && !ELECTION_ID_PATTERN.test(givenId)) {
      checker.add(place, `選挙ID「${givenId}」に使えない文字があります。`, "半角の英数字とハイフンで64文字以内にするか、electionId を消してください（消すと自動で付けます）。");
    }
    if (givenId !== undefined && reserved.has(givenId)) {
      checker.add(place, `選挙ID「${givenId}」は、この画面では変更できない現在の選挙のIDです。`, "別のIDにするか、electionId を消してください（消すと自動で付けます）。");
    }
    const existing =
      givenId !== undefined
        ? context.elections.find((entry) => entry.electionId === givenId)
        : context.elections.find((entry) => entry.name === name && entry.electionDate === electionDate);
    const electionId = givenId ?? existing?.electionId ?? generateElectionId(electionDate ?? "", takenIds);
    if (usedInFile.has(electionId)) {
      checker.add(place, "ファイルの中に、同じ選挙が2回書かれています。", "1つの選挙は1回だけ書いてください（electionId や、選挙名と投票日の組み合わせを確かめてください）。");
    }
    usedInFile.add(electionId);
    takenIds.add(electionId);

    const sourcesRaw = checker.array(election, "sources", place, "出典", false, '[ { "title": "…", "officialUrl": "https://…" } ]');
    const { byName, sources } = readSources(checker, sourcesRaw ?? [], place);
    const firstSource = sources[0]?.sourceId ?? "";
    const sourceOf = (item: ValueItem, at: string): string => {
      if (item.sourceRef === undefined) {
        return firstSource;
      }
      const sourceId = byName.get(item.sourceRef);
      if (sourceId === undefined) {
        checker.add(at, `出典「${item.sourceRef}」が sources にありません。`, "sources に書いた出典の sourceId と同じ名前にしてください。");
        return "";
      }
      return sourceId;
    };
    const entries: AdminEntry[] = [];

    const schedule = election["schedule"] === undefined ? undefined : checker.object(election["schedule"], `${place}の日程（schedule）`, SCHEDULE_KEYS, '{ "announcementDate": "2027-04-18" }');
    if (schedule !== undefined && schedule !== null) {
      const dateSource = checker.text(schedule, "electionDateSourceId", `${place}の日程（schedule）`, "投票日の出典", false, '"schedule"');
      if (dateSource !== undefined) {
        entries.push({
          candidateId: null,
          kind: "election-date",
          note: null,
          sourceId: sourceOf({ sourceRef: dateSource, value: "" }, `${place}の日程（schedule）`),
          valueDate: electionDate ?? "",
          valueNumber: null,
        });
      }
      for (const field of SCHEDULE_FIELDS) {
        if (schedule[field.fileKey] !== undefined) {
          const item = readValueItem(checker, schedule[field.fileKey], `${place}の日程（schedule）`, field);
          if (item !== undefined) {
            entries.push({ candidateId: null, kind: field.kind, note: null, sourceId: sourceOf(item, place), valueDate: item.value, valueNumber: null });
          }
        }
      }
    }

    const voting = election["voting"] === undefined ? undefined : checker.object(election["voting"], `${place}の投票情報（voting）`, VOTING_KEYS, '{ "turnoutPercent": 55.5 }');
    if (voting !== undefined && voting !== null) {
      for (const field of VOTING_FIELDS) {
        if (voting[field.fileKey] !== undefined) {
          const item = readValueItem(checker, voting[field.fileKey], `${place}の投票情報（voting）`, field);
          if (item !== undefined) {
            entries.push({ candidateId: null, kind: field.kind, note: null, sourceId: sourceOf(item, place), valueDate: null, valueNumber: Number(item.value) });
          }
        }
      }
    }

    const rawCandidates = checker.array(election, "candidates", place, "候補者", true, '[ { "name": "見本 一郎" } ]');
    if (rawCandidates !== undefined && (rawCandidates.length === 0 || rawCandidates.length > 20)) {
      checker.add(place, `候補者が${rawCandidates.length}人です。`, "候補者は1人から20人までにしてください。");
    }
    const savedCandidates = existing?.candidates ?? [];
    const candidateIds = new Set<string>();
    const candidates: AdminElection["candidates"][number][] = [];
    const voteEntries: AdminEntry[] = [];
    (rawCandidates ?? []).forEach((rawCandidate, candidateIndex) => {
      const candidateHint = isObject(rawCandidate) && typeof rawCandidate["name"] === "string" ? `（${rawCandidate["name"]}）` : "";
      const at = `${place}の候補者${candidateIndex + 1}人目${candidateHint}`;
      const candidate = checker.object(rawCandidate, at, CANDIDATE_KEYS, '{ "name": "見本 一郎", "nameForms": ["見本 一郎"] }');
      if (candidate === null) {
        return;
      }
      const candidateName = checker.text(candidate, "name", at, "氏名", true, '"見本 一郎"');
      const rawForms = checker.array(candidate, "nameForms", at, "資料上の氏名の書き方", false, '["見本 一郎", "見本一郎"]');
      let nameForms: string[] = candidateName === undefined ? [] : [candidateName];
      if (rawForms !== undefined) {
        if (rawForms.length === 0 || rawForms.some((form) => typeof form !== "string" || form.trim() === "")) {
          checker.add(at, "「nameForms」（資料上の氏名の書き方）に、空の値か文字でない値があります。", '["見本 一郎", "見本一郎"] のように、1つ以上の文字を書くか、nameForms を消してください（消すと氏名を使います）。');
        } else {
          nameForms = rawForms as string[];
        }
      }
      // 候補者ID: 書いてあればそのまま。なければ、更新する選挙の同じ氏名の候補者のIDを引き継ぐか、新しく付ける
      const givenCandidateId = checker.text(candidate, "candidateId", at, "候補者ID", false, '"candidate-1"');
      const inherited = savedCandidates.find((entry) => entry.name === candidateName && !candidateIds.has(entry.candidateId));
      const candidateId =
        givenCandidateId ??
        inherited?.candidateId ??
        nextCandidateId([...candidateIds, ...savedCandidates.map((entry) => entry.candidateId)]);
      if (candidateIds.has(candidateId)) {
        checker.add(at, `候補者ID「${candidateId}」が、ほかの候補者と同じです。`, "候補者ごとに違うIDにするか、candidateId を消してください（消すと自動で付けます）。");
      }
      candidateIds.add(candidateId);
      candidates.push({ candidateId, name: candidateName ?? "", nameForms });
      if (candidate["votes"] !== undefined) {
        const item = readValueItem(checker, candidate["votes"], at, VOTES_FIELD);
        if (item !== undefined) {
          voteEntries.push({ candidateId, kind: "candidate-votes", note: null, sourceId: sourceOf(item, at), valueDate: null, valueNumber: Number(item.value) });
        }
      }
    });

    const hasValues = sourcesRaw !== undefined || schedule !== undefined || voting !== undefined || voteEntries.length > 0;
    const label = name ?? `${electionIndex + 1}件目の選挙`;
    if (existing !== undefined) {
      const saved = context.manual.find((block) => block.electionId === existing.electionId);
      if (hasValues) {
        notes.push(`${label}: 登録済みの選挙を、ファイルの内容で更新します（日程・投票情報・出典もファイルの内容で置き換えます）。`);
      } else {
        const lost = (saved?.entries ?? []).filter(
          (entry) => entry.kind === "candidate-votes" && !candidateIds.has(entry.candidateId ?? ""),
        ).length;
        notes.push(
          `${label}: 登録済みの選挙を、ファイルの内容で更新します（保存済みの日程・投票情報・出典はそのまま使います）。` +
            (lost > 0 ? `ファイルにない候補者の得票数（${lost}件）は外れます。` : ""),
        );
      }
    } else {
      notes.push(`${label}: 新しい選挙として登録します。`);
    }

    elections.push({
      election: {
        candidates,
        electionDate: electionDate ?? "",
        electionId,
        name: name ?? "",
        status: status === "PLANNED" ? "PLANNED" : "PAST",
      },
      manual: hasValues ? { electionId, entries: [...entries, ...voteEntries], sources } : null,
      update: existing !== undefined,
    });
  });

  if (checker.issues.length > 0) {
    return { issues: checker.issues, ok: false };
  }
  return { elections, notes, ok: true };
}
