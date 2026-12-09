import type { ComponentType } from "react";

import type { CandidateSummary } from "../../data/types.js";
import type { FeatureLink, HomeTileDetail } from "./pageParts.js";

/**
 * ローカル検証用の実データ（data/electionDataSource.ts の "LOCAL_REAL"）の表示データと画面。
 * #local-election が LOCAL_ELECTION として書き出す。実体は vite.config.ts がモードで選び、
 * localElection.tsx（実データを読み込む。分析者モードだけ）と localElectionExcluded.ts（null）のどちらも、
 * この型で書き出す。実データを含まないビルド（利用者向けの公開ビルドとテスト）では、LOCAL_ELECTION は null になる。
 * 画面の構成は PastElection（pastElectionTypes.ts）と揃える。
 */
export type LocalElection = Readonly<{
  /** 対象候補者（並びは選挙管理委員会の登録の順。優劣を表すものではない） */
  candidates: readonly CandidateSummary[];
  /** ホームの入口（候補者ごとの詳細への入口を含む） */
  homeLinks: readonly FeatureLink[];
  /** ホームのカードに出す名前と説明（行き先の path ごと） */
  homeTileDetails: Readonly<Record<string, HomeTileDetail>>;
  /** ホームの選挙情報のカードと、政策の準備状態の表示 */
  HomeElectionSummary: ComponentType;
  SchedulePage: ComponentType;
  CandidatesPage: ComponentType;
  /** candidateId を渡さないときは、URL（/candidates/:candidateId）の候補者を出す */
  CandidateDetailPage: ComponentType<Readonly<{ candidateId?: string }>>;
  ComparisonPage: ComponentType;
  VenuePage: ComponentType;
  /** 共通の枠（shared/ui/AppShell.tsx）に出す、ローカル検証用の実データの表示 */
  shell: Readonly<{
    /** ヘッダーの帯に出す、ローカル検証用であることの注意 */
    notice: string;
    /** データ種別 REAL_AI の表示名 */
    realAiDataKindLabel: string;
    /** フッターに出す対象の選挙 */
    footerTarget: string;
  }>;
}>;
