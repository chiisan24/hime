import { BookOpen, CalendarDays, ChevronRight, Eye, FileText, Scale, UserRound, Users } from "lucide-react";
import { useParams } from "react-router-dom";

import type {
  ElectionRealData,
  RealFact,
  RealFactKind,
  RealFactLocator,
  RealMaterial,
  RealUsageStatus,
} from "../../data/local/electionRealTypes.js";
import { formatJapaneseDate } from "../../services/dateLabel.js";
import { ELECTION_PHASE_LABELS, electionPhaseAt } from "../../services/electionPhase.js";
import { AiContent } from "../../shared/ui/AiContent.js";
import { Badge } from "../../shared/ui/Badge.js";
import { InfoList, type InfoListItem } from "../../shared/ui/InfoList.js";
import { NoticeBar } from "../../shared/ui/NoticeBar.js";
import { SectionCard } from "../../shared/ui/SectionCard.js";
import { AppLink } from "../navigation.js";
import type { LocalElection } from "./localElectionTypes.js";
import {
  AI_SUMMARY_STATE,
  CandidatePhotoPlaceholder,
  PageIntro,
  PRIMARY_LINK_CLASS,
  SECONDARY_LINK_CLASS,
  StatusPanel,
  type FeatureLink,
  type HomeTileDetail,
} from "./pageParts.js";

/*
 * ローカル検証用の実データ（公式資料から取り込んだ選挙の情報）の画面。
 * data/electionDataSource.ts の設定が "LOCAL_REAL" のときだけ表示する。
 * 取り込んだデータは createLocalElection に引数で渡し、このファイルには実データの中身を書かない。
 *
 * このファイルは localElection.tsx（#local-election。分析者モードだけ）からだけ読み込む。
 * 公開ビルドに入らないことは scripts/build-boundary.mjs で確認する。外から直接 import しない。
 *
 * 表示の方針
 * - すべての値に、承認の状態（未承認 / 承認済み / 却下）と、利用条件が未確認であることを付ける。
 * - 値の根拠（資料名・該当箇所・原文）を、値のすぐ下で開いて確認できるようにする。
 * - 取り込んでいない項目、読み取れていない項目は、推測や補完で埋めず「資料で確認できません」と出す。
 * - 評価・推薦・順位付け・当選の表示・政策の要約はしない。候補者は資料に記載された並びのまま出す。
 */

const MISSING_VALUE = "資料で確認できません";

const FACT_LABELS: Readonly<Record<RealFactKind, string>> = {
  "announcement-date": "告示日",
  "election-date": "選挙期日（投票日）",
  "term-end-date": "任期満了日",
  "candidate-votes": "得票数",
  "valid-votes": "有効投票数",
  "invalid-votes": "無効投票数",
  "total-ballots": "投票総数（有効＋無効）",
  "count-sheet-voters": "投票者数（開票結果表）",
  electorate: "有権者数",
  voters: "投票者数",
  abstentions: "棄権者数",
  "turnout-percent": "投票率",
  "previous-turnout-percent": "前回の投票率",
  "early-voters-total": "期日前投票者数（累計）",
  "early-voters-percent": "期日前投票者の割合（累計）",
  "bulletin-notice": "選挙公報の注記",
};

const DATE_KINDS: readonly RealFactKind[] = ["announcement-date", "election-date", "term-end-date"];
const VOTE_KINDS: readonly RealFactKind[] = ["candidate-votes", "valid-votes", "invalid-votes", "total-ballots"];
const PERSON_KINDS: readonly RealFactKind[] = [
  "count-sheet-voters",
  "electorate",
  "voters",
  "abstentions",
  "early-voters-total",
];

/** 画面に出す値。資料の表記（桁区切りや%）をそのまま使い、日付だけ日本語の表記にする */
function displayValue(fact: RealFact): string {
  if (DATE_KINDS.includes(fact.kind) && fact.valueDate !== null) {
    return formatJapaneseDate(fact.valueDate);
  }
  if (VOTE_KINDS.includes(fact.kind)) {
    return `${fact.valueText}票`;
  }
  if (PERSON_KINDS.includes(fact.kind)) {
    return `${fact.valueText}人`;
  }
  return fact.valueText;
}

function locatorLabel(locator: RealFactLocator): string {
  if (locator.kind === "manual-entry") {
    return "選挙情報の更新画面で手入力（原本との照合は未実施）";
  }
  return locator.kind === "pdf-page"
    ? `PDF ${locator.page}ページ`
    : `ページ本文 ${locator.startLine}行目${locator.endLine === locator.startLine ? "" : `〜${locator.endLine}行目`}`;
}

const USAGE_LABELS: Readonly<Record<RealUsageStatus, string>> = {
  CONFIRMED: "利用条件 確認済み",
  UNKNOWN: "利用条件 未確認",
  RESTRICTED: "利用条件 制限あり",
};

function reviewLabel(fact: RealFact): string {
  switch (fact.review.status) {
    case "APPROVED":
      return "承認済み";
    case "REJECTED":
      return "却下";
    case "PENDING":
      if (fact.review.blockedBy === "USAGE_NOT_CONFIRMED") {
        return "未承認（利用条件の確認待ち）";
      }
      return fact.review.blockedBy === "NOT_ADOPTED" ? "未承認（採用外の資料）" : "未承認";
  }
}

/**
 * 実データを読み込めなかったときの画面。設定が LOCAL_REAL なのに、書き出しファイルがない、
 * または検査に通らないとき、モックデータや過去の選挙のデータに黙って切り替えず、理由を出す。
 */
export function createUnavailableLocalElection(reasons: readonly string[]): LocalElection {
  function UnavailablePanel() {
    return (
      <StatusPanel className="" statusCode="no-data" title="ローカル検証用の実データを読み込めません">
        <p>データの種類の設定は LOCAL_REAL ですが、実データを表示できません。実データの値は、推測では補いません。</p>
        <ul className="mt-3 list-disc space-y-1 pl-5" data-load-errors="true" role="list">
          {reasons.map((reason) => (
            <li className="break-words" key={reason}>
              {reason}
            </li>
          ))}
        </ul>
      </StatusPanel>
    );
  }

  function UnavailablePage() {
    return (
      <div className="flex flex-col gap-5">
        <PageIntro description="ローカル検証用の実データの読み込みに失敗しています。" title="実データを読み込めません" />
        <UnavailablePanel />
      </div>
    );
  }

  return {
    candidates: [],
    homeLinks: [],
    homeTileDetails: {},
    HomeElectionSummary: UnavailablePanel,
    SchedulePage: UnavailablePage,
    CandidatesPage: UnavailablePage,
    CandidateDetailPage: UnavailablePage,
    ComparisonPage: UnavailablePage,
    VenuePage: UnavailablePage,
    shell: {
      notice: "ローカル検証用の実データを読み込めていません",
      realAiDataKindLabel: "公式資料の実データ・ローカル検証（読み込み失敗）",
      footerTarget: "対象: 読み込めていません",
    },
  };
}

/** ローカル検証用の実データの画面と表示データを作る。data は parseElectionRealData で検査済みのもの */
export function createLocalElection(data: ElectionRealData): LocalElection {
  const materialsById = new Map(data.materials.map((material) => [material.sourceId, material] as const));
  const candidates = data.candidates.map(({ candidateId, name }) => ({ candidateId, name }));
  const electionDateLabel = formatJapaneseDate(data.election.electionDate);
  // 手入力の値（選挙情報の更新画面で入力したもの）と、公式資料から読み取った値を、画面の文言でも区別する
  const hasManual = data.materials.some((material) => material.textLayer === "MANUAL");
  const hasDocuments = data.materials.some((material) => material.textLayer !== "MANUAL");

  const factOf = (kind: RealFactKind, candidateId: string | null = null): RealFact | undefined =>
    data.facts.find((fact) => fact.kind === kind && fact.candidateId === candidateId);

  function SourceLine({ material }: Readonly<{ material: RealMaterial | undefined }>) {
    if (material === undefined) {
      return <span>{MISSING_VALUE}</span>;
    }
    return (
      <span>
        {material.title}（{material.issuer}）
        {material.textLayer === "MANUAL" ? (
          <span className="ml-1 font-bold">手入力の出典（公式資料からの読み取りではありません）</span>
        ) : null}
        <span className="block break-all text-xs text-ink-soft">{material.officialUrl}</span>
      </span>
    );
  }

  /** 手入力の値があるときだけ出す説明 */
  function ManualLegend() {
    return hasManual ? (
      <p className="text-sm text-ink-soft" data-manual-legend="true">
        「手入力」と表示した値は、選挙情報の更新画面で入力した値です。公式資料から読み取った値ではありません。
      </p>
    ) : null;
  }

  /** 値、承認の状態、利用条件の状態と、根拠（出典・該当箇所・原文）を開いて確認できる表示 */
  function FactValue({ fact }: Readonly<{ fact: RealFact | undefined }>) {
    if (fact === undefined) {
      return <span>{MISSING_VALUE}</span>;
    }
    const material = materialsById.get(fact.sourceId);
    const usageStatus = material?.usage.status ?? "UNKNOWN";
    return (
      <div className="flex flex-col gap-1" data-fact-id={fact.factId} data-review-status={fact.review.status}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-bold">{displayValue(fact)}</span>
          {fact.locator.kind === "manual-entry" ? (
            <span data-manual-value="true">
              <Badge tone="primary">手入力</Badge>
            </span>
          ) : null}
          <Badge>{reviewLabel(fact)}</Badge>
          {usageStatus === "CONFIRMED" ? null : <Badge>{USAGE_LABELS[usageStatus]}</Badge>}
        </div>
        <details className="text-sm text-ink-soft">
          <summary className="inline-flex min-h-11 cursor-pointer items-center font-bold text-primary">
            根拠を見る
          </summary>
          <dl className="mt-1 space-y-1 leading-6">
            <div>
              <dt className="inline font-bold">出典：</dt>
              <dd className="inline">
                <SourceLine material={material} />
              </dd>
            </div>
            <div>
              <dt className="inline font-bold">該当箇所：</dt>
              <dd className="inline">{locatorLabel(fact.locator)}</dd>
            </div>
            <div>
              <dt className="inline font-bold">{fact.locator.kind === "manual-entry" ? "入力した値：" : "資料の原文："}</dt>
              <dd className="inline break-words">「{fact.quote}」</dd>
            </div>
            <div>
              <dt className="inline font-bold">機械による確認：</dt>
              <dd className="inline break-words">{fact.checks.join("、")}</dd>
            </div>
            {fact.note === null ? null : (
              <div>
                <dt className="inline font-bold">備考：</dt>
                <dd className="inline">{fact.note}</dd>
              </div>
            )}
          </dl>
        </details>
      </div>
    );
  }

  const factItem = (kind: RealFactKind, candidateId: string | null = null): InfoListItem => ({
    label: FACT_LABELS[kind],
    value: <FactValue fact={factOf(kind, candidateId)} />,
  });

  function ElectionPhaseBadge() {
    return <Badge>{ELECTION_PHASE_LABELS[electionPhaseAt(data.election.electionDate, new Date())]}</Badge>;
  }

  function ApprovalSummary() {
    return (
      <>
        <p className="text-sm text-ink-soft" data-approval-summary="true">
          取り込んだ事実 {data.counts.facts} 件のうち、承認済み {data.counts.approvedFacts} 件、未承認{" "}
          {data.counts.pendingFacts} 件。承認がすむまでは、正式な情報として扱いません。
        </p>
        <ManualLegend />
      </>
    );
  }

  const SOURCE_DESCRIPTION = !hasManual
    ? "愛媛県選挙管理委員会が公表した資料から取り込んだ、ローカル検証用の実データです。"
    : hasDocuments
      ? "公式資料から取り込んだ値と、選挙情報の更新画面で手入力した値（「手入力」と表示）を含む、ローカル検証用のデータです。"
      : "選挙情報の更新画面で手入力した値（公式資料からの読み取りではありません）による、ローカル検証用のデータです。";
  const ORDER_NOTE = hasDocuments
    ? "並び順について：公式資料（開票結果表の見出し）に記載された並びのまま表示しています。得票数の順ではなく、優劣を表すものではありません。"
    : "並び順について：登録した並びのまま表示しています。得票数の順ではなく、優劣を表すものではありません。";

  const POLICY_NOT_READY_BODY = (
    <p>
      選挙公報などの政策の資料は、本文の読み取りと人による原本との照合、利用条件の確認がすむまで、
      政策の要約と比較を表示しません。AIによる補完や要約はしていません。
    </p>
  );

  const LOCAL_HOME_LINKS: readonly FeatureLink[] = [
    {
      to: "/schedule",
      label: "選挙日程を見る",
      description: "日程と投票率などの実績を、出典つきで確認します。",
      icon: CalendarDays,
    },
    {
      to: "/candidates",
      label: "候補者一覧を見る",
      description: "候補者と開票結果を、同じ形式で確認します。",
      icon: Users,
    },
    ...candidates.map(
      (candidate): FeatureLink => ({
        to: `/candidates/${encodeURIComponent(candidate.candidateId)}`,
        label: `${candidate.name}の詳細を見る`,
        description: "候補者詳細の共通表示枠を確認します。",
        icon: UserRound,
      }),
    ),
    {
      to: "/comparison",
      label: "政策比較を見る",
      description: "政策の資料がそろうまで、NOT_READYを表示します。",
      icon: Scale,
    },
    {
      to: "/venue",
      label: "会場閲覧画面を見る",
      description: "取り込んだ資料と承認の状況を確認します。",
      icon: Eye,
    },
  ];

  const LOCAL_HOME_TILE_DETAILS: Readonly<Record<string, HomeTileDetail>> = {
    "/schedule": { title: "選挙日程", description: "日程と実績を確認", preparing: false },
    "/candidates": {
      title: "候補者一覧",
      description: `${candidates.length}人の候補者を知る`,
      preparing: false,
    },
    "/comparison": { title: "政策比較", description: "政策の違いを見る", preparing: true },
    "/venue": { title: "会場閲覧", description: "資料と承認の状況", preparing: false },
  };

  function LocalHomeElectionSummary() {
    return (
      <>
        <SectionCard aside={<ElectionPhaseBadge />} icon={CalendarDays} title="選挙情報">
          <p className="font-bold text-ink">{data.election.name}</p>
          <div className="mt-3">
            <InfoList items={[factItem("election-date"), factItem("turnout-percent")]} />
          </div>
          <div className="mt-3">
            <ApprovalSummary />
          </div>
        </SectionCard>

        <StatusPanel className="" statusCode="NOT_READY" title="政策の情報は準備中です">
          {POLICY_NOT_READY_BODY}
        </StatusPanel>
      </>
    );
  }

  function LocalSchedulePage() {
    return (
      <div className="flex flex-col gap-5">
        <PageIntro
          description={`${data.election.name}の日程と実績です。${SOURCE_DESCRIPTION}`}
          title="選挙日程"
        />

        <SectionCard aside={<ElectionPhaseBadge />} icon={CalendarDays} title="この選挙">
          <p className="font-bold text-ink">{data.election.name}</p>
          <p className="mt-2 text-2xl font-black text-primary-dark">{electionDateLabel}</p>
          <p className="mt-1 text-sm text-ink-soft">登録している投票日です。現在の投票案内ではありません。</p>
          <div className="mt-3">
            <ApprovalSummary />
          </div>
        </SectionCard>

        <SectionCard title={hasDocuments ? "日程（県選挙の日程表）" : "日程"}>
          <InfoList items={[factItem("announcement-date"), factItem("election-date"), factItem("term-end-date")]} />
        </SectionCard>

        <div className="grid gap-4 md:grid-cols-2">
          <SectionCard title="投票率">
            <InfoList
              items={[
                factItem("electorate"),
                factItem("voters"),
                factItem("abstentions"),
                factItem("turnout-percent"),
                factItem("previous-turnout-percent"),
              ]}
            />
          </SectionCard>
          <SectionCard title="期日前投票の状況">
            <InfoList items={[factItem("early-voters-total"), factItem("early-voters-percent")]} />
          </SectionCard>
        </div>

        <SectionCard title="開票結果の合計（県計）">
          <InfoList
            items={[
              factItem("valid-votes"),
              factItem("invalid-votes"),
              factItem("total-ballots"),
              factItem("count-sheet-voters"),
            ]}
          />
        </SectionCard>

        <StatusPanel className="" statusCode="no-data" title="取り込んでいない項目があります">
          <p>
            投票時間、期日前投票の期間、投票所の公式情報は、取り込んでいません。推測では表示しません。
          </p>
        </StatusPanel>
      </div>
    );
  }

  function LocalCandidatesPage() {
    return (
      <div className="flex flex-col gap-5">
        <PageIntro
          description={`${data.election.name}の候補者を、同じ形式で表示します。`}
          title="候補者一覧"
        />

        <NoticeBar>{ORDER_NOTE}</NoticeBar>
        <ManualLegend />

        <StatusPanel className="" statusCode="NOT_READY" title="政策資料は表示できません">
          {POLICY_NOT_READY_BODY}
        </StatusPanel>

        <section aria-labelledby="candidate-grid-heading">
          <h2 className="text-lg font-bold text-primary-dark sm:text-xl" id="candidate-grid-heading">
            候補者（{data.candidates.length}名）
          </h2>
          <div className="mt-3 grid items-stretch gap-5 md:grid-cols-2">
            {data.candidates.map((candidate) => {
              const titleId = `candidate-${candidate.candidateId}-title`;
              return (
                <article
                  aria-labelledby={titleId}
                  className="flex h-full flex-col rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)] sm:p-6"
                  data-candidate-card="true"
                  key={candidate.candidateId}
                >
                  <div className="flex items-center gap-4">
                    <CandidatePhotoPlaceholder className="size-24 shrink-0 md:size-28" />
                    <h3 className="min-w-0 text-xl font-black text-primary-dark md:text-2xl" id={titleId}>
                      {candidate.name}
                    </h3>
                  </div>
                  <div className="mt-5">
                    <InfoList
                      items={[
                        { label: "氏名", value: candidate.name },
                        { label: "情報源上の氏名表記", value: candidate.nameForms.join("、") },
                        factItem("candidate-votes", candidate.candidateId),
                      ]}
                    />
                  </div>
                  <div className="mt-5">
                    <AiContent state={AI_SUMMARY_STATE} />
                  </div>
                  <div className="mt-auto pt-6">
                    <AppLink
                      aria-label={`${candidate.name}の候補者詳細へ移動`}
                      className={PRIMARY_LINK_CLASS}
                      to={`/candidates/${encodeURIComponent(candidate.candidateId)}`}
                    >
                      {candidate.name}の詳細を見る
                      <ChevronRight aria-hidden="true" className="size-5" />
                    </AppLink>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  function LocalCandidateDetailPage({ candidateId: givenCandidateId }: Readonly<{ candidateId?: string }>) {
    const params = useParams<{ candidateId: string }>();
    const candidateId = givenCandidateId ?? params.candidateId;
    const candidate = data.candidates.find((entry) => entry.candidateId === candidateId);
    const name = candidate?.name ?? MISSING_VALUE;
    const bulletin = data.materials.find((material) => material.role === "BULLETIN");
    const count = data.materials.find((material) => material.role === "COUNT");

    return (
      <div className="flex flex-col gap-5">
        <PageIntro description="どの候補者も、同じ項目と同じ順番で表示します。" title="候補者詳細" />

        <div className="grid gap-5 lg:grid-cols-[16rem_1fr]">
          <CandidatePhotoPlaceholder className="h-44 w-full lg:h-56" />

          <div className="flex min-w-0 flex-col gap-5">
            <div>
              <h2 className="text-2xl font-black text-primary-dark sm:text-3xl">{name}</h2>
              {candidate === undefined ? (
                <p className="mt-2 font-bold text-red-700">
                  この候補者IDに対応する候補者はいません。一覧から選び直してください。
                </p>
              ) : null}
            </div>

            <SectionCard icon={UserRound} title="基本情報">
              <InfoList
                items={[
                  { label: "氏名", value: name },
                  {
                    label: "情報源上の氏名表記",
                    value: candidate === undefined ? MISSING_VALUE : candidate.nameForms.join("、"),
                  },
                  { label: "党派", value: MISSING_VALUE },
                  { label: "経歴", value: MISSING_VALUE },
                ]}
              />
            </SectionCard>

            <SectionCard icon={FileText} title="開票結果">
              <InfoList
                items={[candidate === undefined ? { label: "得票数", value: MISSING_VALUE } : factItem("candidate-votes", candidate.candidateId)]}
              />
            </SectionCard>

            <StatusPanel className="" statusCode="NOT_READY" title="政策の情報は表示できません">
              {POLICY_NOT_READY_BODY}
              <div className="mt-3">
                <AiContent state={AI_SUMMARY_STATE} />
              </div>
            </StatusPanel>

            <SectionCard icon={BookOpen} title="資料と出典">
              <InfoList
                items={[
                  { label: "開票結果の資料", value: <SourceLine material={count} /> },
                  {
                    label: "選挙公報",
                    value:
                      bulletin === undefined ? (
                        MISSING_VALUE
                      ) : (
                        <>
                          <SourceLine material={bulletin} />
                          <span className="mt-1 block text-sm text-ink-soft">
                            本文は画像のため、文字を読み取れていません。
                          </span>
                        </>
                      ),
                  },
                  { label: "最終更新日", value: count === undefined ? MISSING_VALUE : formatJapaneseDate(count.publishedAt) },
                ]}
              />
              {candidateId === undefined ? null : (
                <p className="mt-4 text-xs text-ink-soft">
                  候補者ID: <code className="break-all">{candidateId}</code>
                </p>
              )}
            </SectionCard>

            <div>
              <AppLink className={SECONDARY_LINK_CLASS} to="/comparison">
                政策比較を見る
                <ChevronRight aria-hidden="true" className="size-4" />
              </AppLink>
            </div>
          </div>
        </div>
      </div>
    );
  }

  function LocalComparisonPage() {
    return (
      <div className="flex flex-col gap-5">
        <PageIntro
          description="候補者の政策を、同じ項目で見比べる画面です。推薦・採点・ランキングはしません。"
          title="政策比較"
        />

        <StatusPanel className="" statusCode="NOT_READY" title="政策比較は表示できません">
          {POLICY_NOT_READY_BODY}
          <ul className="mt-3 list-disc space-y-1 pl-5" data-policy-reasons="true" role="list">
            {data.policy.reasons.map((reason) => (
              <li key={`${reason.code}-${reason.sourceId ?? "none"}`}>
                {reason.message}
                <span className="ml-2 text-xs opacity-80">{reason.code}</span>
              </li>
            ))}
          </ul>
        </StatusPanel>

        <NoticeBar>
          {hasDocuments
            ? "並び順について：公式資料に記載された並びのまま表示しています。優劣を表すものではありません。"
            : "並び順について：登録した並びのまま表示しています。優劣を表すものではありません。"}
        </NoticeBar>

        <div className="grid items-stretch gap-5 md:grid-cols-2">
          {data.candidates.map((candidate) => {
            const headingId = `comparison-${candidate.candidateId}-heading`;
            return (
              <article
                aria-labelledby={headingId}
                className="h-full rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)] sm:p-6"
                data-comparison-candidate="true"
                key={candidate.candidateId}
              >
                <h2 className="text-xl font-black text-primary-dark" id={headingId}>
                  {candidate.name}
                </h2>
                <p className="mt-2 rounded-lg bg-surface px-3 py-2 text-sm text-ink">
                  政策：表示できる承認済みの資料がないため、表示しません。
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <Badge>準備中</Badge>
                  <span className="text-xs text-ink-soft">NOT_READY</span>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    );
  }

  function MaterialCard({ material }: Readonly<{ material: RealMaterial }>) {
    const headingId = `material-${material.sourceId}-heading`;
    return (
      <article
        aria-labelledby={headingId}
        className="rounded-[var(--radius-card)] border border-line bg-white p-4 shadow-[var(--shadow-card)] sm:p-6"
        data-material-id={material.sourceId}
      >
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="min-w-0 text-base font-black text-primary-dark sm:text-lg" id={headingId}>
            {material.title}
          </h3>
          {material.textLayer === "MANUAL" ? <Badge tone="primary">手入力の出典</Badge> : null}
          <Badge>{USAGE_LABELS[material.usage.status]}</Badge>
          <Badge>{material.adoptionDecision === "ADOPTED" ? "正式採用" : "候補として管理"}</Badge>
        </div>
        <div className="mt-3">
          <InfoList
            items={[
              { label: "発行元", value: material.issuer },
              {
                label: material.textLayer === "MANUAL" ? "出典のURL（手入力）" : "公式URL",
                value: <span className="break-all">{material.officialUrl}</span>,
              },
              { label: "公表日", value: formatJapaneseDate(material.publishedAt) },
              { label: material.textLayer === "MANUAL" ? "入力日" : "取得日", value: formatJapaneseDate(material.retrievedAt) },
              { label: "利用条件の確認", value: `${material.usage.evidence}（確認日 ${formatJapaneseDate(material.usage.checkedAt)}）` },
              { label: "採用の理由", value: material.adoptionReason },
              {
                label: "文字の抽出",
                value:
                  material.textLayer === "HEADER_ONLY"
                    ? "本文は画像で、文字を読み取れていません（OCRと人の照合が必要）"
                    : material.textLayer === "MANUAL"
                      ? "資料の文字は読み取っていません（選挙情報の更新画面で手入力した値です）"
                      : "ページの文字から抽出しました",
              },
              {
                label: material.textLayer === "MANUAL" ? "入力内容の識別値" : "原本の識別値（SHA-256）",
                value: <code className="break-all text-xs">{material.sha256}</code>,
              },
            ]}
          />
        </div>
      </article>
    );
  }

  function LocalVenuePage() {
    return (
      <div className="flex flex-col gap-5">
        <PageIntro
          description={
            hasManual
              ? "ローカル検証用に、取り込んだ公式資料と手入力の出典、事実ごとの承認の状況を確認する画面です。投票所の案内ではありません。"
              : "ローカル検証用に、取り込んだ公式資料と、事実ごとの承認の状況を確認する画面です。投票所の案内ではありません。"
          }
          title="会場閲覧"
        />

        <SectionCard icon={Eye} title="取り込みの状況">
          <InfoList
            items={[
              { label: "取り込んだ資料", value: `${data.counts.materials} 件（利用条件が確認済み ${data.counts.confirmedMaterials} 件）` },
              { label: "取り込んだ事実", value: `${data.counts.facts} 件` },
              { label: "承認済み", value: `${data.counts.approvedFacts} 件` },
              { label: "未承認", value: `${data.counts.pendingFacts} 件` },
              { label: "書き出した日時", value: data.generatedAt },
            ]}
          />
        </SectionCard>

        {data.findings.length === 0 ? null : (
          <StatusPanel className="" statusCode="no-data" title="検査で見つかった問題">
            <ul className="list-disc space-y-1 pl-5" role="list">
              {data.findings.map((finding) => (
                <li key={`${finding.code}-${finding.sourceId}`}>
                  {finding.message}
                  <span className="ml-2 text-xs opacity-80">{finding.code}（{finding.sourceId}）</span>
                </li>
              ))}
            </ul>
          </StatusPanel>
        )}

        <section aria-labelledby="materials-heading" className="flex flex-col gap-4">
          <h2 className="text-lg font-bold text-primary-dark sm:text-xl" id="materials-heading">
            {hasManual ? "取り込んだ公式資料と、手入力の出典" : "取り込んだ公式資料"}
          </h2>
          {data.materials.map((material) => (
            <MaterialCard key={material.sourceId} material={material} />
          ))}
        </section>
      </div>
    );
  }

  return {
    candidates,
    homeLinks: LOCAL_HOME_LINKS,
    homeTileDetails: LOCAL_HOME_TILE_DETAILS,
    HomeElectionSummary: LocalHomeElectionSummary,
    SchedulePage: LocalSchedulePage,
    CandidatesPage: LocalCandidatesPage,
    CandidateDetailPage: LocalCandidateDetailPage,
    ComparisonPage: LocalComparisonPage,
    VenuePage: LocalVenuePage,
    shell: {
      notice: "ローカル検証用の実データです。公開版には含まれません。未承認の項目を含みます",
      realAiDataKindLabel: !hasManual
        ? "公式資料の実データ・ローカル検証"
        : hasDocuments
          ? "公式資料と手入力の実データ・ローカル検証"
          : "手入力の実データ・ローカル検証",
      footerTarget: `対象: ${data.election.name}`,
    },
  };
}
