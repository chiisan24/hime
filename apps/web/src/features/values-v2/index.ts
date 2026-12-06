/*
 * 地域価値観診断（v2）の入口。
 * 2026-11-30 に、価値観診断を v2 を基盤に1つへ統合した。/values が正式な入口で、/values/v2 は同じ画面の互換ルート
 * （regional-values-map の records/values-diagnosis-integration.md）。ルートは ValuesDiagnosisV2.tsx を直接読み込む。
 * 公開の画面の質問は questionSets.ts の PUBLIC_QUESTION_SET（A5〜A7 の承認までは架空の DEMO）。
 * 未承認の下書き（drafts/）は、ここから公開しない。
 */
export { ValuesDiagnosisV2 } from "./ValuesDiagnosisV2.js";
export { ValueAxisRadar } from "./components/ValueAxisRadar.js";
export {
  analyzeValueAxes,
  computeValueAxes,
  SAMPLE_AXIS_VALUES,
  traceAxisAnswers,
  validateAxisAnalysisInput,
} from "./axisAnalysis.js";
export {
  DEMO_QUESTION_SET,
  DEMO_QUESTION_SET_12,
  PUBLIC_QUESTION_SET,
  publicationIssuesOf,
  publicQuestionSetOf,
  QUESTION_SET_LABELS,
  REQUIRED_APPROVAL_GATES,
  themesOf,
} from "./questionSets.js";
export type * from "./questionSets.js";
export type * from "./uiTypes.js";
