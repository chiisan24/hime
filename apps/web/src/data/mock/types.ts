import type { ElectionSummary } from "../types.js";

/*
 * 選挙関連ページに差し替えるモックデータの型。
 * どの項目も省略でき、省略した画面は、既存のデザインのまま「表示できる情報はまだありません」の空状態になる。
 * 省略した項目を、画面が推測や架空の値で補うことはしない。
 *
 * 追加した項目（架空の知事選挙のデモ用。どれも省略でき、省略した場合の表示は以前のまま）:
 * - 選挙の識別（選挙ID・自治体ID・選挙種別）: 市町長選挙などに広げるときに、データだけで区別できるようにする。
 * - 候補者の人数は固定しない（candidates の件数がそのまま人数になる）。
 * - 政策比較の記載（entries の fields）と、出典（sources）。出典は、架空の資料であることを型で示す。
 */

/** 選挙の種別。今回のデモで使うのは GOVERNOR（知事選挙）だけ */
export type ElectionKind = "GOVERNOR" | "MAYOR" | "PREFECTURAL_ASSEMBLY" | "MUNICIPAL_ASSEMBLY";

/** データの種類。FICTIONAL_DEMO は、実在しない選挙・候補者・資料で作ったデモ用データ */
export type MockDataKind = "FICTIONAL_DEMO";

/** 選挙の基本情報に、自治体と選挙の種別を足したもの */
export type MockElectionInfo = ElectionSummary &
  Readonly<{
    /** 選挙を行う自治体の識別子（例: 都道府県なら "ehime-pref"）。選挙IDとは別に持つ */
    municipalityId?: string;
    electionKind?: ElectionKind;
  }>;

/** 選挙日程ページ */
export type MockSchedule = Readonly<{
  election: MockElectionInfo;
  /** 当日の投票時間（例: 「7時から20時まで」）。省略すると項目ごと表示しない */
  votingHours?: string;
  /** 期日前投票の期間。省略すると項目ごと表示しない */
  earlyVoting?: string;
  /** 補足の説明 */
  note?: string;
}>;

/** 候補者一覧と候補者詳細ページ */
export type MockCandidate = Readonly<{
  /** URL（/candidates/:candidateId）に使う識別子 */
  candidateId: string;
  /** 画面に出す氏名（敬称付き） */
  name: string;
  party?: string;
  profile?: string;
  /** 政策などの要約 */
  summary?: string;
}>;

/**
 * 政策比較の項目名。画面の「比べる項目」（pages.tsx の COMPARISON_FIELDS）と同じ並びのうち、
 * 資料の内容を書く項目。「根拠リンク」は出典（sources）から、「自動状態」「人間状態」は処理の状態から作る。
 */
export type ComparisonContentField = "対象" | "内容" | "条件" | "例外" | "否定" | "実施段階" | "期限";

/** 政策比較の出典。モックデータの出典は、すべて実在しない資料（FICTIONAL_DEMO）である */
export type MockSource = Readonly<{
  sourceId: string;
  /** 資料の持ち主の候補者 */
  candidateId: string;
  /** 資料の名前。実在の資料と誤認されないよう、架空であることを名前にも書く */
  title: string;
  /** 型で、実在しない資料であることを示す。実在の資料はこの型では書けない */
  kind: MockDataKind;
}>;

/** 政策比較ページ。テーマごとに、候補者の要約を並べる */
export type MockComparisonEntry = Readonly<{
  candidateId: string;
  theme: string;
  summary: string;
  /**
   * 項目ごとの記載。この項目を持つ記載では、書かなかった項目を「記載なし」と表示する
   * （資料に書かれていないことを示す。持たない記載では、従来どおり「開発中」と表示する）。
   */
  fields?: Readonly<Partial<Record<ComparisonContentField, string>>>;
  /** 出典（sources の sourceId）。省略できる */
  sourceId?: string;
}>;

export type MockComparison = Readonly<{
  themes: readonly string[];
  entries: readonly MockComparisonEntry[];
}>;

/** 会場閲覧ページ。見出しと本文の組を並べる */
export type MockVenueSection = Readonly<{
  heading: string;
  body: string;
}>;

export type MockVenue = Readonly<{
  sections: readonly MockVenueSection[];
}>;

export type ElectionMockData = Readonly<{
  /** データの種類。架空のデモ用データには FICTIONAL_DEMO を付ける */
  dataKind?: MockDataKind;
  schedule?: MockSchedule;
  candidates?: readonly MockCandidate[];
  comparison?: MockComparison;
  /** 政策比較・候補者詳細に出す出典の一覧 */
  sources?: readonly MockSource[];
  venue?: MockVenue;
}>;
