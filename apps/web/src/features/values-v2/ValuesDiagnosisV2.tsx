import { TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { analyzeValueAxes } from "./axisAnalysis.js";
import {
  ResultBottomGuide,
  SaveResultCard,
  SavedResultQuestionFooter,
  SavedResultStartNotice,
} from "./components/SavedResultPanels.js";
import { UI_VALUE_AXES } from "./demoDilemmas.js";
import { DilemmaQuestionPage } from "./pages/DilemmaQuestionPage.js";
import { DilemmaResultPage } from "./pages/DilemmaResultPage.js";
import { DilemmaStartPage } from "./pages/DilemmaStartPage.js";
import { PUBLIC_QUESTION_SET, QUESTION_SET_LABELS } from "./questionSets.js";
import type { UiQuestionSet } from "./questionSets.js";
import { sameAnswers, useSavedResult } from "./savedResult.js";
import type { DilemmaAnswers, UiAxisAnalyzer, UiDilemmaQuestion, UiPolicyLinkRenderer, UiValueAxis } from "./uiTypes.js";
import { useDilemmaAnswers } from "./useDilemmaAnswers.js";

/** 結果画面の下に、診断とは別の内容を足すときに受け取るもの（今は、ローカル専用のプレビューの調査の試作だけが使う） */
export type UiResultExtraContext = Readonly<{
  questionSet: UiQuestionSet;
  answers: DilemmaAnswers;
}>;

/*
 * 地域価値観診断（v2）の流れ（開始 → 質問 → 結果）。
 * - v1（features/values）とは独立した部品。/values（正式な入口）と /values/v2（互換ルート）に、同じ画面として登録している
 *   （2026-11-30 の統合。records/values-diagnosis-integration.md）。v1 の画面はルートから外した（コードとテストは残す）。
 * - URL は変えず、画面の中の状態で切り替える。回答はこの部品の state にだけ持つ。enableSavedResult のときだけ、
 *   利用者が結果画面で選ぶと、この端末に保存する（savedResult.ts）。開始画面から、保存した結果を開ける。
 * - 質問は質問セット（questionSets.ts）から取る。既定は公開の画面用の PUBLIC_QUESTION_SET（A5〜A7 の承認までは
 *   架空の DEMO）。未承認の下書き（DRAFT）は、テストとローカル専用のプレビューだけが渡す。
 * - 結果画面の価値観レーダーの値は analyzeAxes が回答から作る。既定の analyzeValueAxes（axisAnalysis.ts）は、
 *   回答から6軸を計算する。答え直すと、結果画面を開くたびに今の回答から計算し直す（前の結果を持ち越さない）。
 * - 結果画面から答え直すとき（editing）は、質問画面に「結果に戻る」を出し、残りの質問を通らずに結果へ戻れる。
 *   前後の質問へ移っても答え直しのまま。最初からやり直す・診断をやめると、答え直しではなくなる。
 */

type Step =
  | Readonly<{ kind: "start" }>
  /** editing: 結果画面から答え直しているか */
  | Readonly<{ kind: "question"; index: number; editing: boolean }>
  | Readonly<{ kind: "result" }>;

type ValuesDiagnosisV2Props = Readonly<{
  /** 使う質問セット。既定は公開の画面用（PUBLIC_QUESTION_SET） */
  questionSet?: UiQuestionSet;
  /** 価値観の6軸（レーダーの軸の順番） */
  axes?: readonly UiValueAxis[];
  /** 回答から価値観6軸を分析する関数。既定は analyzeValueAxes */
  analyzeAxes?: UiAxisAnalyzer;
  /**
   * 結果画面の「この分野の政策を見る」リンクを作る関数。ルートを組み立てる側（app/visitor・app/analyst の routes.tsx）が渡す。
   * 渡さないと、結果画面にリンクを出さない（この部品は React Router を使わない）。
   */
  renderPolicyLink?: UiPolicyLinkRenderer | undefined;
  /**
   * 結果画面の下に、診断とは別の内容（地域の傾向調査の試作など）を出す関数。
   * 公開の画面（app/visitor・app/analyst の routes.tsx）は渡さない。渡さないと、何も足さない。
   */
  renderResultExtra?: ((context: UiResultExtraContext) => ReactNode) | undefined;
  /**
   * 質問画面の状況文の上に、質問についての補足（ローカル専用のプレビューの、地域の根拠の札など）を出す関数。
   * 公開の画面は渡さない。渡さないと、何も足さない。
   */
  renderQuestionExtra?: ((question: UiDilemmaQuestion) => ReactNode) | undefined;
  /**
   * 結果画面の最後に出す、次に進む先。公開の画面（app/visitor・app/analyst の routes.tsx）は、候補者との相違点を見る案内
   * （app/public/candidateDifference.tsx）を渡す。渡さないと、何も足さない。
   */
  renderResultNextStep?: ((context: UiResultExtraContext) => ReactNode) | undefined;
  /** 回答を消したとき（最初からやり直す・診断をやめる）に呼ぶ。候補者の画面に渡した回答も、あわせて消すために使う */
  onAnswersCleared?: (() => void) | undefined;
  /**
   * 結果をこの端末に保存する操作と、保存した結果の表示を出すか（savedResult.ts。Requirement 9 の基準4。初めは保存しない）。
   * 公開の画面（app/visitor・app/analyst の routes.tsx）は true を渡す。渡さないと、保存の操作も、保存した結果の表示も出さない。
   */
  enableSavedResult?: boolean | undefined;
}>;

/** 結果画面の最後の欄（保存と、候補者との比較）。上の案内の「最後へ移動」の行き先 */
const RESULT_BOTTOM_ID = "values-result-bottom";

/** 架空データ・下書きの常時表示（v1 と同じ見た目。768px以上は共通ナビの下に固定） */
function DataStatusBanner({ text }: Readonly<{ text: string }>) {
  return (
    <p
      className="sticky top-0 z-30 -mx-4 mb-4 flex items-center justify-center gap-1.5 border-b border-accent/40 bg-accent-light px-4 py-1.5 text-center text-xs font-bold leading-5 text-accent-dark sm:-mx-6 md:top-[61px] lg:-mx-8"
      role="note"
    >
      <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
      {text}
    </p>
  );
}

/** 回答があるあいだ、再読み込み・タブを閉じる操作でブラウザー標準の確認を出す */
function useLeaveGuard(active: boolean) {
  useEffect(() => {
    if (!active) {
      return;
    }
    const handle = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", handle);
    return () => window.removeEventListener("beforeunload", handle);
  }, [active]);
}

export function ValuesDiagnosisV2({
  questionSet = PUBLIC_QUESTION_SET,
  axes = UI_VALUE_AXES,
  analyzeAxes = analyzeValueAxes,
  renderPolicyLink,
  renderResultExtra,
  renderQuestionExtra,
  renderResultNextStep,
  onAnswersCleared,
  enableSavedResult = false,
}: ValuesDiagnosisV2Props) {
  const { answers, answer, skip, reset, load } = useDilemmaAnswers();
  const [step, setStep] = useState<Step>({ kind: "start" });
  const [hasMoved, setHasMoved] = useState(false);
  const { questions, status } = questionSet;
  const banner = QUESTION_SET_LABELS[status].banner;
  const total = questions.length;
  const saved = useSavedResult(questionSet);
  // 保存した結果と同じ回答なら、再読み込みしても失われないので、離れるときの確認を出さない
  const unchangedFromSaved = enableSavedResult && saved.state === "USABLE" && sameAnswers(saved.answers, answers);

  useLeaveGuard(Object.keys(answers).length > 0 && !unchangedFromSaved);

  const goTo = (next: Step) => {
    setHasMoved(true);
    setStep(next);
  };
  const advanceFrom = (index: number, editing: boolean) =>
    goTo(index + 1 >= total ? { kind: "result" } : { kind: "question", index: index + 1, editing });

  let screen;
  if (step.kind === "start") {
    screen = (
      <>
        {enableSavedResult ? (
          <SavedResultStartNotice
            onOpen={(savedAnswers) => {
              load(savedAnswers);
              goTo({ kind: "result" });
            }}
            questionSet={questionSet}
          />
        ) : null}
        <DilemmaStartPage
          canSave={enableSavedResult}
          focusHeading={hasMoved}
          onStart={() => goTo({ kind: "question", index: 0, editing: false })}
          questions={questions}
          setStatus={status}
        />
      </>
    );
  } else if (step.kind === "question") {
    const question = questions[step.index];
    const page =
      question === undefined ? null : (
        <DilemmaQuestionPage
          answer={answers[question.questionId]}
          extra={renderQuestionExtra?.(question)}
          onAnswer={answer}
          onNext={() => advanceFrom(step.index, step.editing)}
          onPrevious={() =>
            goTo({ kind: "question", index: Math.max(0, step.index - 1), editing: step.editing })
          }
          onQuit={() => {
            reset();
            onAnswersCleared?.();
            goTo({ kind: "start" });
          }}
          onReturnToResult={step.editing ? () => goTo({ kind: "result" }) : undefined}
          onSkip={(questionId) => {
            skip(questionId);
            advanceFrom(step.index, step.editing);
          }}
          position={step.index + 1}
          question={question}
          total={total}
        />
      );
    screen = (
      <>
        {page}
        {enableSavedResult ? <SavedResultQuestionFooter questionSet={questionSet} /> : null}
      </>
    );
  } else {
    screen = (
      <DilemmaResultPage
        analyzeAxes={analyzeAxes}
        answers={answers}
        axes={axes}
        onEdit={(index) => goTo({ kind: "question", index, editing: true })}
        onRestart={() => {
          reset();
          onAnswersCleared?.();
          goTo({ kind: "question", index: 0, editing: false });
        }}
        questions={questions}
        renderPolicyLink={renderPolicyLink}
        setStatus={status}
      />
    );
    const nextStep = renderResultNextStep?.({ questionSet, answers });
    const extra = renderResultExtra?.({ questionSet, answers });
    const hasNextStep = nextStep !== undefined && nextStep !== null;
    const hasExtra = extra !== undefined && extra !== null;
    const hasBottom = hasNextStep || enableSavedResult;
    if (hasBottom || hasExtra) {
      screen = (
        <>
          {hasBottom ? <ResultBottomGuide canCompare={hasNextStep} canSave={enableSavedResult} targetId={RESULT_BOTTOM_ID} /> : null}
          {screen}
          {hasBottom ? (
            <div className="mt-4 flex scroll-mt-24 flex-col gap-4 outline-none md:mt-6" id={RESULT_BOTTOM_ID} tabIndex={-1}>
              {enableSavedResult ? (
                <div data-result-save="true">
                  <SaveResultCard answers={answers} questionSet={questionSet} />
                </div>
              ) : null}
              {hasNextStep ? <div data-result-next-step="true">{nextStep}</div> : null}
            </div>
          ) : null}
          {hasExtra ? (
            <div className="mt-4 md:mt-6" data-result-extra="true">
              {extra}
            </div>
          ) : null}
        </>
      );
    }
  }

  return (
    <div>
      {banner === null ? null : <DataStatusBanner text={banner} />}
      {screen}
    </div>
  );
}
