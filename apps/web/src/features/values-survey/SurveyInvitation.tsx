import { ClipboardList } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Badge } from "../../shared/ui/Badge.js";
import { NoticeBar } from "../../shared/ui/NoticeBar.js";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, TEXT_BUTTON_CLASS } from "../values/styles.js";
import type { UiQuestionSet } from "../values-v2/questionSets.js";
import type { DilemmaAnswers } from "../values-v2/uiTypes.js";
import {
  ageBandLabelOf,
  buildSurveyRecord,
  DEFAULT_MIN_GROUP_SIZE,
  genderLabelOf,
  SURVEY_AGE_BANDS,
  SURVEY_CONSENT_VERSION,
  SURVEY_GENDERS,
  surveySendBlockersOf,
} from "./surveyContract.js";
import type { SurveyAgeBand, SurveyGender, SurveySendBlocker } from "./surveyContract.js";

/*
 * 【試作】地域の傾向調査（任意・匿名）への協力のお願い。診断の結果画面の下に、診断とは別のカードとして出す。
 * 流れ: お願い → 説明と同意 → 年代と性別 → 送る内容の確認 → 終わり。どこでやめても何も送らない。
 * 試作では、最後まで進んでも送らない（受け付ける仕組みと承認がない。surveySendBlockersOf）。
 * 説明の文は下書き（同意の文の承認 S2 の前）。提供先、保存期間、問い合わせ先は決まっていない。
 * この部品は、ローカル専用のプレビューとテストだけが読み込む（公開のビルドに入らない）。
 */

type Step = "invite" | "consent" | "attributes" | "confirm" | "declined" | "done";

type SurveyInvitationProps = Readonly<{
  questionSet: UiQuestionSet;
  answers: DilemmaAnswers;
  /** 集計に出す区分の最小の人数（説明の文に書く） */
  minGroupSize?: number;
}>;

/** 説明と同意の画面に出す項目（下書き。承認 S2 の前） */
export function consentItemsOf(minGroupSize: number, questionCount: number): readonly Readonly<{ title: string; body: string }>[] {
  return [
    {
      title: "目的",
      body: "愛媛の行政（提供先は決まっていません）が、地域課題についての考え方の傾向を、年代別・性別に参考として知るために使います。",
    },
    {
      title: "送るもの",
      body: `年代と性別（どちらも「回答しない」を選べます）、この診断の${questionCount}問の回答（スキップを含みます）、同意した説明の版、質問のまとまりの名前です。`,
    },
    {
      title: "送らないもの",
      body: "氏名、連絡先、住所や住んでいる市町、自由に書いた文、6つの考え方の結果は送りません。端末を見分ける情報やIPアドレスは記録しない仕組みにします。",
    },
    {
      title: "使い方",
      body: `回答は集計してから行政に渡します。1件ずつの回答は渡しません。${minGroupSize}人に満たない区分の数は出しません。候補者や政党の支持はたずねず、特定の候補者や政党の活動には使いません。`,
    },
    {
      title: "取り消し",
      body: "名前などで回答を見分けられないため、送った後で、自分の回答だけを取り消したり消したりすることはできません。",
    },
    {
      title: "保存期間と問い合わせ先",
      body: "決まっていません（試作）。",
    },
    {
      title: "対象と任意であること",
      body: "18歳以上の方が対象です。協力するかどうかは自由で、協力しなくても診断の結果は変わらず見られます。",
    },
  ];
}

/** 送れない理由の説明（試作の表示） */
const BLOCKER_TEXT: Readonly<Record<SurveySendBlocker, string>> = {
  QUESTION_SET_NOT_APPROVED: "質問がまだ承認されていません",
  QUESTION_SET_NOT_PUBLISHABLE: "質問の承認の記録がそろっていません",
  COLLECTION_NOT_APPROVED: "回答を受け付ける仕組みと、その承認がまだありません",
};

export function SurveyInvitation({ questionSet, answers, minGroupSize = DEFAULT_MIN_GROUP_SIZE }: SurveyInvitationProps) {
  const [step, setStep] = useState<Step>("invite");
  const [ageBand, setAgeBand] = useState<SurveyAgeBand | null>(null);
  const [gender, setGender] = useState<SurveyGender | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const movedRef = useRef(false);
  const headingId = useId();
  const missingId = useId();

  // 段階が変わったら、その段階の見出しへフォーカスを移す（最初の表示では動かさない）
  useEffect(() => {
    if (movedRef.current) {
      headingRef.current?.focus();
    }
  }, [step]);

  const goTo = (next: Step) => {
    movedRef.current = true;
    setShowMissing(false);
    setStep(next);
  };
  const blockers = surveySendBlockersOf(questionSet);
  const record =
    ageBand === null || gender === null ? null : buildSurveyRecord({ questionSet, answers, ageBand, gender });
  const questionCount = questionSet.questions.length;
  const answeredCount = questionSet.questions.filter((question) => {
    const answer = answers[question.questionId];
    return answer !== undefined && answer !== "SKIPPED";
  }).length;

  const title =
    step === "consent"
      ? "調査の説明と同意"
      : step === "attributes"
        ? "年代と性別"
        : step === "confirm"
          ? "送る内容の確認"
          : step === "done"
            ? "ご協力ありがとうございました"
            : "地域の傾向調査への協力のお願い（任意）";

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[var(--radius-card)] border-2 border-dashed border-primary/60 bg-white p-4 shadow-[var(--shadow-card)] sm:p-6"
      data-survey-step={step}
    >
      <div className="flex flex-wrap items-center gap-2">
        <ClipboardList aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <h2 className="text-lg font-bold text-primary-dark outline-none sm:text-xl" id={headingId} ref={headingRef} tabIndex={-1}>
          {title}
        </h2>
        <Badge>試作（送信しません）</Badge>
      </div>

      {step === "invite" ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm leading-6 text-ink">
            この診断とは別に、地域課題についての考え方の傾向を行政が知るための調査に、匿名で協力できます。協力しなくても、診断の結果はそのまま見られます。
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <button className={SECONDARY_BUTTON_CLASS} onClick={() => goTo("consent")} type="button">
              説明を読む
            </button>
          </div>
        </div>
      ) : null}

      {step === "consent" ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm leading-6 text-ink">
            次の説明を読んで、協力するかどうかを選んでください。説明は下書きです（版: {SURVEY_CONSENT_VERSION}）。
          </p>
          <dl className="grid gap-2 text-sm leading-6" data-survey-consent="true">
            {consentItemsOf(minGroupSize, questionCount).map((item) => (
              <div className="rounded-lg bg-surface px-3 py-2" key={item.title}>
                <dt className="font-bold text-primary-dark">{item.title}</dt>
                <dd className="text-ink">{item.body}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <button className={PRIMARY_BUTTON_CLASS} onClick={() => goTo("attributes")} type="button">
              同意して回答する
            </button>
            <button className={SECONDARY_BUTTON_CLASS} onClick={() => goTo("declined")} type="button">
              協力しない
            </button>
          </div>
        </div>
      ) : null}

      {step === "attributes" ? (
        <div className="mt-3 grid gap-4">
          <p className="text-sm leading-6 text-ink">どちらも「回答しない」を選べます。選んだ内容は、次の画面で確かめてから送ります。</p>
          <fieldset className="grid gap-2" aria-describedby={showMissing ? missingId : undefined}>
            <legend className="mb-1 text-base font-bold text-ink">年代</legend>
            <div className="flex flex-wrap gap-2">
              {SURVEY_AGE_BANDS.map((band) => (
                <label
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-bold text-ink has-[:checked]:border-primary has-[:checked]:bg-primary-light"
                  key={band.code}
                >
                  <input
                    checked={ageBand === band.code}
                    className="size-4 accent-primary"
                    name="survey-age-band"
                    onChange={() => setAgeBand(band.code)}
                    type="radio"
                    value={band.code}
                  />
                  {band.label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset className="grid gap-2" aria-describedby={showMissing ? missingId : undefined}>
            <legend className="mb-1 text-base font-bold text-ink">性別</legend>
            <div className="flex flex-wrap gap-2">
              {SURVEY_GENDERS.map((option) => (
                <label
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-bold text-ink has-[:checked]:border-primary has-[:checked]:bg-primary-light"
                  key={option.code}
                >
                  <input
                    checked={gender === option.code}
                    className="size-4 accent-primary"
                    name="survey-gender"
                    onChange={() => setGender(option.code)}
                    type="radio"
                    value={option.code}
                  />
                  {option.label}
                </label>
              ))}
            </div>
          </fieldset>
          {showMissing ? (
            <p className="text-sm font-bold leading-6 text-accent-dark" id={missingId} role="alert">
              年代と性別を、それぞれ1つ選んでください（「回答しない」も選べます）。
            </p>
          ) : null}
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <button
              className={PRIMARY_BUTTON_CLASS}
              onClick={() => {
                if (record === null) {
                  setShowMissing(true);
                  return;
                }
                goTo("confirm");
              }}
              type="button"
            >
              送る内容を確かめる
            </button>
            <button className={TEXT_BUTTON_CLASS} onClick={() => goTo("declined")} type="button">
              協力をやめる
            </button>
          </div>
        </div>
      ) : null}

      {step === "confirm" && record !== null ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm leading-6 text-ink">次の内容を送ります。これ以外は送りません。</p>
          <dl className="grid gap-2 text-sm leading-6 sm:grid-cols-2" data-survey-confirm="true">
            <div className="rounded-lg bg-surface px-3 py-2">
              <dt className="font-bold text-primary-dark">年代</dt>
              <dd className="text-ink">{ageBandLabelOf(record.ageBand)}</dd>
            </div>
            <div className="rounded-lg bg-surface px-3 py-2">
              <dt className="font-bold text-primary-dark">性別</dt>
              <dd className="text-ink">{genderLabelOf(record.gender)}</dd>
            </div>
            <div className="rounded-lg bg-surface px-3 py-2">
              <dt className="font-bold text-primary-dark">診断の回答</dt>
              <dd className="text-ink">
                {questionCount}問（回答{answeredCount}問、スキップ{questionCount - answeredCount}問）
              </dd>
            </div>
            <div className="rounded-lg bg-surface px-3 py-2">
              <dt className="font-bold text-primary-dark">質問のまとまりと説明の版</dt>
              <dd className="break-all text-ink">
                {record.questionSetId}／{record.consentVersion}
              </dd>
            </div>
          </dl>
          <NoticeBar>
            試作のため、送信しません（{blockers.map((blocker) => BLOCKER_TEXT[blocker]).join("。")}）。
          </NoticeBar>
          <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <button className={PRIMARY_BUTTON_CLASS} onClick={() => goTo("done")} type="button">
              この内容で送る（試作のため送信しません）
            </button>
            <button className={SECONDARY_BUTTON_CLASS} onClick={() => goTo("attributes")} type="button">
              戻って直す
            </button>
            <button className={TEXT_BUTTON_CLASS} onClick={() => goTo("declined")} type="button">
              協力をやめる
            </button>
          </div>
        </div>
      ) : null}

      {step === "done" && record !== null ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm leading-6 text-ink" role="status">
            これは試作のため、回答はどこにも送っていません。
          </p>
          <details className="rounded-lg bg-surface px-3 py-2 text-sm">
            <summary className="cursor-pointer font-bold text-primary-dark">送る予定だった記録（試作の確認用）</summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-all text-xs leading-5" data-survey-record="true">
              {JSON.stringify(record, null, 2)}
            </pre>
          </details>
        </div>
      ) : null}

      {step === "declined" ? (
        <div className="mt-3 grid gap-3">
          <p className="text-sm leading-6 text-ink" role="status">
            協力しないことにしました。何も送っていません。診断の結果は、上でそのまま見られます。
          </p>
          <div>
            <button className={TEXT_BUTTON_CLASS} onClick={() => goTo("consent")} type="button">
              説明をもう一度読む
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
