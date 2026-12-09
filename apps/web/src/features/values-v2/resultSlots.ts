import { createContext, useContext } from "react";
import type { ReactNode } from "react";
import type { DilemmaAnswers, UiDilemmaQuestion } from "./uiTypes.js";

/*
 * 診断の結果画面の差し込み口。
 * 「6つの考え方」のカードの直後（折りたたみの「詳しい分析」の前）に、診断とは別の内容を1つ出せる。
 *
 * - 今の使い道は、ローカル専用のプレビュー（preview/main.tsx）が、地域の傾向調査（任意）の試作を出すこと。
 * - 公開の画面（/values と /values/v2）は、何も提供しない。提供がなければ、何も出さず、結果画面の構造も変わらない。
 * - context で渡すのは、診断の部品（ValuesDiagnosisV2）の引数を増やさずに済ませるため。差し込む内容は、
 *   回答（answers）と質問（questions）だけを受け取る。この仕組みは、回答を保存も送信もしない。
 */

/** 差し込む内容を作るときに渡す、診断の状態（読み取り専用） */
export type UiAxisCardsExtraContext = Readonly<{
  questions: readonly UiDilemmaQuestion[];
  answers: DilemmaAnswers;
}>;

export type UiAxisCardsExtraRenderer = (context: UiAxisCardsExtraContext) => ReactNode;

/** 結果画面の「6つの考え方」のカードの直後に差し込む内容を作る関数。提供がなければ null（公開の画面） */
export const AxisCardsExtraRendererContext = createContext<UiAxisCardsExtraRenderer | null>(null);

/** 差し込む内容。提供がない、または何も返さないときは null */
export function useAxisCardsExtra(context: UiAxisCardsExtraContext): ReactNode {
  const render = useContext(AxisCardsExtraRendererContext);
  if (render === null) {
    return null;
  }
  return render(context) ?? null;
}
