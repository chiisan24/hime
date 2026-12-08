import { computeValueAxes } from "./axisAnalysis.js";
import { DEMO_DILEMMAS, UI_VALUE_AXES } from "./demoDilemmas.js";
import { DEMO_DILEMMAS_12 } from "./demoDilemmas12.js";
import type { UiDilemmaQuestion } from "./uiTypes.js";

/*
 * 地域価値観診断（v2）の質問セットと、公開の画面（/values と /values/v2）で使うセットの決め方。
 *
 * - DEMO    : 画面を確かめるための架空の質問。公開の画面で使える。架空データであることを出す。
 *             12問版（DEMO_QUESTION_SET_12。6テーマ×2問。demoDilemmas12.ts）が、公開の画面の質問。
 *             6問版（DEMO_QUESTION_SET。6テーマに1問ずつ。demoDilemmas.ts）は、質問の数に依存しないことの確認用に残している。
 * - DRAFT   : 地域課題に基づく未承認の下書き（drafts/）。公開の画面では使わない。テストと、ローカル専用のプレビュー
 *             （values-v2-preview.html#regional-draft。Vite のビルドの入口ではないので dist に入らない）だけで表示する。
 * - APPROVED: 人の承認（A5 質問の文面と考え方A・B、A6 6軸との対応と計算仕様、A7 中立性の語の一覧と検査の結果）の
 *             記録がそろった質問セット。記録がそろわないものは、公開の画面に出さない（DEMO に戻す）。
 *
 * 公開の画面のセットは PUBLIC_QUESTION_SET の1か所で決める。A5〜A7 の承認までは DEMO のまま。
 * 記録: .kiro/specs/regional-values-map/records/values-diagnosis-integration.md
 */

export type UiQuestionSetStatus = "DEMO" | "DRAFT" | "APPROVED";

/** 公開の画面で質問セットを使うために要る承認（records/v2-regional-redesign.md の8） */
export const REQUIRED_APPROVAL_GATES = ["A5", "A6", "A7"] as const;

export type UiApprovalGate = (typeof REQUIRED_APPROVAL_GATES)[number];

/** 1つの承認の記録。承認者と日付は人が書く（推測で書かない） */
export type UiApprovalRecord = Readonly<{
  gate: UiApprovalGate;
  /** 承認した人 */
  approvedBy: string;
  /** 承認した日（YYYY-MM-DD） */
  approvedOn: string;
  /** 承認の記録の場所（リポジトリの中のパス） */
  record: string;
}>;

export type UiQuestionSet = Readonly<{
  setId: string;
  status: UiQuestionSetStatus;
  /** 記録と確認用の名前 */
  label: string;
  questions: readonly UiDilemmaQuestion[];
  /** 承認の記録。APPROVED のセットだけが持つ */
  approvals: readonly UiApprovalRecord[];
}>;

/** 6問の小さな構成（6テーマに1問ずつ）。公開の画面では使わない。質問の数に依存しないことの確認と、6問版の復元のために残す */
export const DEMO_QUESTION_SET: UiQuestionSet = {
  setId: "demo-dilemmas",
  status: "DEMO",
  label: "架空のデモ用の質問（6テーマに1問ずつ。6問）",
  questions: DEMO_DILEMMAS,
  approvals: [],
};

/** 12問版（6テーマ×2問）。公開の画面の質問（PUBLIC_QUESTION_SET）。A5〜A7 の承認までは架空のデモ */
export const DEMO_QUESTION_SET_12: UiQuestionSet = {
  setId: "demo-dilemmas-12",
  status: "DEMO",
  label: "架空のデモ用の質問（6テーマに2問ずつ。12問）",
  questions: DEMO_DILEMMAS_12,
  approvals: [],
};

/** 公開の画面で使えない理由 */
export type UiPublicationIssue =
  | "NO_QUESTIONS"
  | "DRAFT_IS_NOT_PUBLIC"
  | "DEMO_QUESTION_NOT_MARKED"
  | "APPROVED_QUESTION_MARKED_AS_DEMO"
  | `MISSING_APPROVAL_${UiApprovalGate}`
  | `INCOMPLETE_APPROVAL_${UiApprovalGate}`
  | "INVALID_QUESTIONS"
  | "AXIS_SIDES_UNBALANCED";

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

function isCalendarDate(value: string): boolean {
  if (!ISO_DATE_PATTERN.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isCompleteRecord(record: UiApprovalRecord): boolean {
  return record.approvedBy.trim() !== "" && isCalendarDate(record.approvedOn) && record.record.trim() !== "";
}

/**
 * どの軸も、考え方A側と考え方B側に同じ回数ずつ出て、その回数がすべての軸で同じときの、片側の回数（1以上）。
 * そうでないときは null。仮データ（6問）は1、地域課題の下書き（12問）は2。
 * 結果画面の固定の文（「どの軸も2つの質問に、1回は考え方A、1回は考え方Bとして出てきます」など）は、この回数で書く。
 */
export function axisSideCountOf(
  questions: readonly UiDilemmaQuestion[],
  axes: readonly Readonly<{ axisId: string }>[] = UI_VALUE_AXES,
): number | null {
  const counts = axes.flatMap((axis) => [
    questions.filter((question) => question.optionA.valueAxisId === axis.axisId).length,
    questions.filter((question) => question.optionB.valueAxisId === axis.axisId).length,
  ]);
  const [first] = counts;
  return first !== undefined && first >= 1 && counts.every((count) => count === first) ? first : null;
}

/**
 * 結果画面とレーダーの前提（どの軸も考え方A側とB側に同じ回数ずつ出て、その回数がすべての軸で同じ）と、
 * 計算が誤りにしないことを確かめる。前提が崩れると、全問を同じ段階で答えても0にならない軸ができ、
 * 結果画面の固定の文（「どの軸も…、1回は考え方A、1回は考え方Bとして出てきます」）も誤りになる。
 */
function structureIssuesOf(questions: readonly UiDilemmaQuestion[]): UiPublicationIssue[] {
  const issues: UiPublicationIssue[] = [];
  if (computeValueAxes({ questions, axes: UI_VALUE_AXES, answers: {} }).status !== "ANALYZED") {
    issues.push("INVALID_QUESTIONS");
  }
  if (axisSideCountOf(questions) === null) {
    issues.push("AXIS_SIDES_UNBALANCED");
  }
  return issues;
}
/** 質問セットを公開の画面で使えない理由の一覧。空なら使える */
export function publicationIssuesOf(set: UiQuestionSet): readonly UiPublicationIssue[] {
  const issues: UiPublicationIssue[] = [];
  if (set.questions.length === 0) {
    return ["NO_QUESTIONS"];
  }
  if (set.status === "DRAFT") {
    issues.push("DRAFT_IS_NOT_PUBLIC");
  }
  if (set.status === "DEMO" && set.questions.some((question) => !question.isDemo)) {
    issues.push("DEMO_QUESTION_NOT_MARKED");
  }
  if (set.status === "APPROVED") {
    for (const gate of REQUIRED_APPROVAL_GATES) {
      const records = set.approvals.filter((record) => record.gate === gate);
      if (records.length === 0) {
        issues.push(`MISSING_APPROVAL_${gate}`);
      } else if (!records.every(isCompleteRecord)) {
        issues.push(`INCOMPLETE_APPROVAL_${gate}`);
      }
    }
    if (set.questions.some((question) => question.isDemo)) {
      issues.push("APPROVED_QUESTION_MARKED_AS_DEMO");
    }
  }
  return [...issues, ...structureIssuesOf(set.questions)];
}

/** 候補のセットが公開の画面で使えるときはそのセットを、使えないときは DEMO（12問版）を返す（承認のない質問を出さない） */
export function publicQuestionSetOf(candidate: UiQuestionSet): UiQuestionSet {
  return publicationIssuesOf(candidate).length === 0 ? candidate : DEMO_QUESTION_SET_12;
}

/**
 * 公開の画面（/values と /values/v2）で使う質問セット。A5〜A7 の承認までは、架空の DEMO（12問版）のまま。
 * 承認がそろったら、承認済みのセット（status が APPROVED で、A5〜A7 の承認の記録つき）を publicQuestionSetOf に渡す。
 * 下書き（drafts/）は、ここから読み込まない（公開のビルドに入れない。questionSets.test.ts が確かめる）。
 */
export const PUBLIC_QUESTION_SET: UiQuestionSet = publicQuestionSetOf(DEMO_QUESTION_SET_12);

/** 質問セットの状態ごとの表示の文言。APPROVED は架空データや下書きの表示を出さない */
export const QUESTION_SET_LABELS: Readonly<
  Record<
    UiQuestionSetStatus,
    Readonly<{
      /** 見出しの横の札 */
      badge: string | null;
      /** 画面の上に常に出す帯 */
      banner: string | null;
      /** 開始画面の注意書きの札と文 */
      noticeTag: string | null;
      notice: string | null;
    }>
  >
> = {
  DEMO: {
    badge: "デモ版",
    banner: "デモ用の架空データです",
    noticeTag: "架空データ",
    notice:
      "質問は、画面を確かめるための架空のデモ用の質問です。状況は「ある町」の架空の話で、愛媛県の実際の状況を述べるものではありません。公式データに基づく根拠はまだないため、どの質問も仮想的な判断場面です。",
  },
  DRAFT: {
    badge: "未承認の下書き",
    banner: "未承認の下書きの質問です（ローカルでの確認専用）",
    noticeTag: "下書き",
    notice:
      "質問は、地域課題に基づく未承認の下書きです。文面、考え方A・B、6つの考え方との対応は、まだ承認されていません。状況文には、実際の数値、調査年、地名を書いていません。",
  },
  APPROVED: { badge: null, banner: null, noticeTag: null, notice: null },
};

export type UiQuestionTheme = Readonly<{
  themeId: UiDilemmaQuestion["themeId"];
  themeLabel: string;
  /** そのテーマの最初の質問の位置（0始まり） */
  firstIndex: number;
  /** そのテーマの質問の数 */
  count: number;
}>;

/** 質問に出てくるテーマ（重ねずに、最初に出てくる順） */
export function themesOf(questions: readonly UiDilemmaQuestion[]): readonly UiQuestionTheme[] {
  const themes: { themeId: UiDilemmaQuestion["themeId"]; themeLabel: string; firstIndex: number; count: number }[] = [];
  questions.forEach((question, index) => {
    const theme = themes.find((item) => item.themeId === question.themeId);
    if (theme === undefined) {
      themes.push({ themeId: question.themeId, themeLabel: question.themeLabel, firstIndex: index, count: 1 });
    } else {
      theme.count += 1;
    }
  });
  return themes;
}
