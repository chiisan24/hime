import { Database, ExternalLink, Sparkles, TriangleAlert } from "lucide-react";

import { Badge } from "../../../shared/ui/Badge.js";
import { SectionCard } from "../../../shared/ui/SectionCard.js";
import { themesOf } from "../questionSets.js";
import { FICTIONAL_SCENE_LABEL, formatAmount, themeBasisOf } from "../regionalEvidence.js";
import type { UiEvidenceFact, UiEvidenceIssue, UiRegionalEvidence, UiThemeBasis } from "../regionalEvidence.js";
import type { UiDilemmaQuestion } from "../uiTypes.js";
import { Disclosure } from "./Disclosure.js";

/*
 * 地域の根拠（実データ）の表示。ローカル専用のプレビュー（preview/）だけが使い、公開の画面からは読み込まない。
 * - 質問画面: 質問のテーマに公式データがあるか、仮想的な判断場面かだけを出す。数値は出さない（答える前に数値を見せて、回答を誘導しないため）。
 * - 結果画面: テーマごとに、公式データの事実（人が確かめたか）と、AIが事実から作った地域課題の候補（AIの提案で、事実ではない）を出す。
 */

/** 質問画面に出す、質問のテーマの根拠 */
export function QuestionBasisNote({ basis }: Readonly<{ basis: UiThemeBasis }>) {
  if (basis.kind === "FICTIONAL") {
    return (
      <p
        className="mt-3 flex items-start gap-1.5 rounded-lg border border-accent/40 bg-accent-light px-3 py-2 text-sm leading-6 text-ink"
        data-question-basis="FICTIONAL"
      >
        <TriangleAlert aria-hidden="true" className="mt-1 size-4 shrink-0 text-accent-dark" />
        <span>
          <span className="font-bold">{FICTIONAL_SCENE_LABEL}</span>
          。この分野には、根拠にできる公式データがまだありません。
        </span>
      </p>
    );
  }
  const unverified = basis.facts.filter((fact) => !fact.verified).length;
  return (
    <p className="mt-3 flex items-start gap-1.5 rounded-lg bg-surface px-3 py-2 text-sm leading-6 text-ink" data-question-basis="OFFICIAL">
      <Database aria-hidden="true" className="mt-1 size-4 shrink-0 text-primary" />
      <span>
        <span className="font-bold">公式データのある分野</span>（統計の事実 {basis.facts.length}件
        {unverified > 0 ? `。うち${unverified}件は人の確認前` : ""}
        ）。質問の場面は統計から作ったものではありません。数値は、結果画面の「この診断の根拠」で見られます。
      </span>
    </p>
  );
}

const DATE_TIME = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "medium", timeStyle: "short" });

function formatInstant(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : DATE_TIME.format(date);
}

function FactItem({ fact }: Readonly<{ fact: UiEvidenceFact }>) {
  return (
    <li className="grid gap-1 rounded-lg border border-line bg-white px-3 py-2" data-evidence-fact={fact.factId}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={fact.verified ? "primary" : "neutral"}>{fact.verified ? "人の確認済み" : "人の確認前"}</Badge>
        <span className="text-xs text-ink-soft">
          {fact.area}・{String(fact.surveyDate)}・{formatAmount(fact)}
        </span>
      </div>
      <p className="text-sm leading-6 text-ink">{fact.sentence}</p>
      <p className="text-xs leading-5 text-ink-soft">
        出典:{" "}
        <a className="inline-flex items-center gap-1 text-primary-dark underline" href={fact.source.url} rel="noreferrer" target="_blank">
          {fact.source.title}（{fact.source.publisher}）
          <ExternalLink aria-hidden="true" className="size-3 shrink-0" />
          <span className="sr-only">（新しいタブで開きます）</span>
        </a>
      </p>
    </li>
  );
}

function TextList({ items }: Readonly<{ items: readonly string[] }>) {
  return (
    <ul className="grid list-disc gap-1 pl-5" role="list">
      {items.map((item, index) => (
        <li key={`${index}-${item}`}>{item}</li>
      ))}
    </ul>
  );
}

function IssueItem({ issue }: Readonly<{ issue: UiEvidenceIssue }>) {
  return (
    <li className="grid gap-2 rounded-lg border border-dashed border-line bg-surface px-3 py-2" data-evidence-issue={issue.status}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge>AIの提案（事実ではありません）</Badge>
        <Badge tone={issue.status === "ADOPTED" ? "primary" : "neutral"}>
          {issue.status === "ADOPTED" ? `人が採用${issue.humanEdited ? "（人が修正）" : ""}・公開は未決定` : "人の確認前"}
        </Badge>
      </div>
      <p className="text-sm font-bold leading-6 text-ink">{issue.title}</p>
      <p className="text-sm leading-6 text-ink">仮説: {issue.statement}</p>
      <Disclosure summary="判断できないことと、追加で確かめること" variant="plain">
        <div className="grid gap-2">
          <div>
            <p className="font-bold">この資料から判断できないこと</p>
            <TextList items={issue.notDeterminable} />
          </div>
          <div>
            <p className="font-bold">追加で確かめること</p>
            <TextList items={issue.additionalChecks} />
          </div>
          {issue.decisionScenes.length === 0 ? null : (
            <div>
              <p className="font-bold">判断の場面の案（AIの提案）</p>
              <TextList items={issue.decisionScenes} />
            </div>
          )}
          <p className="text-xs text-ink-soft">
            作成: {issue.modelId}・{formatInstant(issue.generatedAt)}
          </p>
        </div>
      </Disclosure>
    </li>
  );
}

function ThemeEvidence({
  themeLabel,
  firstIndex,
  count,
  basis,
}: Readonly<{ themeLabel: string; firstIndex: number; count: number; basis: UiThemeBasis }>) {
  const range = count <= 1 ? `問${firstIndex + 1}` : `問${firstIndex + 1}〜問${firstIndex + count}`;
  return (
    <li className="grid gap-2 border-t border-line pt-3 first:border-t-0 first:pt-0" data-evidence-theme={basis.kind}>
      <h3 className="text-base font-bold text-ink">
        {themeLabel}
        <span className="ml-2 text-sm font-normal text-ink-soft">（{range}）</span>
      </h3>
      {basis.kind === "FICTIONAL" ? (
        <p className="flex items-start gap-1.5 text-sm leading-6 text-ink">
          <TriangleAlert aria-hidden="true" className="mt-1 size-4 shrink-0 text-accent-dark" />
          {FICTIONAL_SCENE_LABEL}。この分野の質問は、公式データに基づかない場面です。
        </p>
      ) : (
        <>
          <p className="text-sm font-bold text-primary-dark">公式データの事実</p>
          <ul className="grid gap-2" role="list">
            {basis.facts.map((fact) => (
              <FactItem fact={fact} key={fact.factId} />
            ))}
          </ul>
          <p className="flex items-center gap-1.5 text-sm font-bold text-primary-dark">
            <Sparkles aria-hidden="true" className="size-4 shrink-0" />
            AIが事実から作った地域課題の候補
          </p>
          {basis.issues.length === 0 ? (
            <p className="text-sm leading-6 text-ink-soft">候補はまだありません（事実の確認と送信の判断のあとに、Bedrockで作ります）。</p>
          ) : (
            <ul className="grid gap-2" role="list">
              {basis.issues.map((issue) => (
                <IssueItem issue={issue} key={issue.draftId} />
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

/** 結果画面の下に出す、診断の根拠（質問のテーマの順） */
export function RegionalEvidencePanel({
  evidence,
  questions,
}: Readonly<{ evidence: UiRegionalEvidence; questions: readonly UiDilemmaQuestion[] }>) {
  return (
    <SectionCard icon={Database} title="この診断の根拠（ローカルでの確認用）">
      <p className="text-sm leading-6 text-ink">
        質問の分野ごとに、公式データの事実と、AIが事実から作った地域課題の候補を示します。AIの候補は提案で、事実ではありません。公開するかどうかは、人が確認してから決めます。
      </p>
      <p className="mt-1 text-xs text-ink-soft">根拠のファイルの作成: {formatInstant(evidence.generatedAt)}</p>
      <ul className="mt-4 grid gap-4" role="list">
        {themesOf(questions).map((theme) => (
          <ThemeEvidence
            basis={themeBasisOf(evidence, theme.themeId)}
            count={theme.count}
            firstIndex={theme.firstIndex}
            key={theme.themeId}
            themeLabel={theme.themeLabel}
          />
        ))}
      </ul>
    </SectionCard>
  );
}
