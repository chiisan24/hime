import { Badge } from "../../../shared/ui/Badge.js";
import { NoticeBar } from "../../../shared/ui/NoticeBar.js";

/** 中立性の点検が終わっていないことを示す札の文言 */
export const NEUTRALITY_PENDING_LABEL = "中立性の点検前";

type ProvisionalAxesNoticeProps = Readonly<{
  className?: string;
  /** 結果画面用。札と短い一文だけを出す（全文は、結果画面の「詳しい分析」の「この結果の限界」に置く） */
  compact?: boolean;
}>;

/** 開始画面の全文 */
export const PROVISIONAL_AXES_FULL_TEXT =
  "質問の文面、6つの考え方（価値観レーダーの軸）の名前と説明、各質問の考え方A・Bへの割り当ては、暫定です。特定の考え方や立場に有利・不利な書き方になっていないかの点検（中立性の点検）は、まだ終わっていません。";
/** 結果画面の短い一文 */
const COMPACT_TEXT = "質問と6つの考え方の分け方は暫定で、中立性の点検がまだ終わっていません。";

/**
 * 質問の文面、6つの考え方（価値観の軸）の名前と説明、考え方A・Bへの割り当てが暫定で、
 * 中立性の点検が終わっていないことの表示（v2。開始画面と結果画面に出す）。
 * 点検と承認が済むまで出す（records/values-v2-axis-analysis.md の10）。外すときは、この部品の利用箇所ごと外す。
 */
export function ProvisionalAxesNotice({ className = "", compact = false }: ProvisionalAxesNoticeProps) {
  return (
    <div className={className} data-provisional-axes="true">
      <NoticeBar>
        <Badge>{NEUTRALITY_PENDING_LABEL}</Badge>{" "}
        {compact ? COMPACT_TEXT : PROVISIONAL_AXES_FULL_TEXT}
      </NoticeBar>
    </div>
  );
}
