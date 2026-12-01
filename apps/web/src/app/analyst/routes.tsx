import { Route, Routes } from "react-router-dom";

import { ValuesDiagnosisV2 } from "../../features/values-v2/ValuesDiagnosisV2.js";
import { AppShell } from "../../shared/ui/AppShell.js";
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
          element={<ValuesDiagnosisV2 renderPolicyLink={renderPolicyComparisonLink} />}
        />
        <Route
          path="values/v2"
          element={<ValuesDiagnosisV2 renderPolicyLink={renderPolicyComparisonLink} />}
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
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
