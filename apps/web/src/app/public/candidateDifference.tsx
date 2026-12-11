import { ArrowLeftRight, ChevronRight, Eraser, Trash2 } from "lucide-react";
import { useState } from "react";

import { candidateStancesOf, type CandidateStanceSet } from "../../data/mock/candidateStances.js";
import {
  compareWithCandidate,
  isNearRelation,
  type DifferenceItem,
  type DifferenceRelation,
} from "../../features/candidate-difference/difference.js";
import {
  clearSharedAnswers,
  shareAnswersWithCandidates,
  useSharedAnswers,
  type SharedAnswers,
} from "../../features/candidate-difference/sharedAnswers.js";
import type { TradeoffCode } from "../../features/values/contractTypes.js";
import { SECONDARY_BUTTON_CLASS } from "../../features/values/styles.js";
import { Disclosure } from "../../features/values-v2/components/Disclosure.js";
import { DILEMMA_SCALE } from "../../features/values-v2/demoDilemmas.js";
import { PUBLIC_QUESTION_SET } from "../../features/values-v2/questionSets.js";
import { deleteSavedResult, formatSavedAt, unusableReasonText, useSavedResult } from "../../features/values-v2/savedResult.js";
import type { DilemmaAnswers } from "../../features/values-v2/uiTypes.js";
import type { UiResultExtraContext } from "../../features/values-v2/ValuesDiagnosisV2.js";
import { getElectionDataSource, getMockElectionData } from "../../services/electionData.js";
import { SectionCard } from "../../shared/ui/SectionCard.js";
import { AppLink } from "../navigation.js";
import { PRIMARY_LINK_CLASS, SECONDARY_LINK_CLASS } from "./pageParts.js";

/*
 * 候補者一覧の「あなたとの類似点」（2026-12-11 に追加。records/candidate-difference-design.md）。
 * 最初の版は「相違点」の割合で、同じ日に利用者の指示で類似点に変えた。ファイル名と部品名はそのまま。
 * - 診断の結果画面で利用者が「候補者との類似点を見る」を選んだときだけ、回答をこのタブのメモリーで候補者の画面に渡す
 *   （features/candidate-difference/sharedAnswers.ts）。送信・URLへの記録はしない。
 *   今の回答がないときは、利用者がこの端末に保存した結果（features/values-v2/savedResult.ts）を使う（2026-12-11）。
 * - 立場のデータがあるのは、架空の選挙の架空の候補者だけ（data/mock/candidateStances.ts）。
 *   過去の選挙・ローカル検証用の実データの画面には、何も足さない。
 * - 中立のための決まり: 候補者の並び順を変えない。どの候補者も同じ見た目で、同じ項目を出す。
 *   割合が最も小さい（大きい）候補者を目立たせない。推奨、順位、一致率の言葉を使わない。
 *   割合のすぐそばに、計算の方法と、割合が候補者の良し悪しを表さないことを書く。
 */

/** いま表示している選挙に、類似点に使える立場のデータがあれば返す。どの候補者にも立場があるときだけ使う */
export function activeCandidateStances(): CandidateStanceSet | null {
  if (getElectionDataSource() !== "MOCK") {
    return null;
  }
  const data = getMockElectionData();
  const set = candidateStancesOf(data.schedule?.election.electionId);
  const candidates = data.candidates ?? [];
  if (set === null || set.questionSetId !== PUBLIC_QUESTION_SET.setId || candidates.length === 0) {
    return null;
  }
  return candidates.every((candidate) => set.stances[candidate.candidateId] !== undefined) ? set : null;
}

/** 渡された回答のうち、この立場のデータと同じ質問セットの回答 */
function usableAnswers(shared: SharedAnswers | null, set: CandidateStanceSet): SharedAnswers | null {
  return shared !== null && shared.questionSetId === set.questionSetId ? shared : null;
}

type ComparisonSource =
  | Readonly<{ kind: "CURRENT"; answers: DilemmaAnswers }>
  | Readonly<{ kind: "SAVED"; answers: DilemmaAnswers; savedAt: string }>;

/**
 * 比べる回答。結果画面から渡された今の回答があればそれを、なければ、この端末に保存した結果（利用者が保存を選んだもの）を使う。
 * 保存した結果が今の質問セットで使えないとき（版が違う、読めない）は使わない。
 */
function useComparisonSource(set: CandidateStanceSet | null): ComparisonSource | null {
  const shared = useSharedAnswers();
  const saved = useSavedResult(PUBLIC_QUESTION_SET);
  if (set === null) {
    return null;
  }
  const current = usableAnswers(shared, set);
  if (current !== null) {
    return { kind: "CURRENT", answers: current.answers };
  }
  return saved.state === "USABLE" && PUBLIC_QUESTION_SET.setId === set.questionSetId
    ? { kind: "SAVED", answers: saved.answers, savedAt: saved.savedAt }
    : null;
}

function answeredCount(answers: SharedAnswers["answers"]): number {
  return PUBLIC_QUESTION_SET.questions.filter((question) => {
    const value = answers[question.questionId];
    return value !== undefined && value !== "SKIPPED";
  }).length;
}

const SCALE_LABELS: Readonly<Record<string, string>> = Object.fromEntries(DILEMMA_SCALE.map(({ code, label }) => [code, label]));

function scaleLabel(code: TradeoffCode): string {
  return SCALE_LABELS[code] ?? code;
}

const RELATION_LABELS: Readonly<Record<DifferenceRelation, string>> = {
  SAME: "同じ段階",
  SAME_SIDE: "同じ側（強さが違う）",
  ONE_BALANCED: "一方が「同程度」",
  OPPOSITE: "考え方が逆",
};

/** 割合の計算と読み方の説明（候補者の画面の説明の欄に出す） */
const METHOD_NOTES = [
  "類似点の割合は、比べられた場面ごとに、あなたと候補者が選んだ5段階の位置の近さ（同じ段階で4、反対の端で0）を足し、最大の値に対する割合にした目安です。100%はすべて同じ段階、0%はすべて反対の端です。",
  "「考え方が近かった場面」は、同じ段階か、同じ側（A側どうし・B側どうし）を選んだ場面です。",
  "スキップした場面と、候補者の立場の記載がない場面は数えません。",
  "候補者の並び順は、デモ用データの並びのままです。割合が大きい候補者ほどよい、という意味ではなく、特定の候補者を勧めるものでもありません。",
  "候補者の立場は、このデモのために作った架空の設定です。実際に投票するときは、候補者の公約や選挙公報で確かめてください。",
] as const;

/** 比べている回答の扱い（説明の欄の最後に出す） */
const SOURCE_NOTES: Readonly<Record<ComparisonSource["kind"], string>> = {
  CURRENT: "この回答は、このタブのメモリーにあり、送信はしていません。この端末に保存していなければ、再読み込みすると消えます。",
  SAVED: "保存した結果は、このブラウザーにだけあります。サーバーやAIには送っていません。「保存した結果を消す」で、いつでも消せます。",
};

const DELETED_TEXT = "保存した結果を消しました。";
const DELETE_FAILED_TEXT = "保存した結果を消せませんでした。ブラウザーの設定を確かめてください。";

/** 結果画面の最後に出す、候補者の画面へ進む案内 */
export function CandidateDifferenceNextStep({ questionSet, answers }: UiResultExtraContext) {
  const answered = questionSet.questions.filter((question) => {
    const value = answers[question.questionId];
    return value !== undefined && value !== "SKIPPED";
  }).length;

  return (
    <SectionCard icon={ArrowLeftRight} title="次に、候補者の立場と比べる">
      <div className="flex flex-col gap-2 text-sm leading-6 text-ink">
        <p>
          あなたの回答と、候補者一覧の各候補者（デモ用の架空の人物）の立場を同じ12の場面で比べて、類似点の割合と、考え方が近かった場面を表示します。候補者の並び順は変えず、特定の候補者を勧めるものではありません。
        </p>
        <p className="text-xs leading-5 text-ink-soft">
          このボタンは、回答をこのタブの中で候補者の画面に渡すだけです。送信はせず、この操作では保存もしません。
        </p>
      </div>
      {answered === 0 ? (
        <p className="mt-3 text-sm leading-6 text-ink-soft">
          5段階で答えた場面がないため、類似点は出せません。
        </p>
      ) : (
        <AppLink
          className={`${PRIMARY_LINK_CLASS} mt-4 sm:w-auto`}
          onClick={() => shareAnswersWithCandidates({ questionSetId: questionSet.setId, answers })}
          to="/candidates"
        >
          候補者との類似点を見る
          <ChevronRight aria-hidden="true" className="size-5" />
        </AppLink>
      )}
    </SectionCard>
  );
}

/** ValuesDiagnosisV2 の renderResultNextStep に渡す関数。立場のデータがない選挙では何も出さない */
export function renderCandidateDifferenceNextStep(context: UiResultExtraContext) {
  const set = activeCandidateStances();
  return set === null || context.questionSet.setId !== set.questionSetId ? null : (
    <CandidateDifferenceNextStep {...context} />
  );
}

/** 候補者一覧の、カードの前に置く説明の欄 */
export function CandidateDifferenceIntro() {
  const set = activeCandidateStances();
  const source = useComparisonSource(set);
  const saved = useSavedResult(PUBLIC_QUESTION_SET);
  const [deleteMessage, setDeleteMessage] = useState<string | null>(null);
  if (set === null) {
    return null;
  }
  const removeSaved = () => setDeleteMessage(deleteSavedResult() ? DELETED_TEXT : DELETE_FAILED_TEXT);
  const status =
    deleteMessage === null ? null : (
      <p className="text-sm font-bold leading-6 text-primary-dark" role="status">
        {deleteMessage}
      </p>
    );
  const removeSavedButton = (
    <button className={`${SECONDARY_BUTTON_CLASS} w-fit`} onClick={removeSaved} type="button">
      <Trash2 aria-hidden="true" className="size-4 shrink-0" />
      保存した結果を消す
    </button>
  );

  if (source === null) {
    return (
      <SectionCard icon={ArrowLeftRight} title="あなたとの類似点（目安）">
        <div className="flex flex-col gap-2 text-sm leading-6 text-ink" data-candidate-similarity-intro="waiting">
          <p>
            地域価値観診断の結果画面で「候補者との類似点を見る」を選ぶか、結果を「この端末に保存する」と、各候補者のカードに、あなたの回答との類似点の割合と、考え方が近かった場面を表示します。
          </p>
          <p className="text-xs leading-5 text-ink-soft">
            候補者の立場は、このデモのために作った架空の設定です。回答をサーバーやAIに送ることはありません。
          </p>
          {saved.state === "UNUSABLE" ? (
            <div className="flex flex-col gap-2" data-saved-result-status="unusable">
              <p>この端末に保存した結果は、{unusableReasonText(saved.reason)}ため使えません。</p>
              {removeSavedButton}
            </div>
          ) : null}
          {status}
          <AppLink className={`${SECONDARY_LINK_CLASS} mt-1 w-fit`} to="/values">
            地域価値観診断へ
            <ChevronRight aria-hidden="true" className="size-4" />
          </AppLink>
        </div>
      </SectionCard>
    );
  }

  return (
    <SectionCard icon={ArrowLeftRight} title="あなたとの類似点（目安）">
      <div
        className="flex flex-col gap-3 text-sm leading-6 text-ink"
        data-candidate-similarity-intro={source.kind === "CURRENT" ? "current" : "saved"}
      >
        <p>
          {source.kind === "CURRENT" ? "地域価値観診断のあなたの回答" : `この端末に${formatSavedAt(source.savedAt)}に保存した結果`}（
          {PUBLIC_QUESTION_SET.questions.length}問中{answeredCount(source.answers)}問に回答）と、各候補者の立場を、同じ場面で比べています。
        </p>
        <ul className="grid gap-1.5" role="list">
          {[...METHOD_NOTES, SOURCE_NOTES[source.kind]].map((note) => (
            <li className="flex gap-2" key={note}>
              <span aria-hidden="true" className="mt-2.5 size-1.5 shrink-0 rounded-full bg-primary" />
              <span>{note}</span>
            </li>
          ))}
        </ul>
        {source.kind === "CURRENT" ? (
          <button className={`${SECONDARY_BUTTON_CLASS} w-fit`} onClick={clearSharedAnswers} type="button">
            <Eraser aria-hidden="true" className="size-4 shrink-0" />
            回答を消す
          </button>
        ) : (
          removeSavedButton
        )}
        {status}
      </div>
    </SectionCard>
  );
}

function DifferenceRow({ item }: Readonly<{ item: DifferenceItem }>) {
  return (
    <li className="rounded-md border border-line bg-white px-3 py-2" data-comparison-relation={item.relation}>
      <p className="text-xs font-bold text-ink-soft">{item.question.themeLabel}</p>
      <p className="mt-0.5">{item.question.situation}</p>
      <p className="mt-1">
        あなた: {scaleLabel(item.user)} ／ この候補者: {scaleLabel(item.candidate)}（{RELATION_LABELS[item.relation]}）
      </p>
      <p className="mt-0.5 text-xs text-ink-soft">
        A: {item.question.optionA.text} ／ B: {item.question.optionB.text}
      </p>
    </li>
  );
}

/** 候補者カードの中の「あなたとの類似点」。回答が渡されていないときは何も出さない（説明の欄が案内する） */
export function CandidateDifferenceSummary({
  candidateId,
  candidateName,
}: Readonly<{ candidateId: string; candidateName: string }>) {
  const set = activeCandidateStances();
  const source = useComparisonSource(set);
  const stances = set?.stances[candidateId];
  if (source === null || stances === undefined) {
    return null;
  }
  const result = compareWithCandidate(PUBLIC_QUESTION_SET.questions, source.answers, stances);
  const near = result.items.filter((item) => isNearRelation(item.relation));
  const nearThemes = [...new Set(near.map((item) => item.question.themeLabel))];

  return (
    <div
      aria-label={`${candidateName}とあなたの類似点`}
      className="mt-5 rounded-[var(--radius-btn)] border border-line bg-surface p-4"
      data-candidate-similarity={candidateId}
      role="group"
    >
      <p className="text-sm font-bold text-primary-dark">あなたとの類似点（目安）</p>
      {result.similarityPercent === null ? (
        <p className="mt-1 text-sm leading-6 text-ink-soft">
          比べられる場面がありません（あなたが5段階で答え、候補者の立場もある場面がありません）。
        </p>
      ) : (
        <>
          <p className="mt-1 text-2xl font-bold text-ink" data-similarity-percent={result.similarityPercent}>
            {result.similarityPercent}%
          </p>
          <p className="text-sm leading-6 text-ink">
            比べた{result.items.length}場面のうち、考え方が近かった場面: {near.length}
            {nearThemes.length === 0 ? "" : `（${nearThemes.join("、")}）`}
          </p>
        </>
      )}
      {result.excluded.userSkipped + result.excluded.userUnanswered + result.excluded.candidateNotStated === 0 ? null : (
        <p className="mt-1 text-xs leading-5 text-ink-soft">
          数えなかった場面: あなたがスキップした・答えていない場面 {result.excluded.userSkipped + result.excluded.userUnanswered}、候補者の立場の記載がない場面{" "}
          {result.excluded.candidateNotStated}
        </p>
      )}
      {result.items.length === 0 ? null : (
        <Disclosure className="mt-2" summary="場面ごとの比較を見る" variant="plain">
          <ol className="grid gap-2" role="list">
            {result.items.map((item) => (
              <DifferenceRow item={item} key={item.question.questionId} />
            ))}
          </ol>
        </Disclosure>
      )}
    </div>
  );
}
