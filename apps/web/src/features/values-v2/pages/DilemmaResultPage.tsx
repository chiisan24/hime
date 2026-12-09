import { ArrowRight, Compass, ListChecks, Map as MapIcon, Radar, RotateCcw, Undo2 } from "lucide-react";
import { Fragment, useState } from "react";

import { Badge } from "../../../shared/ui/Badge.js";
import { NoticeBar } from "../../../shared/ui/NoticeBar.js";
import { SectionCard } from "../../../shared/ui/SectionCard.js";
import { ConfirmDialog } from "../../values/components/ConfirmDialog.js";
import { SECONDARY_BUTTON_CLASS, TEXT_BUTTON_CLASS } from "../../values/styles.js";
import { THEME_ICONS } from "../../values/themeIcons.js";
import { useHeadingFocus } from "../../values/useHeadingFocus.js";
import { analyzeValueAxes, contributionOf, SAMPLE_AXIS_VALUES, traceAxisAnswers } from "../axisAnalysis.js";
import { narrateAxis, shortDescriptionOf } from "../axisNarrative.js";
import type { AxisNarrative } from "../axisNarrative.js";
import { Disclosure } from "../components/Disclosure.js";
import { IssuePosition } from "../components/IssuePosition.js";
import { PROVISIONAL_AXES_FULL_TEXT, ProvisionalAxesNotice } from "../components/ProvisionalAxesNotice.js";
import { describeAxisValue, RadarReadingNotes, ValueAxisRadar } from "../components/ValueAxisRadar.js";
import { DILEMMA_PROMPT, DILEMMA_SCALE, UI_VALUE_AXES } from "../demoDilemmas.js";
import { axisSideCountOf, QUESTION_SET_LABELS, themesOf } from "../questionSets.js";
import { useAxisCardsExtra } from "../resultSlots.js";
import type { UiQuestionSetStatus } from "../questionSets.js";
import type {
  DilemmaAnswer,
  DilemmaAnswers,
  UiAxisAnalyzer,
  UiAxisDisplayValue,
  UiDilemmaQuestion,
  UiPolicyLinkRenderer,
  UiValueAxis,
} from "../uiTypes.js";
import { summarizeDilemmaAnswers } from "../useDilemmaAnswers.js";

type DilemmaResultPageProps = Readonly<{
  questions: readonly UiDilemmaQuestion[];
  answers: DilemmaAnswers;
  /** 質問セットの状態（架空のデモ、未承認の下書き、承認済み）。見出しの横の札をこれで決める */
  setStatus: UiQuestionSetStatus;
  /** 指定した問い（0始まり）に戻って答え直す。回答は残す */
  onEdit: (index: number) => void;
  /** 回答を消して、1問目からやり直す */
  onRestart: () => void;
  /** 価値観の6軸（この順番で描く。値の大きい順に並べ替えない） */
  axes?: readonly UiValueAxis[];
  /** 回答から価値観6軸を分析する関数。既定は axisAnalysis.ts の analyzeValueAxes */
  analyzeAxes?: UiAxisAnalyzer;
  /**
   * 「この分野の政策を見る」リンクを作る関数。渡されたときだけ、地域課題ごとの回答の振り返りにリンクを出す。
   * 渡さないと、リンクも説明の文も出さない（ルーターを使わない描画やプレビューのため）。
   * リンクは分野（テーマ）ごとに1つで、そのテーマのカードの下に出す（同じ分野の質問が2問以上あっても重ねない）。
   */
  renderPolicyLink?: UiPolicyLinkRenderer | undefined;
}>;

/** 折りたたみの「詳しい分析」の、軸ごとの回答の内訳（テーマごとの短い行）。強さと、計算に使った・使わなかったを示す */
function AxisBreakdown({ narrative }: Readonly<{ narrative: AxisNarrative }>) {
  if (narrative.rows.length === 0) {
    return null;
  }
  return (
    <div className="mt-2" data-axis-breakdown="true">
      <p className="text-xs font-bold text-ink-soft">回答の内訳</p>
      <ul className="mt-1 grid gap-0.5 text-xs leading-5 text-ink" role="list">
        {/* 行は質問ごと（質問の提示順で固定）。同じテーマの質問が2問以上あると、テーマ名だけではキーが重なる */}
        {narrative.rows.map((row, index) => (
          <li className={row.used ? "" : "text-ink-soft"} key={`${index}-${row.theme}`}>
            <span className="font-bold">{row.theme}</span>：{row.text}
          </li>
        ))}
      </ul>
      {narrative.offsetNote === null ? null : (
        <p className="mt-1 text-xs leading-5 text-ink-soft" data-axis-offset-note="true">
          {narrative.offsetNote}
        </p>
      )}
    </div>
  );
}

/** 政策比較へのリンクの文言（どの分野も同じ。回答によって変えない） */
const POLICY_LINK_LABEL = "この分野の政策を見る";

/** 1つの質問がこの軸に与えた寄与の短い表示。スキップと未回答は「計算に入れていません」とし、0と書かない */
function contributionLabelOf(answer: DilemmaAnswer | undefined, side: "A" | "B"): string {
  const value = contributionOf(answer, side);
  if (value === null) {
    return "計算に入れていません（回答なし）";
  }
  if (value === 0) {
    return "どちらにも動かしていません（同程度）";
  }
  const direction = value > 0 ? "この考え方の側" : "比べた相手の側";
  return `${direction}へ${Math.abs(value) === 2 ? "強く" : "やや"}`;
}

/**
 * 分析できた軸がどれも傾き0のとき（すべての質問でAを強く重視した場合など）に出す注記の書き出し。
 * 分析できた軸がないときと、0でない軸があるときは null（注記を出さない）
 */
function allZeroLeadOf(axes: readonly UiValueAxis[], values: readonly UiAxisDisplayValue[]): string | null {
  const determined = values.filter(
    (value): value is Extract<UiAxisDisplayValue, { state: "DETERMINED" }> => value.state === "DETERMINED",
  );
  if (determined.length === 0 || determined.some((value) => value.level !== 0)) {
    return null;
  }
  const everyAxisDetermined = axes.every((axis) => determined.some((value) => value.axisId === axis.axisId));
  return everyAxisDetermined
    ? "どの考え方も、傾きが0になりました。"
    : "分析できた考え方は、どれも傾きが0になりました。";
}

/** 回答の振り返りの文。回答の事実だけを述べ、性格や思想を推測しない */
function reflectionOf(answer: DilemmaAnswer | undefined): string {
  if (answer === undefined) {
    return "未回答です（回答なし）。";
  }
  if (answer === "SKIPPED") {
    return "スキップしました（回答なし）。";
  }
  const label = DILEMMA_SCALE.find((option) => option.code === answer)?.label ?? "";
  return `「${label}」を選びました。`;
}

/** 軸の説明に出す、その質問への回答の短い表示。スキップと未回答は「回答なし」とし、0点や中立にしない */
function answerLabelOf(answer: DilemmaAnswer | undefined): string {
  if (answer === undefined) {
    return "未回答（回答なし）";
  }
  if (answer === "SKIPPED") {
    return "スキップ（回答なし）";
  }
  return DILEMMA_SCALE.find((option) => option.code === answer)?.label ?? "";
}

/**
 * v2 の結果画面。上から、見出し → 価値観レーダー → 6つの考え方（軸ごとの結果と、折りたたみの「詳しい分析」）
 * → 地域課題ごとの回答の振り返り（1テーマ＝1枚のカード。答え直しと政策比較へのリンクを同じカードに置く）
 * → 回答を見直す・最初からやり直す操作。
 * 初期表示は短くし、長い説明（図の読み方、0の意味、軸ごとの質問と回答、計算のしかた、結果の限界）は折りたたむ。
 * 折りたたんでも文書には残るので、読み上げと検索の対象は変わらない。
 *
 * テーマの回答を合算せず、順位も付けない。スキップ・未回答は「回答なし」として0点に変えない。
 * 質問と6軸が暫定で中立性の点検前であることは、見出しの下に短く出す（ProvisionalAxesNotice）。全文は「詳しい分析」に置く。
 * 分析できた軸がどれも傾き0のときは、レーダーの上に、0は中立や「同程度」の意味ではないことを出す。
 *
 * レーダーの値は analyzeAxes が返す。
 * - ANALYZED: 回答から計算した値で描く（既定の analyzeValueAxes）。サンプルの値は混ぜない。
 * - INVALID : 入力に誤りがあるため、図を描かずに、表示できないことを示す（サンプルにも切り替えない）。
 * - PENDING : 差し替えた分析の関数が値を作らないときだけ、見本の値のサンプル表示にして、分析結果ではないと示す。
 */
export function DilemmaResultPage({
  questions,
  answers,
  setStatus,
  onEdit,
  onRestart,
  axes = UI_VALUE_AXES,
  analyzeAxes = analyzeValueAxes,
  renderPolicyLink,
}: DilemmaResultPageProps) {
  const headingRef = useHeadingFocus<HTMLHeadingElement>("dilemma-result", true);
  const [restartDialogOpen, setRestartDialogOpen] = useState(false);
  const summary = summarizeDilemmaAnswers(questions, answers);
  const analysis = analyzeAxes({ questions, axes, answers });
  const allZeroLead = analysis.status === "ANALYZED" ? allZeroLeadOf(axes, analysis.values) : null;
  const traces = traceAxisAnswers(questions, axes, answers);
  const badge = QUESTION_SET_LABELS[setStatus].badge;
  const themes = themesOf(questions);
  const axisLabels = new Map(axes.map((axis) => [axis.axisId, axis.label]));
  /** テーマごとの質問（質問の位置つき）。テーマは最初に出てくる順で、回答によって並べ替えない */
  const themeGroups = themes.map((theme) => ({
    theme,
    items: questions.flatMap((question, index) => (question.themeId === theme.themeId ? [{ question, index }] : [])),
  }));
  const valueOfAxis = (axisId: string) =>
    analysis.status === "ANALYZED" ? analysis.values.find((value) => value.axisId === axisId) : undefined;
  /** 分析できなかった（点線の）軸。理由は describeAxisValue が、スキップと未回答を分けて述べる */
  const undeterminedAxes =
    analysis.status === "ANALYZED"
      ? axes.filter((axis) => valueOfAxis(axis.axisId)?.state !== "DETERMINED")
      : [];
  /**
   * どの軸も考え方A側とB側に出る回数（仮データの6問は1、地域課題の下書きの12問は2）。
   * 軸ごとに回数が違う質問のときは null で、回数を述べる文を出さない（公開の画面では使えない質問。questionSets.ts）
   */
  const sideCount = axisSideCountOf(questions, axes);

  const statusParts = [
    summary.skipped > 0 ? `スキップ ${summary.skipped}問` : null,
    summary.unanswered > 0 ? `未回答 ${summary.unanswered}問` : null,
  ].filter((part): part is string => part !== null);

  /** 差し込み口（resultSlots.ts）の内容。公開の画面では提供がなく、null */
  const axisCardsExtra = useAxisCardsExtra({ questions, answers });

  /**
   * 折りたたみの「詳しい分析」。通常は「6つの考え方」のカードの下に置く。
   * 差し込み口（resultSlots.ts）に内容があるときは、その内容の後ろに、独立した枠で置く（カード → 差し込み → 詳しい分析の順）。
   */
  const detailedAnalysis = (className: string) => (
    <Disclosure className={className} data-detailed-analysis="true" summary="詳しい分析・計算根拠を見る">
      <div className="grid gap-5">
        <div>
          <h4 className="font-bold text-primary-dark">軸ごとの質問と、あなたの回答</h4>
          <p className="mt-1 text-ink-soft">
            {sideCount === null
              ? null
              : `どの軸も${sideCount * 2}つの質問に、${sideCount}回は考え方A、${sideCount}回は考え方Bとして出てきます。`}
            AとBに優劣はありません。
          </p>
          <ul className="mt-3 grid gap-3 md:grid-cols-2" role="list">
            {traces.map(({ axis, links }) => (
              <li
                className="rounded-[var(--radius-btn)] border border-line bg-white p-3"
                data-axis-trace={axis.axisId}
                key={axis.axisId}
              >
                <p className="font-bold text-primary-dark">{axis.label}</p>
                <p className="mt-1 text-xs leading-5 text-ink-soft">
                  <span className="font-bold">定義：</span>
                  {axis.definition}
                </p>
                {analysis.status === "ANALYZED" ? (
                  <p className="mt-1 text-xs leading-5 text-ink" data-axis-result={axis.axisId}>
                    <span className="text-ink-soft">分析：</span>
                    {describeAxisValue(valueOfAxis(axis.axisId))}
                  </p>
                ) : null}
                {analysis.status === "ANALYZED" ? (
                  <AxisBreakdown
                    narrative={narrateAxis({ axis, axes, value: valueOfAxis(axis.axisId), links })}
                  />
                ) : null}
                <ul className="mt-2 grid gap-2" role="list">
                  {links.map((link) => {
                    const option = link.side === "A" ? link.question.optionA : link.question.optionB;
                    const opposing = link.side === "A" ? link.question.optionB : link.question.optionA;
                    return (
                      <li
                        className="rounded-lg bg-surface px-3 py-2 text-xs leading-5 text-ink"
                        data-trace-answer={link.answer ?? "UNANSWERED"}
                        data-trace-question={link.question.questionId}
                        data-trace-side={link.side}
                        key={`${link.question.questionId}-${link.side}`}
                      >
                        <span className="font-bold text-primary-dark">{link.question.themeLabel}</span>
                        <span className="text-ink-soft">（考え方{link.side}）</span>
                        <span className="block">{option.text}</span>
                        <span className="block text-ink-soft">
                          比べた相手：考え方{link.side === "A" ? "B" : "A"}（
                          {axisLabels.get(opposing.valueAxisId) ?? opposing.valueAxisId}）
                        </span>
                        <span className="mt-0.5 block font-bold">
                          <span className="font-normal text-ink-soft">あなたの回答：</span>
                          {answerLabelOf(link.answer)}
                        </span>
                        {analysis.status === "ANALYZED" ? (
                          <span
                            className="block"
                            data-trace-contribution={contributionOf(link.answer, link.side) ?? "NONE"}
                          >
                            <span className="text-ink-soft">この軸への反映：</span>
                            {contributionLabelOf(link.answer, link.side)}
                          </span>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </div>

        {analysis.status === "ANALYZED" ? (
          <div>
            <h4 className="font-bold text-primary-dark">計算のしかた</h4>
            <p className="mt-1 text-ink-soft">
              各質問の回答を、その考え方の側を強く選ぶと+2、やや選ぶと+1、同程度は0とし、比べた相手の側を選ぶと符号が逆になります。軸ごとに、回答のある質問を平均して、5段階（−2〜+2）にしています。スキップ・未回答の質問は入れません（0点や「同程度」にはしていません）。
            </p>
          </div>
        ) : null}

        {analysis.status === "ANALYZED" ? (
          <div>
            <h4 className="font-bold text-primary-dark">図の読み方</h4>
            <div className="mt-1">
              <RadarReadingNotes />
            </div>
          </div>
        ) : null}

        {undeterminedAxes.length > 0 ? (
          <div data-undetermined-reasons="true">
            <h4 className="font-bold text-primary-dark">分析できなかった考え方</h4>
            <ul className="mt-1 grid gap-1" role="list">
              {undeterminedAxes.map((axis) => (
                <li key={axis.axisId}>
                  <span className="font-bold text-primary-dark">{axis.label}</span>：
                  {describeAxisValue(valueOfAxis(axis.axisId))}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div>
          <h4 className="font-bold text-primary-dark">この結果の限界</h4>
          <ul className="mt-1 grid list-disc gap-1 pl-5 text-ink-soft" role="list">
            <li>限られた数の質問への回答から出した参考です。回答を変えると、結果は変わります。</li>
            <li>{PROVISIONAL_AXES_FULL_TEXT}</li>
            <li>投票先の推奨ではありません。性格や政治思想を判定するものでもありません。</li>
          </ul>
        </div>
      </div>
    </Disclosure>
  );

  return (
    <div className="grid gap-4 md:gap-6">
      {/* 1. 診断結果の見出し */}
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <h1
            className="text-2xl font-black leading-tight tracking-tight text-primary-dark outline-none sm:text-3xl"
            ref={headingRef}
            tabIndex={-1}
          >
            あなたの価値観マップ
          </h1>
          {badge === null ? null : <Badge>{badge}</Badge>}
        </div>
        <p className="text-base leading-7 text-ink">
          {analysis.status === "ANALYZED"
            ? "回答から、6つの考え方の傾きを図にしました。"
            : "あなたの回答は、下で確かめられます。"}
        </p>
        <p className="text-sm font-bold text-ink-soft" role="status">
          {summary.total}問中{summary.answered}問に回答しました
          {statusParts.length > 0 ? <span className="font-normal">（{statusParts.join("、")}）</span> : null}
        </p>
        <NoticeBar>自己理解のための参考です。投票先の推奨や、性格・政治思想の判定ではありません。</NoticeBar>
        <ProvisionalAxesNotice compact />
      </div>

      {/* 2. 六角形の価値観レーダー（価値観の分析） */}
      <SectionCard
        aside={analysis.status === "PENDING" ? <Badge tone="primary">サンプル表示</Badge> : null}
        icon={Radar}
        title="価値観レーダー"
      >
        {analysis.status === "PENDING" ? (
          <>
            <NoticeBar className="mb-4">
              回答から価値観の傾きを計算する方法は、まだ決まっていません（準備中）。下の図は表示の見本（サンプル）で、あなたの回答から計算した結果ではありません。あなたの回答は、下の「6つの考え方」と「地域課題ごとの回答の振り返り」で確かめられます。
            </NoticeBar>
            <ValueAxisRadar axes={axes} sample values={SAMPLE_AXIS_VALUES} />
          </>
        ) : analysis.status === "INVALID" ? (
          <div data-radar-invalid="true">
            <NoticeBar>
              質問か回答のデータに誤りがあるため、価値観レーダーを表示できません。あなたの回答は、下の「地域課題ごとの回答の振り返り」で確かめられます。
            </NoticeBar>
          </div>
        ) : (
          <>
            {summary.skipped + summary.unanswered > 0 ? (
              <p className="mb-3 text-sm leading-6 text-ink-soft" data-radar-missing-note="true">
                スキップ・未回答の質問は、計算に入れていません。
              </p>
            ) : null}
            {allZeroLead === null ? null : (
              <div className="mb-4" data-radar-all-zero="true">
                <NoticeBar>
                  {allZeroLead}
                  これは選び方を差し引きした結果で、価値観が中立であることや、それぞれの質問で「同程度」を選んだことを意味しません。
                </NoticeBar>
                <Disclosure className="mt-1" summary="0になる理由" variant="plain">
                  たとえば、すべての質問で「Aを強く重視」を選ぶと、どの考え方も、強く選ばれた質問と、比べた相手が強く選ばれた質問が{sideCount === null ? "同じ数" : `${sideCount}問`}ずつになるため、打ち消し合って0になります。「同程度」を選んだ場合も同じ0になるため、0だけでは、どのように選んだかは分かりません。実際の選び方は、下の「地域課題ごとの回答の振り返り」で確かめられます。
                </Disclosure>
              </div>
            )}
            <ValueAxisRadar axes={axes} compact values={analysis.values} />
          </>
        )}
      </SectionCard>

      {/* 3. 6つの考え方（軸の意味と、あなたの結果）と、折りたたみの詳しい分析 */}
      <SectionCard icon={Compass} title="6つの考え方（価値観の軸）">
        <p className="mb-3 text-sm leading-6 text-ink-soft">図の6つの軸の意味と、あなたの回答から見られた考え方です。優劣や順位ではありません。</p>
        <ul className="grid gap-3 md:grid-cols-2 lg:grid-cols-3" role="list">
          {traces.map(({ axis, links }) => {
            const narrative =
              analysis.status === "ANALYZED"
                ? narrateAxis({ axis, axes, value: valueOfAxis(axis.axisId), links })
                : null;
            return (
              <li
                className={`flex flex-col rounded-[var(--radius-btn)] border bg-white p-4 sm:p-5 ${
                  analysis.status === "ANALYZED" && valueOfAxis(axis.axisId)?.state !== "DETERMINED"
                    ? "border-dashed border-ink-soft/60"
                    : "border-line"
                }`}
                data-axis-card={axis.axisId}
                data-axis-kind={narrative?.kind}
                key={axis.axisId}
              >
                <h3 className="text-lg font-black leading-snug text-primary-dark">{axis.label}</h3>
                <p className="mt-1 text-sm leading-6 text-ink-soft md:min-h-12" data-axis-meaning={axis.axisId}>
                  {shortDescriptionOf(axis)}
                </p>
                {narrative === null ? null : (
                  <div className="mt-3 border-t border-line pt-3">
                    <p className="text-base leading-7 text-ink" data-axis-detail={axis.axisId}>
                      {narrative.segments.map((segment, index) =>
                        segment.strong ? (
                          <strong className="font-bold" key={`${index}-${segment.text}`}>
                            {segment.text}
                          </strong>
                        ) : (
                          <Fragment key={`${index}-${segment.text}`}>{segment.text}</Fragment>
                        ),
                      )}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        {axisCardsExtra === null ? detailedAnalysis("mt-4") : null}
      </SectionCard>

      {/* 3b. 差し込み口（resultSlots.ts）。内容があるときだけ、6つの考え方のカードの直後に出し、詳しい分析はその後ろに置く */}
      {axisCardsExtra === null ? null : (
        <>
          {axisCardsExtra}
          <div className="rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)] sm:p-6">{detailedAnalysis("")}</div>
        </>
      )}

      {/* 4. 地域課題ごとの回答の振り返り。1テーマ＝1枚のカードで、答え直しと政策比較へのリンクを同じカードに置く */}
      <SectionCard icon={MapIcon} title="地域課題ごとの回答の振り返り">
        <p className="mb-3 text-sm leading-6 text-ink-soft">
          左（A）から右（B）への位置が、あなたの選び方です。順位や点数ではなく、テーマの回答は合計していません。
        </p>
        {renderPolicyLink === undefined ? null : (
          <p className="mb-4 text-sm leading-6 text-ink-soft" data-policy-links-note="true">
            「{POLICY_LINK_LABEL}」から、その分野の政策比較へ移れます。{themes.length}つの分野を、回答に関係なく同じ順番・同じ形で並べています。
            候補者の推薦や並べ替えはしません。政策比較のデータは架空です。
          </p>
        )}
        <ol className="grid gap-3 md:grid-cols-2" role="list">
          {themeGroups.map(({ theme, items }) => {
            const Icon = THEME_ICONS[theme.themeId];
            return (
              <li
                className="flex flex-col rounded-[var(--radius-btn)] border border-line bg-white p-4"
                data-theme-id={theme.themeId}
                key={theme.themeId}
              >
                <h3 className="flex items-center gap-1.5 text-base font-bold text-primary-dark">
                  <Icon aria-hidden="true" className="size-5 shrink-0 text-primary" />
                  {theme.themeLabel}
                </h3>
                <div className="mt-2 grid gap-4">
                  {items.map(({ question, index }) => {
                    const answer = answers[question.questionId];
                    const level = DILEMMA_SCALE.findIndex((option) => option.code === answer);
                    return (
                      <div
                        className={items.length > 1 ? "border-t border-line pt-3 first:border-t-0 first:pt-0" : ""}
                        data-answer={answer ?? "UNANSWERED"}
                        data-position={level >= 0 ? String(level) : "none"}
                        data-question-id={question.questionId}
                        key={question.questionId}
                      >
                        {items.length > 1 ? (
                          <p className="text-xs font-bold text-ink-soft">{index + 1}問目</p>
                        ) : null}
                        <dl className="mt-1 grid grid-cols-2 gap-2 text-xs leading-5">
                          {(
                            [
                              ["A", question.optionA],
                              ["B", question.optionB],
                            ] as const
                          ).map(([side, option]) => (
                            <div className="rounded-lg bg-surface p-2" key={side}>
                              <dt className="font-black text-primary-dark">{side}</dt>
                              <dd className="text-ink">{option.text}</dd>
                            </div>
                          ))}
                        </dl>
                        <IssuePosition value={answer} />
                        <p className="mt-2 text-sm font-bold leading-6 text-ink">{reflectionOf(answer)}</p>
                        <Disclosure className="mt-1" summary="状況と、2つの考え方の軸を見る" variant="plain">
                          <p>{question.situation}</p>
                          <p className="sr-only">{DILEMMA_PROMPT}</p>
                          <ul className="mt-1 grid gap-0.5 text-xs text-ink-soft" role="list">
                            {(
                              [
                                ["A", question.optionA],
                                ["B", question.optionB],
                              ] as const
                            ).map(([side, option]) => (
                              <li key={side}>
                                {side}の軸：{axisLabels.get(option.valueAxisId) ?? option.valueAxisId}
                              </li>
                            ))}
                          </ul>
                        </Disclosure>
                        <button
                          className={`${TEXT_BUTTON_CLASS} -ml-3`}
                          onClick={() => onEdit(index)}
                          type="button"
                        >
                          <Undo2 aria-hidden="true" className="size-4 shrink-0" />
                          この質問に答え直す
                          <span className="sr-only">
                            （{index + 1}問目・{question.themeLabel}）
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
                {/* 政策比較へのリンクは、テーマごとに1つ（質問が2問あっても重ねない）。スキップしたテーマにも出す */}
                {renderPolicyLink === undefined ? null : (
                  <div className="mt-auto pt-3">
                    {renderPolicyLink({
                      themeId: theme.themeId,
                      className: SECONDARY_BUTTON_CLASS,
                      children: (
                        <>
                          {POLICY_LINK_LABEL}
                          <span className="sr-only">（{theme.themeLabel}）</span>
                          <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
                        </>
                      ),
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </SectionCard>

      {/* 5. 回答の変更・最初からやり直す操作 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <button className={SECONDARY_BUTTON_CLASS} onClick={() => onEdit(0)} type="button">
          <ListChecks aria-hidden="true" className="size-4 shrink-0" />
          回答を見直す
        </button>
        <button className={SECONDARY_BUTTON_CLASS} onClick={() => setRestartDialogOpen(true)} type="button">
          <RotateCcw aria-hidden="true" className="size-4 shrink-0" />
          最初からやり直す
        </button>
      </div>

      <ConfirmDialog
        cancelLabel="結果に戻る"
        confirmLabel="回答を消して最初から"
        onCancel={() => setRestartDialogOpen(false)}
        onConfirm={() => {
          setRestartDialogOpen(false);
          onRestart();
        }}
        open={restartDialogOpen}
        title="最初からやり直しますか？"
      >
        今の回答は消えて、1問目に戻ります。回答を変えたいだけなら「この質問に答え直す」を使ってください。
      </ConfirmDialog>
    </div>
  );
}
