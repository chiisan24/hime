/*
 * 価値観マップ（v1。地域課題の価値観診断）の入口。
 * 2026-11-30 に価値観診断を v2（地域価値観診断）を基盤に1つへ統合し、v1 の画面はルート（/values）から外した。
 * v1 の画面のコードとテスト、質問バンクと価値観マップの契約、地域データの検証・取り込み・承認の基盤は残す。
 * 整理（削除）は、v2 への機能の移行を確かめてから決める（regional-values-map の records/values-diagnosis-integration.md）。
 */
export { ValuesDiagnosis } from "./ValuesDiagnosis.js";
export { ValuesQuestionPage } from "./pages/ValuesQuestionPage.js";
export { ValuesResultPage } from "./pages/ValuesResultPage.js";
export { ValuesStartPage } from "./pages/ValuesStartPage.js";
export type * from "./types.js";
