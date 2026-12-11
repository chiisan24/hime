import { ArrowDown, FolderOpen, Save, Trash2 } from "lucide-react";
import { useState } from "react";

import { SectionCard } from "../../../shared/ui/SectionCard.js";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, TEXT_BUTTON_CLASS } from "../../values/styles.js";
import type { UiQuestionSet } from "../questionSets.js";
import { deleteSavedResult, formatSavedAt, sameAnswers, saveResult, unusableReasonText, useSavedResult } from "../savedResult.js";
import type { DilemmaAnswers } from "../uiTypes.js";

/*
 * 結果をこの端末に保存する操作と、保存した結果の表示（savedResult.ts。Requirement 9 の基準4、5、11、12）。
 * - 結果画面: 保存・上書き・削除。開始画面: 保存した結果を開く・削除、使えない保存の表示と削除。質問画面: 削除。
 *   どの画面でも、削除は1回の操作で行える。
 */

type Message = "SAVED" | "SAVE_FAILED" | "DELETED" | "DELETE_FAILED" | null;

const DELETED_TEXT = "保存した結果を消しました。";
const DELETE_FAILED_TEXT = "保存した結果を消せませんでした。ブラウザーの設定を確かめてください。";

/** 結果画面の上に置く案内。保存と候補者との比較が、ページの最後にあることを伝える */
export function ResultBottomGuide({
  canSave,
  canCompare,
  targetId,
}: Readonly<{ canSave: boolean; canCompare: boolean; targetId: string }>) {
  const text =
    canSave && canCompare
      ? "このページの最後で、結果をこの端末に保存したり、候補者の立場と比べたりできます。"
      : canSave
        ? "このページの最後で、結果をこの端末に保存できます。"
        : "このページの最後で、結果を候補者の立場と比べられます。";
  return (
    <p
      className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border-l-4 border-primary bg-surface px-4 py-3 text-sm leading-6 text-ink"
      data-result-bottom-guide="true"
    >
      <span>{text}</span>
      <button
        className={TEXT_BUTTON_CLASS}
        onClick={() => {
          const target = document.getElementById(targetId);
          target?.scrollIntoView?.({ behavior: "smooth", block: "start" });
          target?.focus({ preventScroll: true });
        }}
        type="button"
      >
        最後へ移動
        <ArrowDown aria-hidden="true" className="size-4 shrink-0" />
      </button>
    </p>
  );
}

/** 結果画面の、この端末への保存 */
export function SaveResultCard({ questionSet, answers }: Readonly<{ questionSet: UiQuestionSet; answers: DilemmaAnswers }>) {
  const saved = useSavedResult(questionSet);
  const [message, setMessage] = useState<Message>(null);
  const hasAnswers = Object.keys(answers).length > 0;
  const isCurrent = saved.state === "USABLE" && sameAnswers(saved.answers, answers);

  let messageText = "";
  if (message === "SAVED" && saved.state === "USABLE") {
    messageText = `この端末に保存しました（${formatSavedAt(saved.savedAt)}）。`;
  } else if (message === "SAVE_FAILED") {
    messageText = "保存できませんでした。ブラウザーの設定で、保存が許可されていない可能性があります。画面の結果は、このまま使えます。";
  } else if (message === "DELETED") {
    messageText = DELETED_TEXT;
  } else if (message === "DELETE_FAILED") {
    messageText = DELETE_FAILED_TEXT;
  }

  return (
    <SectionCard icon={Save} title="結果をこの端末に保存する">
      <div className="flex flex-col gap-2 text-sm leading-6 text-ink">
        <p>
          保存すると、あとでこの端末で、診断の結果と、候補者一覧の「あなたとの相違点」を見直せます。保存しなければ、再読み込みやタブを閉じると結果は消えます。
        </p>
        <p className="text-xs leading-5 text-ink-soft">
          保存先は、このブラウザーだけです。サーバーやAIには送りません。共用の端末では保存しないでください。保存した結果は、いつでも消せます。
        </p>
        {saved.state === "USABLE" ? (
          <p data-saved-result-status={isCurrent ? "current" : "different"}>
            この端末に保存した結果: {formatSavedAt(saved.savedAt)}（{isCurrent ? "今の結果と同じです" : "今の結果とは違います"}）
          </p>
        ) : null}
        {saved.state === "UNUSABLE" ? (
          <p data-saved-result-status="unusable">この端末に保存した結果は、{unusableReasonText(saved.reason)}ため使えません。</p>
        ) : null}
      </div>
      <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {isCurrent || !hasAnswers ? null : (
          <button
            className={PRIMARY_BUTTON_CLASS}
            onClick={() => setMessage(saveResult(questionSet, answers).ok ? "SAVED" : "SAVE_FAILED")}
            type="button"
          >
            <Save aria-hidden="true" className="size-4 shrink-0" />
            {saved.state === "NONE" ? "この端末に保存する" : "今の結果で上書きして保存する"}
          </button>
        )}
        {saved.state === "NONE" ? null : (
          <button
            className={SECONDARY_BUTTON_CLASS}
            onClick={() => setMessage(deleteSavedResult() ? "DELETED" : "DELETE_FAILED")}
            type="button"
          >
            <Trash2 aria-hidden="true" className="size-4 shrink-0" />
            保存した結果を消す
          </button>
        )}
      </div>
      <p aria-live="polite" className={messageText === "" ? "" : "mt-3 text-sm font-bold leading-6 text-primary-dark"} role="status">
        {messageText}
      </p>
    </SectionCard>
  );
}

/** 開始画面の、保存した結果の案内（開く・消す）。使えない保存は、その理由と削除だけを出す */
export function SavedResultStartNotice({
  questionSet,
  onOpen,
}: Readonly<{ questionSet: UiQuestionSet; onOpen: (answers: DilemmaAnswers) => void }>) {
  const saved = useSavedResult(questionSet);
  const [message, setMessage] = useState<Message>(null);
  const remove = () => setMessage(deleteSavedResult() ? "DELETED" : "DELETE_FAILED");

  if (saved.state === "NONE") {
    return message === "DELETED" ? (
      <p className="mb-4 rounded-lg border-l-4 border-primary bg-surface px-4 py-3 text-sm leading-6 text-ink" role="status">
        {DELETED_TEXT}
      </p>
    ) : null;
  }
  return (
    <section
      aria-label="この端末に保存した結果"
      className="mb-4 rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)] sm:p-5"
      data-saved-result-notice={saved.state === "USABLE" ? "usable" : "unusable"}
    >
      <p className="text-sm leading-6 text-ink">
        {saved.state === "USABLE"
          ? `この端末に、${formatSavedAt(saved.savedAt)}に保存した結果があります。ここから開けます。候補者一覧の「あなたとの相違点」でも使います。`
          : `この端末に保存した結果は、${unusableReasonText(saved.reason)}ため使えません。消してから、もう一度診断してください。`}
      </p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        {saved.state === "USABLE" ? (
          <button className={PRIMARY_BUTTON_CLASS} onClick={() => onOpen(saved.answers)} type="button">
            <FolderOpen aria-hidden="true" className="size-4 shrink-0" />
            保存した結果を見る
          </button>
        ) : null}
        <button className={SECONDARY_BUTTON_CLASS} onClick={remove} type="button">
          <Trash2 aria-hidden="true" className="size-4 shrink-0" />
          保存した結果を消す
        </button>
      </div>
      {message === "DELETE_FAILED" ? (
        <p className="mt-2 text-sm leading-6 text-ink" role="status">
          {DELETE_FAILED_TEXT}
        </p>
      ) : null}
    </section>
  );
}

/** 質問画面の下に置く、保存した結果の削除 */
export function SavedResultQuestionFooter({ questionSet }: Readonly<{ questionSet: UiQuestionSet }>) {
  const saved = useSavedResult(questionSet);
  const [message, setMessage] = useState<Message>(null);
  if (saved.state === "NONE") {
    return message === "DELETED" ? (
      <p className="mt-4 text-xs leading-5 text-ink-soft" role="status">
        {DELETED_TEXT}
      </p>
    ) : null;
  }
  return (
    <p className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-ink-soft" data-saved-result-footer="true">
      <span>
        この端末に保存した結果があります（{saved.state === "USABLE" ? `${formatSavedAt(saved.savedAt)}に保存` : "使えない形式"}）。
      </span>
      <button
        className={TEXT_BUTTON_CLASS}
        onClick={() => setMessage(deleteSavedResult() ? "DELETED" : "DELETE_FAILED")}
        type="button"
      >
        保存した結果を消す
      </button>
      {message === "DELETE_FAILED" ? <span role="status">{DELETE_FAILED_TEXT}</span> : null}
    </p>
  );
}
