import { BarChart3 } from "lucide-react";
import { useId, useMemo, useState } from "react";

import { Badge } from "../../shared/ui/Badge.js";
import { NoticeBar } from "../../shared/ui/NoticeBar.js";
import { SectionCard } from "../../shared/ui/SectionCard.js";
import type { UiQuestionSet } from "../values-v2/questionSets.js";
import { aggregateSurvey, SURVEY_BINS } from "./aggregate.js";
import type { SurveyBreakdown, SurveyShares } from "./aggregate.js";
import { fictionalSurveyRecords } from "./fictionalResponses.js";
import { DEFAULT_MIN_GROUP_SIZE } from "./surveyContract.js";

/*
 * 【試作】地域の傾向調査の集計の見本（行政に渡す表の形）。架空の記録だけを使う。実際の回答や、愛媛の実際の傾向ではない。
 * ローカル専用のプレビュー（values-v2-preview.html#survey-report）とテストだけが読み込む。公開のビルドに入らない。
 */

/** 見本に使う架空の回答者の数（人数が少ないときに区分が出なくなる様子を確かめる） */
export const FICTIONAL_SIZES = [8, 40, 400] as const;

type FictionalSize = (typeof FICTIONAL_SIZES)[number];

type SurveyReportPreviewProps = Readonly<{
  questionSet: UiQuestionSet;
  minGroupSize?: number;
}>;

function SharesCells({ shares }: Readonly<{ shares: SurveyShares | undefined }>) {
  return (
    <>
      {SURVEY_BINS.map(({ bin }) => (
        <td className="px-2 py-1.5 text-right tabular-nums" key={bin}>
          {shares === undefined ? "—" : `${shares[bin]}%`}
        </td>
      ))}
    </>
  );
}

function BreakdownTable({
  breakdown,
  caption,
  questionId,
  minGroupSize,
}: Readonly<{ breakdown: SurveyBreakdown; caption: string; questionId: string; minGroupSize: number }>) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] border-collapse text-sm" data-survey-table={breakdown.dimension}>
        <caption className="mb-2 text-left text-sm font-bold text-primary-dark">{caption}</caption>
        <thead>
          <tr className="border-b border-line text-left text-xs text-ink-soft">
            <th className="px-2 py-1.5" scope="col">
              区分
            </th>
            <th className="px-2 py-1.5 text-right" scope="col">
              人数
            </th>
            {SURVEY_BINS.map(({ bin, label }) => (
              <th className="px-2 py-1.5 text-right" key={bin} scope="col">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {breakdown.groups.map((group) => (
            <tr className="border-b border-line/60" data-survey-group={group.code} data-survey-status={group.status} key={group.code}>
              <th className="px-2 py-1.5 text-left font-bold" scope="row">
                {group.label}
              </th>
              {group.status === "PUBLISHED" ? (
                <>
                  <td className="px-2 py-1.5 text-right tabular-nums">{group.n}人</td>
                  <SharesCells shares={group.shares[questionId]} />
                </>
              ) : (
                <td className="px-2 py-1.5 text-ink-soft" colSpan={1 + SURVEY_BINS.length}>
                  {group.status === "EMPTY" ? "回答なし（0人）" : `表示しません（${minGroupSize}人未満の区分を守るため）`}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {breakdown.suppressedTotal === null ? null : (
        <p className="mt-1 text-xs leading-5 text-ink-soft">
          表示しない区分の合計: {breakdown.suppressedTotal}人（{minGroupSize}人未満の区分が1つだけのときは、計算で分からないよう、ほかの区分も表示しません）
        </p>
      )}
    </div>
  );
}

export function SurveyReportPreview({ questionSet, minGroupSize = DEFAULT_MIN_GROUP_SIZE }: SurveyReportPreviewProps) {
  const [size, setSize] = useState<FictionalSize>(400);
  const [questionId, setQuestionId] = useState(questionSet.questions[0]?.questionId ?? "");
  const selectId = useId();
  const report = useMemo(
    () =>
      aggregateSurvey(fictionalSurveyRecords(size, questionSet), {
        questionSetId: questionSet.setId,
        questionIds: questionSet.questions.map((question) => question.questionId),
        minGroupSize,
      }),
    [size, questionSet, minGroupSize],
  );
  const question = questionSet.questions.find((item) => item.questionId === questionId);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-black text-primary-dark">地域の傾向調査の集計（見本）</h1>
        <Badge>架空データ</Badge>
        <Badge>試作</Badge>
      </div>
      <NoticeBar>
        架空のデータで作った見本です。実際の回答や、愛媛の実際の傾向ではありません。自分から回答した人だけを集計する調査のため、本番でも、住民全体の考え方を表すものではなく参考の値です。
      </NoticeBar>

      <SectionCard icon={BarChart3} title="見本の条件">
        <div className="grid gap-3 text-sm leading-6">
          <fieldset>
            <legend className="font-bold text-ink">架空の回答者の数</legend>
            <div className="mt-1 flex flex-wrap gap-2">
              {FICTIONAL_SIZES.map((option) => (
                <label className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line px-4 font-bold" key={option}>
                  <input
                    checked={size === option}
                    className="size-4 accent-primary"
                    name="survey-report-size"
                    onChange={() => setSize(option)}
                    type="radio"
                    value={option}
                  />
                  {option}人
                </label>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-1">
            <label className="font-bold text-ink" htmlFor={selectId}>
              質問
            </label>
            <select
              className="min-h-11 rounded-lg border border-line bg-white px-3"
              id={selectId}
              onChange={(event) => setQuestionId(event.target.value)}
              value={questionId}
            >
              {questionSet.questions.map((item, index) => (
                <option key={item.questionId} value={item.questionId}>
                  {index + 1}問目（{item.themeLabel}）
                </option>
              ))}
            </select>
          </div>
          <p className="text-ink-soft">集計に出す区分の最小の人数: {minGroupSize}人（案）。年代と性別の組み合わせの表は、まだ作りません。</p>
        </div>
      </SectionCard>

      {question === undefined ? null : (
        <SectionCard title="質問">
          <p className="text-sm leading-6 text-ink">{question.situation}</p>
          <dl className="mt-2 grid gap-2 text-sm leading-6 sm:grid-cols-2">
            <div className="rounded-lg bg-surface p-2">
              <dt className="font-bold text-primary-dark">A</dt>
              <dd>{question.optionA.text}</dd>
            </div>
            <div className="rounded-lg bg-surface p-2">
              <dt className="font-bold text-primary-dark">B</dt>
              <dd>{question.optionB.text}</dd>
            </div>
          </dl>
        </SectionCard>
      )}

      <SectionCard title="集計の表">
        {report.status === "TOO_FEW" ? (
          <p className="text-sm leading-6 text-ink" data-survey-report="too-few">
            回答が{report.minGroupSize}人に満たないため、集計を表示しません。
          </p>
        ) : (
          <div className="grid gap-5" data-survey-report="published">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] border-collapse text-sm" data-survey-table="OVERALL">
                <caption className="mb-2 text-left text-sm font-bold text-primary-dark">全体</caption>
                <thead>
                  <tr className="border-b border-line text-left text-xs text-ink-soft">
                    <th className="px-2 py-1.5" scope="col">
                      区分
                    </th>
                    <th className="px-2 py-1.5 text-right" scope="col">
                      人数
                    </th>
                    {SURVEY_BINS.map(({ bin, label }) => (
                      <th className="px-2 py-1.5 text-right" key={bin} scope="col">
                        {label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr className="border-b border-line/60">
                    <th className="px-2 py-1.5 text-left font-bold" scope="row">
                      全体
                    </th>
                    <td className="px-2 py-1.5 text-right tabular-nums">{report.n}人</td>
                    <SharesCells shares={report.overall[questionId]} />
                  </tr>
                </tbody>
              </table>
            </div>
            <BreakdownTable breakdown={report.byAge} caption="年代別" minGroupSize={report.minGroupSize} questionId={questionId} />
            <BreakdownTable breakdown={report.byGender} caption="性別" minGroupSize={report.minGroupSize} questionId={questionId} />
          </div>
        )}
      </SectionCard>
    </div>
  );
}
