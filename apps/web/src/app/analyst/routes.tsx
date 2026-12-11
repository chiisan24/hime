import { Route, Routes } from "react-router-dom";

import { ValuesDiagnosisV2 } from "../../features/values-v2/ValuesDiagnosisV2.js";
import { AppShell } from "../../shared/ui/AppShell.js";
import { clearSharedAnswers } from "../../features/candidate-difference/sharedAnswers.js";
import { renderCandidateDifferenceNextStep } from "../public/candidateDifference.js";
import { renderPolicyComparisonLink } from "../public/policyComparisonLink.js";
import {
  CandidateDetailPage,
  CandidatesPage,
  ComparisonPage,
  ComparisonThemePage,
  NotFoundPage,
  SchedulePage,
  VenuePage,
} from "../public/pages.js";
import { AnalystElectionAdminPage } from "./electionAdmin/ElectionAdminPage.js";
import { AnalystLocalCheckPage } from "./electionAdmin/LocalCheckPage.js";
import { ANALYST_NAV_ITEMS } from "./navigationItems.js";
import {
  AnalystAwsPage,
  AnalystEvaluationPage,
  AnalystHomePage,
  AnalystP0Page,
  AnalystReadinessPage,
  AnalystReviewPage,
  AnalystRunDetailPage,
  AnalystRunsPage,
  AnalystSourcesPage,
  AnalystVerificationPage,
} from "./pages.js";

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell navigationItems={ANALYST_NAV_ITEMS} />}>
        <Route index element={<AnalystHomePage />} />
        <Route path="schedule" element={<SchedulePage />} />
        <Route path="candidates" element={<CandidatesPage />} />
        <Route path="candidates/:candidateId" element={<CandidateDetailPage />} />
        <Route path="comparison" element={<ComparisonPage />} />
        <Route path="comparison/:themeId" element={<ComparisonThemePage />} />
        <Route path="venue" element={<VenuePage />} />
        {/* 地域価値観診断（v2 を基盤に統合）。/values が正式な入口で、/values/v2 は同じ画面の互換ルート */}
        <Route
          path="values"
          element={
            <ValuesDiagnosisV2
              enableSavedResult
              onAnswersCleared={clearSharedAnswers}
              renderPolicyLink={renderPolicyComparisonLink}
              renderResultNextStep={renderCandidateDifferenceNextStep}
            />
          }
        />
        <Route
          path="values/v2"
          element={
            <ValuesDiagnosisV2
              enableSavedResult
              onAnswersCleared={clearSharedAnswers}
              renderPolicyLink={renderPolicyComparisonLink}
              renderResultNextStep={renderCandidateDifferenceNextStep}
            />
          }
        />
        <Route path="analyst/readiness" element={<AnalystReadinessPage />} />
        <Route path="analyst/sources" element={<AnalystSourcesPage />} />
        <Route path="analyst/runs" element={<AnalystRunsPage />} />
        <Route path="analyst/runs/:runId" element={<AnalystRunDetailPage />} />
        <Route
          path="analyst/verification/:artifactId"
          element={<AnalystVerificationPage />}
        />
        <Route path="analyst/review/:artifactId" element={<AnalystReviewPage />} />
        <Route path="analyst/evaluation" element={<AnalystEvaluationPage />} />
        <Route path="analyst/p0" element={<AnalystP0Page />} />
        <Route path="analyst/aws" element={<AnalystAwsPage />} />
        {/* ローカル専用の選挙情報の更新（ローカルAPI npm run election-admin が保存する。公開ビルドには入らない） */}
        <Route path="analyst/election-admin" element={<AnalystElectionAdminPage />} />
        {/* 保存した選挙情報を、選挙の画面の形で確認する（data/electionDataSource.ts は書き換えない） */}
        <Route path="analyst/local-check" element={<AnalystLocalCheckPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
