export type VisitorRouteContract = Readonly<{
  path: string;
  heading: string;
  kind: "PUBLIC" | "WILDCARD";
}>;

export const VISITOR_ROUTE_CONTRACTS = [
  { path: "/", heading: "えひめ投票ナビ", kind: "PUBLIC" },
  { path: "/schedule", heading: "選挙日程", kind: "PUBLIC" },
  { path: "/candidates", heading: "候補者一覧", kind: "PUBLIC" },
  {
    path: "/candidates/:candidateId",
    heading: "候補者詳細",
    kind: "PUBLIC",
  },
  { path: "/comparison", heading: "政策比較", kind: "PUBLIC" },
  // テーマ指定つきの政策比較（診断の結果画面から移る行き先。テーマIDは診断の6テーマ）
  { path: "/comparison/:themeId", heading: "政策比較", kind: "PUBLIC" },
  { path: "/venue", heading: "会場閲覧", kind: "PUBLIC" },
  // 地域価値観診断（v2 を基盤に統合。records/values-diagnosis-integration.md）。/values が正式な入口
  { path: "/values", heading: "地域価値観診断", kind: "PUBLIC" },
  // /values の互換ルート（同じ画面）
  { path: "/values/v2", heading: "地域価値観診断", kind: "PUBLIC" },
  { path: "*", heading: "ページが見つかりません", kind: "WILDCARD" },
] as const satisfies readonly VisitorRouteContract[];
