import { ClipboardList, Lock } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Badge } from "../../shared/ui/Badge.js";
import { PRIMARY_BUTTON_CLASS, SECONDARY_BUTTON_CLASS, TEXT_BUTTON_CLASS } from "../values/styles.js";
import { Disclosure } from "../values-v2/components/Disclosure.js";
import type { UiQuestionSet } from "../values-v2/questionSets.js";
import type { DilemmaAnswers } from "../values-v2/uiTypes.js";
import { consentItemsOf } from "./SurveyInvitation.js";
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
 * 【試作】地域の未来を考えるアンケート（任意・匿名）。診断の結果画面で、6つの考え方のカードのすぐ後ろに出す。
 * 既存の試作（SurveyInvitation.tsx。段階を進める形）はそのまま残し、これは、気づきやすい配置と、短い表示のための別の画面。
 * 年代・性別の選択肢、記録の形、説明の文（同意の説明の下書き）、送れない理由の判定は、既存の試作のものをそのまま使う。
 *
 * - 協力する／しない を同じ重さで選べる。協力しなくても、診断の結果はそのまま見られる（結果の上にかぶせず、その場で開く）。
 * - 年代・性別の欄は、「アンケートに協力する」を選んだときだけ出す。どちらも「回答しない」を選べる。
 * - 試作のため、回答は送らず、ブラウザーにも保存しない（受け付ける仕組みと承認がない。surveySendBlockersOf、
 *   SURVEY_COLLECTION_APPROVED = false）。選んだ内容は、この画面の中だけにある。
 * - この部品は、ローカル専用のプレビューとテストだけが読み込む（公開のビルドに入らない）。
 */

type Step = "choose" | "answer" | "done" | "declined";

type SurveyPanelProps = Readonly<{
  questionSet: UiQuestionSet;
  answers: DilemmaAnswers;
  /** 集計に出す区分の最小の人数（説明の文に書く） */
  minGroupSize?: number;
}>;

/** 送れない理由の説明（試作の表示。SurveyInvitation.tsx と同じ言い方） */
const BLOCKER_TEXT: Readonly<Record<SurveySendBlocker, string>> = {
  QUESTION_SET_NOT_APPROVED: "質問がまだ承認されていません",
  QUESTION_SET_NOT_PUBLISHABLE: "質問の承認の記録がそろっていません",
  COLLECTION_NOT_APPROVED: "回答を受け付ける仕組みと、その承認がまだありません",
};

/** 見出しの下に並べる、短い4つのお知らせ（任意、利用目的、試作版、送信・保存しない） */
const POINTS: readonly Readonly<{ key: string; title: string; body: string }>[] = [
  { key: "optional", title: "任意です", body: "協力しなくても、診断の結果はそのまま見られます。" },
  { key: "purpose", title: "使いみち", body: "地域の課題や、住民の考え方を知るための参考です。" },
  { key: "prototype", title: "試作版です", body: "いまは、画面を確かめるための試作です。" },
  { key: "nosend", title: "送信・保存なし", body: "回答は、送信も保存もしません。" },
];

const CHOICE_LABEL_CLASS =
  "inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border border-line bg-white px-4 text-sm font-bold text-ink has-[:checked]:border-primary has-[:checked]:bg-primary-light has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary";

export function SurveyPanel({ questionSet, answers, minGroupSize = DEFAULT_MIN_GROUP_SIZE }: SurveyPanelProps) {
  const [step, setStep] = useState<Step>("choose");
  const [ageBand, setAgeBand] = useState<SurveyAgeBand | null>(null);
  const [gender, setGender] = useState<SurveyGender | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const movedRef = useRef(false);
  const headingId = useId();
  const missingId = useId();

  // 段階が変わったら、その段階の案内へフォーカスを移す（最初の表示では動かさない。結果の閲覧を邪魔しない）
  useEffect(() => {
    if (movedRef.current) {
      statusRef.current?.focus();
    }
  }, [step]);

  const goTo = (next: Step) => {
    movedRef.current = true;
    setShowMissing(false);
    setStep(next);
  };

  const questionCount = questionSet.questions.length;
  const record =
    ageBand === null || gender === null ? null : buildSurveyRecord({ questionSet, answers, ageBand, gender });
  const blockers = surveySendBlockersOf(questionSet);

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-[var(--radius-card)] border-2 border-primary/50 bg-primary-light p-4 shadow-[var(--shadow-card)] sm:p-6"
      data-survey-panel="true"
      data-survey-step={step}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <ClipboardList aria-hidden="true" className="mt-1 size-6 shrink-0 text-primary" />
          <h2 className="min-w-0 text-lg font-black text-primary-dark sm:text-xl" id={headingId}>
            地域の未来を考えるアンケート
          </h2>
        </div>
        <Badge tone="primary">任意</Badge>
        <Badge>試作版</Badge>
      </div>

      <p className="mt-2 text-sm leading-6 text-ink">
        あなたの回答を、地域の課題や住民の考え方を知るための参考にする仕組みを検討しています。
      </p>

      <ul className="mt-3 grid gap-2 sm:grid-cols-2" data-survey-points="true" role="list">
        {POINTS.map((point) => (
          <li className="flex items-start gap-2 rounded-[var(--radius-btn)] bg-white px-3 py-2" key={point.key}>
            {point.key === "nosend" ? (
              <Lock aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
            ) : (
              <span aria-hidden="true" className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />
            )}
            <p className="text-sm leading-6 text-ink">
              <span className="font-bold text-primary-dark">{point.title}。</span>
              {point.body}
            </p>
          </li>
        ))}
      </ul>

      <Disclosure className="mt-2" summary="くわしい説明を読む（下書き）" variant="plain">
        <p className="mb-2 text-xs text-ink-soft">説明は下書きです（版: {SURVEY_CONSENT_VERSION}）。</p>
        <dl className="grid gap-2" data-survey-consent="true">
          {consentItemsOf(minGroupSize, questionCount).map((item) => (
            <div className="rounded-lg bg-white px-3 py-2" key={item.title}>
              <dt className="font-bold text-primary-dark">{item.title}</dt>
              <dd className="text-ink">{item.body}</dd>
            </div>
          ))}
        </dl>
      </Disclosure>

      {step === "choose" ? (
        <div className="mt-4 flex flex-col gap-3 sm:flex-row" data-survey-choices="true">
          <button className={`${PRIMARY_BUTTON_CLASS} w-full sm:w-auto`} onClick={() => goTo("answer")} type="button">
            アンケートに協力する
          </button>
          <button className={`${SECONDARY_BUTTON_CLASS} w-full sm:w-auto`} onClick={() => goTo("declined")} type="button">
            今回は協力しない
          </button>
        </div>
      ) : null}

      {step === "answer" ? (
        <div className="mt-4 grid gap-4 rounded-[var(--radius-btn)] bg-white p-4" data-survey-form="true">
          <p className="text-sm font-bold leading-6 text-primary-dark" ref={statusRef} tabIndex={-1}>
            ご協力ありがとうございます。年代と性別を選んでください（どちらも「回答しない」を選べます）。
          </p>
          <fieldset aria-describedby={showMissing ? missingId : undefined} className="grid gap-2">
            <legend className="mb-1 text-base font-bold text-ink">年代</legend>
            <div className="flex flex-wrap gap-2">
              {SURVEY_AGE_BANDS.map((band) => (
                <label className={CHOICE_LABEL_CLASS} key={band.code}>
                  <input
                    checked={ageBand === band.code}
                    className="size-4 accent-primary"
                    name="survey-panel-age-band"
                    onChange={() => setAgeBand(band.code)}
                    type="radio"
                    value={band.code}
                  />
                  {band.label}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset aria-describedby={showMissing ? missingId : undefined} className="grid gap-2">
            <legend className="mb-1 text-base font-bold text-ink">性別</legend>
            <div className="flex flex-wrap gap-2">
              {SURVEY_GENDERS.map((option) => (
                <label className={CHOICE_LABEL_CLASS} key={option.code}>
                  <input
                    checked={gender === option.code}
                    className="size-4 accent-primary"
                    name="survey-panel-gender"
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
              className={`${PRIMARY_BUTTON_CLASS} w-full sm:w-auto`}
              onClick={() => {
                if (record === null) {
                  setShowMissing(true);
                  return;
                }
                goTo("done");
              }}
              type="button"
            >
              回答する
            </button>
            <button className={`${TEXT_BUTTON_CLASS} w-full sm:w-auto`} onClick={() => goTo("declined")} type="button">
              協力をやめる
            </button>
          </div>
          <p className="flex items-center gap-1.5 text-xs leading-5 text-ink-soft">
            <Lock aria-hidden="true" className="size-3.5 shrink-0" />
            試作のため、「回答する」を押しても、回答は送信も保存もしません。
          </p>
        </div>
      ) : null}

      {step === "done" && record !== null ? (
        <div className="mt-4 grid gap-3 rounded-[var(--radius-btn)] bg-white p-4" data-survey-done="true">
          <p className="text-sm font-bold leading-6 text-primary-dark" ref={statusRef} role="status" tabIndex={-1}>
            ご協力ありがとうございます。これは試作のため、回答はどこにも送っていません（保存もしていません）。
          </p>
          <dl className="grid gap-2 text-sm leading-6 sm:grid-cols-2" data-survey-confirm="true">
            <div className="rounded-lg bg-surface px-3 py-2">
              <dt className="font-bold text-primary-dark">年代</dt>
              <dd className="text-ink">{ageBandLabelOf(record.ageBand)}</dd>
            </div>
            <div className="rounded-lg bg-surface px-3 py-2">
              <dt className="font-bold text-primary-dark">性別</dt>
              <dd className="text-ink">{genderLabelOf(record.gender)}</dd>
            </div>
          </dl>
          <Disclosure summary="送る予定だった記録を見る（試作の確認用）" variant="plain">
            <p className="mb-1 text-xs text-ink-soft">送れない理由: {blockers.map((blocker) => BLOCKER_TEXT[blocker]).join("。")}。</p>
            <pre className="overflow-x-auto whitespace-pre-wrap break-all text-xs leading-5" data-survey-record="true">
              {JSON.stringify(record, null, 2)}
            </pre>
          </Disclosure>
          <div>
            <button className={TEXT_BUTTON_CLASS} onClick={() => goTo("answer")} type="button">
              選び直す
            </button>
          </div>
        </div>
      ) : null}

      {step === "declined" ? (
        <div className="mt-4 grid gap-2 rounded-[var(--radius-btn)] bg-white p-4" data-survey-declined="true">
          <p className="text-sm font-bold leading-6 text-primary-dark" ref={statusRef} role="status" tabIndex={-1}>
            今回は協力しないことにしました。何も送っていません。診断の結果は、そのままご覧いただけます。
          </p>
          <div>
            <button className={TEXT_BUTTON_CLASS} onClick={() => goTo("choose")} type="button">
              やっぱり選び直す
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
