import { publicationIssuesOf } from "../values-v2/questionSets.js";
import type { UiQuestionSet } from "../values-v2/questionSets.js";
import type { DilemmaAnswer, DilemmaAnswers } from "../values-v2/uiTypes.js";

/*
 * 【試作】地域の傾向調査（任意・匿名）の1件の記録の形と、送ってよいかの判定。
 *
 * - 診断とは別の調査。診断の結果を見るのに、協力は要らない。協力するのは、説明を読んで同意した人だけ。
 * - 送るのは、年代、性別（どちらも「回答しない」を選べる）、診断の回答、同意した説明の版、質問セットのIDだけ。
 *   氏名、連絡先、住所や住んでいる市町、自由に書いた文、6つの考え方の結果、端末を見分ける情報は持たない。
 * - 試作では、どこにも送らない（受け付ける仕組みがなく、承認もない。surveySendBlockersOf）。
 *   この画面は、ローカル専用のプレビュー（values-v2-preview.html）とテストだけが読み込む。公開のビルドには入らない。
 * 記録: .kiro/specs/regional-values-map/records/values-survey-design.md
 */

/** 記録の形の版 */
export const SURVEY_SCHEMA_VERSION = 1;

/** 同意の説明の版（下書き）。説明を変えたら版を変え、どの説明に同意したかを記録に残す */
export const SURVEY_CONSENT_VERSION = "draft-2026-12-04";

/** 集計に出す区分の最小の人数（案。決定待ち）。これより少ない区分の数は出さない */
export const DEFAULT_MIN_GROUP_SIZE = 10;

/**
 * 回答の受付が承認されたか（目的と提供先、同意の文、保存先と保存期間、集計の規則、仕様の変更、法務と倫理の確認。
 * 記録の S1〜S6）。承認と受付の仕組みができるまで false のままにする
 */
export const SURVEY_COLLECTION_APPROVED = false;

/** 年代の区分（10歳ごと。18歳以上が対象）。並びは画面の表示順 */
export const SURVEY_AGE_BANDS = [
  { code: "AGE_18_29", label: "18〜29歳" },
  { code: "AGE_30S", label: "30代" },
  { code: "AGE_40S", label: "40代" },
  { code: "AGE_50S", label: "50代" },
  { code: "AGE_60S", label: "60代" },
  { code: "AGE_70_PLUS", label: "70歳以上" },
  { code: "NO_ANSWER", label: "回答しない" },
] as const;

/** 性別の区分。並びは画面の表示順 */
export const SURVEY_GENDERS = [
  { code: "MALE", label: "男性" },
  { code: "FEMALE", label: "女性" },
  { code: "OTHER", label: "その他" },
  { code: "NO_ANSWER", label: "回答しない" },
] as const;

export type SurveyAgeBand = (typeof SURVEY_AGE_BANDS)[number]["code"];
export type SurveyGender = (typeof SURVEY_GENDERS)[number]["code"];

/** 記録に入れる1問の回答。結果画面まで進んだ人は、どの質問も回答かスキップが済んでいるが、念のため未回答も分けて持つ */
export type SurveyAnswer = DilemmaAnswer | "UNANSWERED";

export const SURVEY_ANSWER_VALUES: readonly SurveyAnswer[] = [
  "A_STRONG",
  "A_LEAN",
  "BALANCED",
  "B_LEAN",
  "B_STRONG",
  "SKIPPED",
  "UNANSWERED",
];

/** 1件の記録。これ以外の項目を持たない */
export type SurveyRecord = Readonly<{
  schemaVersion: typeof SURVEY_SCHEMA_VERSION;
  consentVersion: string;
  questionSetId: string;
  ageBand: SurveyAgeBand;
  gender: SurveyGender;
  /** 質問IDごとの回答（質問セットの質問だけ） */
  answers: Readonly<Record<string, SurveyAnswer>>;
}>;

/** 記録が持つ項目の名前（これ以外の項目は持たない） */
export const SURVEY_RECORD_KEYS = ["schemaVersion", "consentVersion", "questionSetId", "ageBand", "gender", "answers"] as const;

export function ageBandLabelOf(code: SurveyAgeBand): string {
  return SURVEY_AGE_BANDS.find((band) => band.code === code)?.label ?? code;
}

export function genderLabelOf(code: SurveyGender): string {
  return SURVEY_GENDERS.find((gender) => gender.code === code)?.label ?? code;
}

/** 診断の回答と、選んだ年代・性別から、送る記録を作る。質問セットにない回答は入れない */
export function buildSurveyRecord(
  input: Readonly<{
    questionSet: UiQuestionSet;
    answers: DilemmaAnswers;
    ageBand: SurveyAgeBand;
    gender: SurveyGender;
  }>,
): SurveyRecord {
  const answers: Record<string, SurveyAnswer> = {};
  for (const question of input.questionSet.questions) {
    answers[question.questionId] = input.answers[question.questionId] ?? "UNANSWERED";
  }
  return {
    schemaVersion: SURVEY_SCHEMA_VERSION,
    consentVersion: SURVEY_CONSENT_VERSION,
    questionSetId: input.questionSet.setId,
    ageBand: input.ageBand,
    gender: input.gender,
    answers,
  };
}

/** 記録の誤り（受け取る側が、決めた形以外の記録を受け取らないための検査） */
export type SurveyRecordProblem =
  | "NOT_AN_OBJECT"
  | `UNKNOWN_KEY:${string}`
  | `MISSING_KEY:${string}`
  | "SCHEMA_VERSION"
  | "CONSENT_VERSION"
  | "QUESTION_SET"
  | "AGE_BAND"
  | "GENDER"
  | "ANSWERS_NOT_AN_OBJECT"
  | `UNKNOWN_QUESTION:${string}`
  | `MISSING_QUESTION:${string}`
  | `ANSWER_VALUE:${string}`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 記録を、質問セットに照らして検査する。誤りがなければ空の配列 */
export function surveyRecordProblemsOf(value: unknown, questionSet: UiQuestionSet): readonly SurveyRecordProblem[] {
  if (!isPlainObject(value)) {
    return ["NOT_AN_OBJECT"];
  }
  const problems: SurveyRecordProblem[] = [];
  const allowed = new Set<string>(SURVEY_RECORD_KEYS);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) {
      problems.push(`UNKNOWN_KEY:${key}`);
    }
  }
  for (const key of SURVEY_RECORD_KEYS) {
    if (!(key in value)) {
      problems.push(`MISSING_KEY:${key}`);
    }
  }
  if (value["schemaVersion"] !== SURVEY_SCHEMA_VERSION) {
    problems.push("SCHEMA_VERSION");
  }
  if (value["consentVersion"] !== SURVEY_CONSENT_VERSION) {
    problems.push("CONSENT_VERSION");
  }
  if (value["questionSetId"] !== questionSet.setId) {
    problems.push("QUESTION_SET");
  }
  if (!SURVEY_AGE_BANDS.some((band) => band.code === value["ageBand"])) {
    problems.push("AGE_BAND");
  }
  if (!SURVEY_GENDERS.some((gender) => gender.code === value["gender"])) {
    problems.push("GENDER");
  }
  const answers = value["answers"];
  if (!isPlainObject(answers)) {
    problems.push("ANSWERS_NOT_AN_OBJECT");
    return problems;
  }
  const questionIds = new Set(questionSet.questions.map((question) => question.questionId));
  for (const [questionId, answer] of Object.entries(answers)) {
    if (!questionIds.has(questionId)) {
      problems.push(`UNKNOWN_QUESTION:${questionId}`);
    } else if (!SURVEY_ANSWER_VALUES.includes(answer as SurveyAnswer)) {
      problems.push(`ANSWER_VALUE:${questionId}`);
    }
  }
  for (const questionId of questionIds) {
    if (!(questionId in answers)) {
      problems.push(`MISSING_QUESTION:${questionId}`);
    }
  }
  return problems;
}

/** 送れない理由 */
export type SurveySendBlocker =
  /** 質問が承認済み（APPROVED）でない。架空の質問や未承認の下書きへの回答は、行政に渡す傾向として使わない */
  | "QUESTION_SET_NOT_APPROVED"
  /** 承認済みの状態でも、承認の記録や質問の形に足りないところがある（questionSets.ts の publicationIssuesOf） */
  | "QUESTION_SET_NOT_PUBLISHABLE"
  /** 回答の受付が承認されていない（受け付ける仕組みもない） */
  | "COLLECTION_NOT_APPROVED";

/** この質問セットへの回答を送れない理由。空なら送れる（今は受付の承認がないため、いつも空にならない） */
export function surveySendBlockersOf(
  questionSet: UiQuestionSet,
  collectionApproved: boolean = SURVEY_COLLECTION_APPROVED,
): readonly SurveySendBlocker[] {
  const blockers: SurveySendBlocker[] = [];
  if (questionSet.status !== "APPROVED") {
    blockers.push("QUESTION_SET_NOT_APPROVED");
  } else if (publicationIssuesOf(questionSet).length > 0) {
    blockers.push("QUESTION_SET_NOT_PUBLISHABLE");
  }
  if (!collectionApproved) {
    blockers.push("COLLECTION_NOT_APPROVED");
  }
  return blockers;
}
