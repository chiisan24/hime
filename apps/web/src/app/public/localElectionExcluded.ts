import type { LocalElection } from "./localElectionTypes.js";

/*
 * 利用者向けのビルド・開発サーバー（npm run build / npm run dev）とテストで #local-election として使う差し替え。
 * ローカル検証用の実データ（公式資料から取り込んだ選挙の情報）の画面と読み込みを、
 * 公開成果物に含めないためのもの（vite.config.ts）。
 * このビルドでは、data/electionDataSource.ts が "LOCAL_REAL" でも、モックデータの画面を表示する
 * （services/electionData.ts の getElectionDataSource）。
 * このファイルには、実データも、実データを読み込む処理も書かない。
 */
export const LOCAL_ELECTION: LocalElection | null = null;
