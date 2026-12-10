import { LOCAL_ELECTION } from "#local-election";
import { useState, type MouseEvent } from "react";

import { NoticeBar } from "../../../shared/ui/NoticeBar.js";
import { AppLink } from "../../navigation.js";
import type { LocalElection } from "../../public/localElectionTypes.js";
import { PageIntro, SECONDARY_LINK_CLASS, StatusPanel } from "../../public/pageParts.js";

/*
 * 分析者モードの「ローカル確認画面」（/analyst/local-check）。
 * 選挙情報の更新画面で保存した内容が、選挙の画面（選挙日程・候補者・会場閲覧など）にどう出るかを確認する。
 * data/electionDataSource.ts を書き換えずに、ローカル検証用の実データの画面（#local-election）をここに出す。
 * 利用者向けの画面の表示データは切り替えない（URLなどの実行時の入力で切り替えない、という決まりのとおり）。
 * #local-election は、利用者向けのビルドとテストでは null の差し替えになり、実データは入らない。
 */

type View = "home" | "schedule" | "candidates" | "candidate" | "comparison" | "venue";

const VIEWS: readonly (readonly [Exclude<View, "candidate">, string])[] = [
  ["home", "選挙情報"],
  ["schedule", "選挙日程"],
  ["candidates", "候補者一覧"],
  ["comparison", "政策比較"],
  ["venue", "資料と確認の状況"],
];

const TAB_CLASS =
  "inline-flex min-h-11 items-center rounded-full border px-4 py-2 text-sm font-bold transition aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white";

/** 画面の中のリンク（/schedule など）を、この画面の中の切り替えにする。ほかのリンクはそのまま */
function viewOf(href: string): Readonly<{ candidateId: string | null; view: View }> | null {
  const path = href.split(/[?#]/u, 1)[0] ?? "";
  if (path === "/") {
    return { candidateId: null, view: "home" };
  }
  if (path === "/schedule" || path === "/venue" || path === "/candidates") {
    return { candidateId: null, view: path.slice(1) as View };
  }
  if (path === "/comparison" || path.startsWith("/comparison/")) {
    return { candidateId: null, view: "comparison" };
  }
  const candidate = /^\/candidates\/([^/]+)$/u.exec(path);
  return candidate === null ? null : { candidateId: decodeURIComponent(candidate[1] ?? ""), view: "candidate" };
}

export function LocalCheckView({ localElection }: Readonly<{ localElection: LocalElection | null }>) {
  const [view, setView] = useState<View>("schedule");
  const [candidateId, setCandidateId] = useState<string>("");

  const intro = (
    <PageIntro
      description="選挙情報の更新画面で保存した内容が、選挙の画面にどう表示されるかを確認します。この端末だけの確認用で、公開版には表示されません。"
      eyebrow="ローカル分析"
      title="ローカル確認画面"
    />
  );
  const backLink = (
    <AppLink className={SECONDARY_LINK_CLASS} to="/analyst/election-admin">
      選挙情報の更新に戻る
    </AppLink>
  );

  if (localElection === null) {
    return (
      <div className="flex flex-col gap-5">
        {intro}
        <StatusPanel className="" statusCode="no-data" title="確認用のデータがありません">
          <p>この画面は、分析者モードの開発用サーバーで開いたときだけ、保存した選挙情報を表示します。</p>
        </StatusPanel>
        <div>{backLink}</div>
      </div>
    );
  }

  function onClickCapture(event: MouseEvent<HTMLDivElement>) {
    const anchor = event.target instanceof Element ? event.target.closest("a") : null;
    const href = anchor?.getAttribute("href");
    const next = href === undefined || href === null ? null : viewOf(href);
    if (next === null) {
      return;
    }
    // 選挙の画面のリンクで、表示データの違う通常の画面へ移らないようにする
    event.preventDefault();
    setView(next.view);
    setCandidateId(next.candidateId ?? "");
  }

  const { CandidateDetailPage, CandidatesPage, ComparisonPage, HomeElectionSummary, SchedulePage, VenuePage } = localElection;
  return (
    <div className="flex flex-col gap-5">
      {intro}
      <NoticeBar>
        画面の上と下の帯は、通常の設定のままです。この下に出るのが、保存した選挙情報の表示です。「手入力」と出ている値は、選挙情報の更新画面で入力した値で、公式資料から読み取った値ではありません。
      </NoticeBar>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="確認する画面">
        {VIEWS.map(([value, label]) => (
          <button
            aria-pressed={view === value}
            className={TAB_CLASS}
            key={value}
            onClick={() => setView(value)}
            type="button"
          >
            {label}
          </button>
        ))}
        {backLink}
      </div>
      <div className="rounded-[var(--radius-card)] border-2 border-dashed border-line p-3 sm:p-5" data-local-check-view={view} onClickCapture={onClickCapture}>
        {view === "home" ? <HomeElectionSummary /> : null}
        {view === "schedule" ? <SchedulePage /> : null}
        {view === "candidates" ? <CandidatesPage /> : null}
        {view === "candidate" ? <CandidateDetailPage candidateId={candidateId} /> : null}
        {view === "comparison" ? <ComparisonPage /> : null}
        {view === "venue" ? <VenuePage /> : null}
      </div>
    </div>
  );
}

/** /analyst/local-check の画面 */
export function AnalystLocalCheckPage() {
  return <LocalCheckView localElection={LOCAL_ELECTION} />;
}
