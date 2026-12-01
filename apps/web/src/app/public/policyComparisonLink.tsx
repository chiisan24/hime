import { comparisonPathOfTheme } from "../../data/policyThemes.js";
import type { ThemeId } from "../../features/values/contractTypes.js";
import type { UiPolicyLinkRenderArgs } from "../../features/values-v2/uiTypes.js";
import { AppLink } from "../navigation.js";

/*
 * 価値観診断（v2）の結果画面から、政策比較画面へ移るリンク。
 * 行き先は /comparison/<ThemeId>（例: /comparison/TRANSPORT）。テーマIDをパスで渡す（西原さんとの合意。案B）。
 * 以前のクエリ方式（/comparison?theme=…）は、公開ビルドの境界検査が `useSearchParams` などを拒否するため、
 * 検査を弱めずに済む、パス方式に変えた。パスのテーマIDは、政策比較画面（ComparisonThemePage）が useParams で読む。
 * 行き先の作り方は data/policyThemes.ts の comparisonPathOfTheme に1か所だけ置く（政策比較画面のテーマの切り替えと同じ形）。
 * visitor と analyst の routes.tsx が、同じ関数を ValuesDiagnosisV2 に渡す。
 */

/**
 * 診断のテーマから、政策比較画面のテーマ指定つきの行き先を作る。
 * ThemeId（診断の6テーマ）と政策比較のテーマIDは同じ値（data/policyThemes.ts の POLICY_THEME_IDS）。
 */
export function policyComparisonPath(themeId: ThemeId): string {
  return comparisonPathOfTheme(themeId);
}

/** v2 の結果画面に渡す、「この分野の政策を見る」リンクを作る関数 */
export function renderPolicyComparisonLink({ themeId, className, children }: UiPolicyLinkRenderArgs) {
  return (
    <AppLink className={className} data-policy-link={themeId} to={policyComparisonPath(themeId)}>
      {children}
    </AppLink>
  );
}
