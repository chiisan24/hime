import { Route, Routes } from "react-router-dom";

import { ValuesDiagnosisV2 } from "../../features/values-v2/ValuesDiagnosisV2.js";
import { AppShell, VISITOR_NAV_ITEMS } from "../../shared/ui/AppShell.js";
import { renderPolicyComparisonLink } from "../public/policyComparisonLink.js";
import {
  CandidateDetailPage,
  CandidatesPage,
  ComparisonPage,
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
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
