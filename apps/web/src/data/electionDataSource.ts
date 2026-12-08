/*
 * 選挙関連ページ（選挙日程・候補者・政策比較・会場閲覧）が表示するデータの種類を決める設定。
 *
 * - "MOCK"      : モックデータ（data/mock/electionMockData.ts）。既定。
 *                 提供されていない画面は、既存のデザインのまま「開発中」の空状態になる。
 *                 ナビゲーションとホームの入口は外さない。
 * - "PAST_REAL" : 過去の選挙（2022年）の既存データ（data/visitorDisplayData.ts）。
 *                 元の表示を復元するための退避用で、通常は使わない。
 *                 過去の選挙のデータと画面は、分析者モード（npm run dev:analyst / build:analyst）と
 *                 テストのビルドにだけ含まれる（vite.config.ts の #past-election）。利用者向けのビルドと
 *                 開発サーバー（npm run build / npm run dev）には含まれないため、そこでは "PAST_REAL" にしても
 *                 モックデータの表示のままになる（公開成果物に過去の選挙のデータを入れないため）。
 *
 * - "LOCAL_REAL": ローカル検証用の実データ。公式資料から取り込み、API側の取り込み・検証（npm run election-real）を
 *                 通した選挙（令和8年・2026年の愛媛県知事選挙）の情報を、data/real/election/export/election-real.json
 *                 から読み込んで表示する。承認の状態（未承認 / 承認済み / 却下）と、利用条件が未確認であることを
 *                 値ごとに表示する。実データは Git 管理外（data/real）で、公開用の成果物には含めない。
 *                 読み込めるのは分析者モードのビルド・開発サーバー（npm run dev:analyst / build:analyst）だけ
 *                 （vite.config.ts の #local-election）。利用者向けのビルドとテストには含まれないため、
 *                 そこでは "LOCAL_REAL" にしてもモックデータの表示のままになる。
 *                 この値は、ローカルの確認のあいだだけ書き換え、コミットしない。
 *
 * 切り替えはこの定数の書き換えだけで行う。URL・cookie・Web Storage・API応答などの
 * 実行時の入力では切り替えられない（利用者が過去の選挙データや実データを呼び出せないようにするため）。
 * この値を読むのは services/electionData.ts だけにする。
 */
export type ElectionDataSource = "MOCK" | "PAST_REAL" | "LOCAL_REAL";

export const ELECTION_DATA_SOURCE: ElectionDataSource = "MOCK";
