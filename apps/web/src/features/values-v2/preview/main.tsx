import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";

import { AppShell, VISITOR_NAV_ITEMS } from "../../../shared/ui/AppShell.js";
import { NoticeBar } from "../../../shared/ui/NoticeBar.js";
import { SectionCard } from "../../../shared/ui/SectionCard.js";
import { SurveyPanel } from "../../values-survey/SurveyPanel.js";
import { SurveyReportPreview } from "../../values-survey/SurveyReportPreview.js";
import { SAMPLE_AXIS_VALUES } from "../axisAnalysis.js";
import { ValueAxisRadar } from "../components/ValueAxisRadar.js";
import { UI_VALUE_AXES } from "../demoDilemmas.js";
import { REGIONAL_DRAFT_QUESTION_SET } from "../drafts/regionalDilemmas.draft.js";
import { AxisCardsExtraRendererContext } from "../resultSlots.js";
import { ValuesDiagnosisV2 } from "../ValuesDiagnosisV2.js";
import { RegionalEvidencePreview } from "./RegionalEvidencePreview.js";
import "../../../styles.css";

/*
 * 開発中の画面確認専用（ローカル専用のプレビュー）。
 * `npm run dev` のあと http://127.0.0.1:5173/values-v2-preview.html で開く。
 * Vite のビルドは index.html だけを入口にするため、この画面は dist に入らない（公開の画面からも読み込まない）。
 * 地域価値観診断は /values（互換ルートの /values/v2 も同じ画面）に登録したため、公開の質問（DEMO）はアプリの中で確かめられる。
 * この画面は、次のために残している。
 * - #radar-sample: 診断の代わりに、レーダーの表示部品をサンプル値で確かめる（分析結果ではない）。
 * - #regional-draft: 地域課題に基づく未承認の下書き12問（DRAFT）で、診断の流れを確かめる。結果画面の下に、
 *   地域の傾向調査（任意・匿名）の協力のお願いの試作を出す（送信しない）。公開の画面には出さない。
 * - #survey-report: 地域の傾向調査の集計の見本（架空データ。行政に渡す表の形）。
 * - #regional-evidence: 下書き12問に、実データの根拠（公式データの事実とAIの課題の候補）をつないだ試作。
 *   根拠のファイルは `npm run regional-values -- real evidence export` が data/real/work/ に書き（Git の管理外）、
 *   開発サーバーだけが渡す（vite.config.ts）。質問画面にテーマの根拠を、結果画面のレーダーの下に根拠の一覧を出す。
 * 共通の枠は公開の画面と同じ見た目にするため、MemoryRouter の "/values" の上に AppShell を置く。
 * 診断の結果画面のレーダーは、回答から計算した値で描く（axisAnalysis.ts）。サンプル値は #radar-sample の欄だけに出す。
 */

function RadarSample() {
  return (
    <div className="mt-6">
      <SectionCard title="表示部品の確認用（サンプル値。分析結果ではありません）">
        <ValueAxisRadar axes={UI_VALUE_AXES} sample values={SAMPLE_AXIS_VALUES} />
      </SectionCard>
    </div>
  );
}

/** 未承認の下書き（DRAFT）と調査の試作の確認。公開の画面ではないことを、診断の上に出す */
function RegionalDraftPreview() {
  return (
    <div className="grid gap-4">
      <NoticeBar>
        ローカルでの確認専用の画面です。地域課題に基づく未承認の下書き（{REGIONAL_DRAFT_QUESTION_SET.label}
        ）を表示しています。結果画面の「6つの考え方」のカードのすぐ後ろに、地域の未来を考えるアンケートの試作を出します（送信しません）。公開の画面（/values）の質問は、承認（A5〜A7）までは架空のデモのままです。
      </NoticeBar>
      {/* アンケートは、結果画面の「6つの考え方」のカードのすぐ後ろ（詳しい分析の前）に出す。差し込み口は resultSlots.ts */}
      <AxisCardsExtraRendererContext.Provider
        value={({ answers }) => <SurveyPanel answers={answers} questionSet={REGIONAL_DRAFT_QUESTION_SET} />}
      >
        <ValuesDiagnosisV2 questionSet={REGIONAL_DRAFT_QUESTION_SET} />
      </AxisCardsExtraRendererContext.Provider>
    </div>
  );
}

/** 分析結果とサンプル値を同じ画面に並べないよう、#radar-sample のときはサンプルの欄だけを出す */
function PreviewPage() {
  switch (window.location.hash) {
    case "#radar-sample":
      return <RadarSample />;
    case "#regional-draft":
      return <RegionalDraftPreview />;
    case "#survey-report":
      return <SurveyReportPreview questionSet={REGIONAL_DRAFT_QUESTION_SET} />;
    case "#regional-evidence":
      return <RegionalEvidencePreview questionSet={REGIONAL_DRAFT_QUESTION_SET} />;
    default:
      return <ValuesDiagnosisV2 />;
  }
}

const rootElement = document.querySelector<HTMLElement>("#root");
if (rootElement === null) {
  throw new Error("Root element was not found");
}

createRoot(rootElement).render(
  <StrictMode>
    <MemoryRouter initialEntries={["/values"]}>
      <Routes>
        <Route element={<AppShell navigationItems={VISITOR_NAV_ITEMS} />}>
          <Route element={<PreviewPage />} path="*" />
        </Route>
      </Routes>
    </MemoryRouter>
  </StrictMode>,
);
