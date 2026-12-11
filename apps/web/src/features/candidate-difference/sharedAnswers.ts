import { useSyncExternalStore } from "react";

import type { DilemmaAnswers } from "../values-v2/uiTypes.js";

/*
 * 利用者が診断の結果画面で「候補者との類似点を見る」を選んだときに、候補者の画面へ渡す回答。
 * - ブラウザーのメモリー（このモジュールの変数）にだけ持つ。localStorage・sessionStorage・URL・サーバー・AIには入れない。
 * - 再読み込みやタブを閉じると消える。候補者の画面の「回答を消す」と、診断の「最初からやり直す」「診断をやめる」でも消す。
 * - 渡すのは、利用者が選んだときだけ（結果画面を開いただけでは渡さない）。
 */

export type SharedAnswers = Readonly<{
  /** 回答した質問セット（地域価値観診断の質問セットID） */
  questionSetId: string;
  answers: DilemmaAnswers;
}>;

let current: SharedAnswers | null = null;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

/** 回答を候補者の画面に渡す（前に渡した回答は置き換える） */
export function shareAnswersWithCandidates(value: SharedAnswers): void {
  current = { questionSetId: value.questionSetId, answers: { ...value.answers } };
  notify();
}

/** 渡した回答を消す */
export function clearSharedAnswers(): void {
  if (current !== null) {
    current = null;
    notify();
  }
}

export function getSharedAnswers(): SharedAnswers | null {
  return current;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 渡された回答（なければ null）。回答が渡されたり消されたりすると、使っている画面を描き直す */
export function useSharedAnswers(): SharedAnswers | null {
  return useSyncExternalStore(subscribe, getSharedAnswers, getSharedAnswers);
}
