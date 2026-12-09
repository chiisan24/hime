import { useEffect, useState } from "react";

import { NoticeBar } from "../../../shared/ui/NoticeBar.js";
import { QuestionBasisNote, RegionalEvidencePanel } from "../components/RegionalEvidence.js";
import type { UiQuestionSet } from "../questionSets.js";
import { basisCountsOf, LOCAL_REGIONAL_EVIDENCE_URL, parseRegionalEvidence, REGIONAL_EVIDENCE_EXPORT_COMMAND, themeBasisOf } from "../regionalEvidence.js";
import type { UiRegionalEvidence } from "../regionalEvidence.js";
import { ValuesDiagnosisV2 } from "../ValuesDiagnosisV2.js";

/*
 * ローカル専用のプレビューの #regional-evidence: 実データの根拠をつないだ、地域価値観診断の試作。
 * - 根拠のファイルは開発サーバーが渡す（vite.config.ts。data/real/work/ の外には置かない。ビルドには入らない）。
 * - 質問は未承認の下書き（DRAFT）のまま。質問画面に、テーマの根拠（公式データのある分野か、仮想的な判断場面か）を出す。
 * - 結果画面は、回答から計算したレーダー（axisAnalysis.ts）の下に、テーマごとの事実とAIの課題の候補を出す。
 */

export type EvidenceLoadResult =
  | Readonly<{ kind: "LOADED"; evidence: UiRegionalEvidence }>
  | Readonly<{ kind: "MISSING" }>
  | Readonly<{ kind: "INVALID" }>;

type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

/** 開発サーバーから根拠のファイルを読む。ないときは MISSING、読めない・形が違うときは INVALID */
export async function loadLocalEvidence(fetcher: Fetcher = (url, init) => fetch(url, init)): Promise<EvidenceLoadResult> {
  try {
    const response = await fetcher(LOCAL_REGIONAL_EVIDENCE_URL, { cache: "no-store" });
    if (response.status === 404) {
      return { kind: "MISSING" };
    }
    if (!response.ok) {
      return { kind: "INVALID" };
    }
    const evidence = parseRegionalEvidence(await response.json());
    return evidence === null ? { kind: "INVALID" } : { kind: "LOADED", evidence };
  } catch {
    return { kind: "INVALID" };
  }
}

type State = Readonly<{ kind: "LOADING" }> | EvidenceLoadResult;

export function RegionalEvidencePreview({
  questionSet,
  load = loadLocalEvidence,
}: Readonly<{ questionSet: UiQuestionSet; load?: () => Promise<EvidenceLoadResult> }>) {
  const [state, setState] = useState<State>({ kind: "LOADING" });

  useEffect(() => {
    let active = true;
    void load().then((result) => {
      if (active) {
        setState(result);
      }
    });
    return () => {
      active = false;
    };
  }, [load]);

  if (state.kind === "LOADING") {
    return <p role="status">地域の根拠を読み込んでいます…</p>;
  }
  if (state.kind !== "LOADED") {
    return (
      <NoticeBar>
        {state.kind === "MISSING" ? "地域の根拠のファイルがまだありません。" : "地域の根拠のファイルを読めませんでした（形が違います）。"}
        リポジトリの最上位で <code>{REGIONAL_EVIDENCE_EXPORT_COMMAND}</code> を実行してから、この画面を読み込み直してください。
      </NoticeBar>
    );
  }

  const { evidence } = state;
  const counts = basisCountsOf(evidence, questionSet.questions);
  return (
    <div className="grid gap-4">
      <NoticeBar>
        ローカルでの確認専用の画面です。地域課題に基づく未承認の下書き（{questionSet.label}
        ）に、実データの根拠をつないでいます。公式データのある分野の質問は{counts.official}問、仮想的な判断場面の質問は{counts.fictional}
        問です。AIの候補は提案で、事実ではありません。公開の画面（/values）は、承認（A5〜A8）までは架空のデモのままです。
      </NoticeBar>
      <ValuesDiagnosisV2
        questionSet={questionSet}
        renderQuestionExtra={(question) => <QuestionBasisNote basis={themeBasisOf(evidence, question.themeId)} />}
        renderResultExtra={({ questionSet: answered }) => <RegionalEvidencePanel evidence={evidence} questions={answered.questions} />}
      />
    </div>
  );
}
