import { Route, Routes } from "react-router-dom";

import { ValuesDiagnosis } from "../../features/values/ValuesDiagnosis.js";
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
        <Route path="values" element={<ValuesDiagnosis />} />
        <Route
          path="values/v2"
          element={<ValuesDiagnosisV2 renderPolicyLink={renderPolicyComparisonLink} />}
        />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
