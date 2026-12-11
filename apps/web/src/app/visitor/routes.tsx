import { Route, Routes } from "react-router-dom";

import { ValuesDiagnosisV2 } from "../../features/values-v2/ValuesDiagnosisV2.js";
import { AppShell, VISITOR_NAV_ITEMS } from "../../shared/ui/AppShell.js";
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
  VisitorHomePage,
} from "../public/pages.js";

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<AppShell navigationItems={VISITOR_NAV_ITEMS} />}>
        <Route index element={<VisitorHomePage />} />
        <Route path="schedule" element={<SchedulePage />} />
        <Route path="candidates" element={<CandidatesPage />} />
        <Route path="candidates/:candidateId" element={<CandidateDetailPage />} />
        <Route path="comparison" element={<ComparisonPage />} />
        {/* テーマ指定つきの政策比較。診断の結果画面の「この分野の政策を見る」の行き先（/comparison/<テーマID>） */}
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
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
