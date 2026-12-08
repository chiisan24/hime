import { parseElectionRealData } from "../../data/local/electionRealParse.js";
import { createLocalElection, createUnavailableLocalElection } from "./localElectionScreens.js";
import type { LocalElection } from "./localElectionTypes.js";

/*
 * ローカル検証用の実データ（公式資料から取り込んだ選挙の情報）の読み込み。
 * data/electionDataSource.ts の設定が "LOCAL_REAL" のときに表示する。
 *
 * このファイルは #local-election として読み込む（vite.config.ts）。
 * - 分析者モード（--mode analyst）のビルド・開発サーバー: このファイルを使う。
 * - 利用者向けのビルド・開発サーバー（npm run build / npm run dev）とテスト（Vitest）:
 *   #local-election は localElectionExcluded.ts（LOCAL_ELECTION が null）に差し替わり、
 *   このファイルも実データも、成果物に入らない（scripts/build-boundary.mjs で確認する）。
 * #local-election の外から、このファイルを直接 import しない（公開ビルドに入ってしまうため）。
 *
 * 読み込むのは、`npm run election-real -- build` が書き出す data/real/election/export/election-real.json だけ
 * （data/real は Git 管理外）。ファイルがないとき、形が合わないとき、承認の条件を破っているときは、
 * 推測で補わず、読み込めなかったことを画面に出す。
 */

/** パターンに合うファイルだけが入る（ファイルがなければ空）。パターンは文字列のリテラルで書く必要がある */
const EXPORT_FILES = import.meta.glob<unknown>("../../../../../data/real/election/export/election-real.json", {
  eager: true,
  import: "default",
});

function loadLocalElection(): LocalElection {
  const raw = Object.values(EXPORT_FILES)[0];
  if (raw === undefined) {
    return createUnavailableLocalElection([
      "data/real/election/export/election-real.json がありません。`npm run election-real -- build` で書き出してください。",
    ]);
  }
  const parsed = parseElectionRealData(raw);
  return parsed.ok ? createLocalElection(parsed.data) : createUnavailableLocalElection(parsed.errors);
}

export const LOCAL_ELECTION: LocalElection | null = loadLocalElection();
