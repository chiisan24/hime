/*
 * 政策比較の共通テーマ（6つ）。
 *
 * 地域価値観診断のテーマ（packages/contracts の THEME_IDS）と、同じ値・同じ並びにしている。
 * 診断の結果から政策比較へ移るとき、テーマIDだけで対応するテーマを選べるようにするため。
 * 並びは「テーマ定義順」で、重要度や順位ではない。
 *
 * 契約のパッケージを実行時に読み込まないため（features/values/contractTypes.ts と同じ理由）、
 * ここに同じ値を持つ。値と並びが契約と一致することは data/policyThemes.test.ts で確かめる。
 */
export const POLICY_THEME_IDS = [
  "TRANSPORT",
  "EDUCATION_CHILDCARE",
  "ECONOMY_EMPLOYMENT",
  "HEALTHCARE_WELFARE",
  "DISASTER_PREVENTION",
  "POPULATION_REVITALIZATION",
] as const;

export type PolicyThemeId = (typeof POLICY_THEME_IDS)[number];

/** 画面に出すテーマ名。診断の結果画面のテーマ名と同じ */
export const POLICY_THEME_LABELS: Readonly<Record<PolicyThemeId, string>> = {
  TRANSPORT: "地域交通",
  EDUCATION_CHILDCARE: "教育・子育て",
  ECONOMY_EMPLOYMENT: "地域経済・雇用",
  HEALTHCARE_WELFARE: "医療・福祉",
  DISASTER_PREVENTION: "防災",
  POPULATION_REVITALIZATION: "人口減少・地域活性化",
};

/** 受け取った値が、6つのテーマIDのどれかか（大文字小文字を区別する。利用者の入力は信用しない） */
export function isPolicyThemeId(value: unknown): value is PolicyThemeId {
  return typeof value === "string" && (POLICY_THEME_IDS as readonly string[]).includes(value);
}

/** 画面のテーマ名から、テーマIDを探す（対応がなければ undefined）。対応の元は POLICY_THEME_LABELS だけ */
export function policyThemeIdOfLabel(label: string): PolicyThemeId | undefined {
  return POLICY_THEME_IDS.find((themeId) => POLICY_THEME_LABELS[themeId] === label);
}

/**
 * 政策比較の、テーマ指定つきの行き先（/comparison/<テーマID>）。
 * テーマIDは英大文字と下線だけなので、そのままパスに入れられる。診断の結果画面のリンクと、
 * 政策比較画面のテーマの切り替えが、同じ関数で行き先を作る（形が食い違わないようにする）。
 */
export function comparisonPathOfTheme(themeId: PolicyThemeId): string {
  return `/comparison/${themeId}`;
}
