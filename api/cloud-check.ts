import { cloudCheck } from "./_lib/cloudCheck.js";

/** Preview 環境での接続確認（Root Directory がリポジトリのルートの場合）。本番では 404 を返す。 */
export function GET(): Promise<Response> {
  return cloudCheck("repo-root");
}
