import type { ThemeId } from "../values/contractTypes.js";
import type { UiDilemmaQuestion } from "./uiTypes.js";

/*
 * 地域価値観診断の質問と結果の横に出す、地域の根拠（実データ）。ローカル専用のプレビューだけが使う。
 * - 中身は `npm run regional-values -- real evidence export` が data/real/work/regional-values/regional-evidence.json に書く
 *   （Git の管理外）。開発サーバーだけが LOCAL_REGIONAL_EVIDENCE_URL で渡す（vite.config.ts。ビルドには入らない）。
 * - 事実項目は、人が確かめたか（verified）をそのまま出す。課題の候補は AI の提案で、事実ではない。
 * - 公式データの事実項目がないテーマの質問は、仮想的な判断場面として区別する。
 * 公開の画面（/values）は使わない。実データを公開するかは、人が決める（A8）。
 */

/** 開発サーバーが根拠のファイルを渡す場所（vite.config.ts の localRegionalEvidencePlugin と同じ） */
export const LOCAL_REGIONAL_EVIDENCE_URL = "/__local/regional-evidence.json";

/** 根拠のファイルを作るコマンド（画面の案内に出す） */
export const REGIONAL_EVIDENCE_EXPORT_COMMAND = "npm run regional-values -- real evidence export";

export type UiEvidenceFact = Readonly<{
  factId: string;
  sentence: string;
  amount: number;
  unit: string;
  area: string;
  surveyDate: string | number;
  /** 人が確かめ、その後に何も変わっていない */
  verified: boolean;
  source: Readonly<{ title: string; publisher: string; url: string }>;
}>;

export type UiEvidenceIssue = Readonly<{
  draftId: string;
  /** PENDING: AI が作り、人がまだ見ていない。ADOPTED: 人が採用した（公開するかは別に決める） */
  status: "PENDING" | "ADOPTED";
  humanEdited: boolean;
  title: string;
  /** 仮説の1文 */
  statement: string;
  factSummary: readonly string[];
  basisFactIds: readonly string[];
  notDeterminable: readonly string[];
  additionalChecks: readonly string[];
  decisionScenes: readonly string[];
  modelId: string;
  generatedAt: string;
}>;

export type UiEvidenceTheme = Readonly<{
  themeId: ThemeId;
  facts: readonly UiEvidenceFact[];
  issues: readonly UiEvidenceIssue[];
}>;

export type UiRegionalEvidence = Readonly<{
  generatedAt: string;
  themes: readonly UiEvidenceTheme[];
}>;

/**
 * 質問のテーマの根拠。
 * - OFFICIAL : そのテーマに公式データの事実項目がある（質問の場面そのものは、事実から作ったものではない）
 * - FICTIONAL: 公式データの事実項目がない。質問は仮想的な判断場面
 */
export type UiThemeBasis =
  | Readonly<{ kind: "OFFICIAL"; facts: readonly UiEvidenceFact[]; issues: readonly UiEvidenceIssue[] }>
  | Readonly<{ kind: "FICTIONAL" }>;

export const FICTIONAL_SCENE_LABEL = "仮想的な判断場面（公式データの根拠なし）";

/** 6テーマ（契約の値はブラウザに読み込まないので、型で6つがそろっていることを確かめる） */
const KNOWN_THEMES: Readonly<Record<ThemeId, true>> = {
  TRANSPORT: true,
  EDUCATION_CHILDCARE: true,
  ECONOMY_EMPLOYMENT: true,
  HEALTHCARE_WELFARE: true,
  DISASTER_PREVENTION: true,
  POPULATION_REVITALIZATION: true,
};

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value: unknown): value is string => typeof value === "string";
const isTexts = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every(isText);
const isThemeId = (value: unknown): value is ThemeId => isText(value) && Object.hasOwn(KNOWN_THEMES, value);

function factOf(raw: unknown): UiEvidenceFact | null {
  if (!isObject(raw) || !isObject(raw.source)) {
    return null;
  }
  const { factId, sentence, amount, unit, area, surveyDate, verified, source } = raw;
  if (
    !isText(factId) ||
    !isText(sentence) ||
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    !isText(unit) ||
    !isText(area) ||
    !(isText(surveyDate) || typeof surveyDate === "number") ||
    typeof verified !== "boolean" ||
    !isText(source.title) ||
    !isText(source.publisher) ||
    !isText(source.url)
  ) {
    return null;
  }
  return { factId, sentence, amount, unit, area, surveyDate, verified, source: { title: source.title, publisher: source.publisher, url: source.url } };
}

function issueOf(raw: unknown): UiEvidenceIssue | null {
  if (!isObject(raw)) {
    return null;
  }
  const { draftId, status, humanEdited, title, statement, factSummary, basisFactIds, notDeterminable, additionalChecks, decisionScenes, modelId, generatedAt } = raw;
  if (
    !isText(draftId) ||
    (status !== "PENDING" && status !== "ADOPTED") ||
    typeof humanEdited !== "boolean" ||
    !isText(title) ||
    !isText(statement) ||
    !isTexts(factSummary) ||
    !isTexts(basisFactIds) ||
    !isTexts(notDeterminable) ||
    !isTexts(additionalChecks) ||
    !isTexts(decisionScenes) ||
    !isText(modelId) ||
    !isText(generatedAt)
  ) {
    return null;
  }
  return { draftId, status, humanEdited, title, statement, factSummary, basisFactIds, notDeterminable, additionalChecks, decisionScenes, modelId, generatedAt };
}

/**
 * 根拠のファイルの中身を確かめて読む。形が違う（版が違う、実データでない、項目が欠けている）ときは null。
 * 一部だけを読んで出すことはしない（欠けた根拠を、そろった根拠に見せないため）。
 */
export function parseRegionalEvidence(raw: unknown): UiRegionalEvidence | null {
  if (!isObject(raw) || raw.schemaVersion !== 1 || raw.dataKind !== "REAL_AI" || !isText(raw.generatedAt) || !Array.isArray(raw.themes)) {
    return null;
  }
  const themes: UiEvidenceTheme[] = [];
  for (const item of raw.themes as unknown[]) {
    if (!isObject(item) || !isThemeId(item.themeId) || !Array.isArray(item.facts) || !Array.isArray(item.issues)) {
      return null;
    }
    const facts = (item.facts as unknown[]).map(factOf);
    const issues = (item.issues as unknown[]).map(issueOf);
    if (facts.some((fact) => fact === null) || issues.some((issue) => issue === null) || themes.some((theme) => theme.themeId === item.themeId)) {
      return null;
    }
    themes.push({ themeId: item.themeId, facts: facts as UiEvidenceFact[], issues: issues as UiEvidenceIssue[] });
  }
  return { generatedAt: raw.generatedAt, themes };
}

/** 質問のテーマの根拠。根拠のファイルにそのテーマの事実項目がなければ、仮想的な判断場面 */
export function themeBasisOf(evidence: UiRegionalEvidence, themeId: ThemeId): UiThemeBasis {
  const theme = evidence.themes.find((item) => item.themeId === themeId);
  return theme === undefined || theme.facts.length === 0 ? { kind: "FICTIONAL" } : { kind: "OFFICIAL", facts: theme.facts, issues: theme.issues };
}

/** 質問ごとの根拠の数え上げ（公式データのある質問と、仮想的な判断場面の質問の数） */
export function basisCountsOf(evidence: UiRegionalEvidence, questions: readonly UiDilemmaQuestion[]): Readonly<{ official: number; fictional: number }> {
  const official = questions.filter((question) => themeBasisOf(evidence, question.themeId).kind === "OFFICIAL").length;
  return { official, fictional: questions.length - official };
}

/** 事実項目の数値の表記（桁区切り。単位はそのまま） */
export function formatAmount(fact: Pick<UiEvidenceFact, "amount" | "unit">): string {
  return `${fact.amount.toLocaleString("ja-JP")}${fact.unit}`;
}
