import { AppLink } from "../navigation.js";
import type { ThemeId } from "../../features/values/contractTypes.js";
import type { UiPolicyLinkRenderArgs } from "../../features/values-v2/uiTypes.js";

/*
 * 価値観診断（v2）の結果画面から、政策比較画面へ移るリンク。
 * 行き先は /comparison?theme=（診断の ThemeId）。政策比較画面が ?theme= を読む処理は、別の担当（西原さん）の実装で、
 * この関数は行き先の文字列を作ってリンクにするだけ。ルート契約（パスの一覧）は変えない。
 * visitor と analyst の routes.tsx が、同じ関数を ValuesDiagnosisV2 に渡す。
 */

/** 診断のテーマから、政策比較画面のテーマ指定つきの行き先を作る。ThemeId は英大文字と下線だけなので、そのまま使える */
export function policyComparisonPath(themeId: ThemeId): string {
  return `/comparison?theme=${encodeURIComponent(themeId)}`;
}

/** v2 の結果画面に渡す、「この分野の政策を見る」リンクを作る関数 */
export function renderPolicyComparisonLink({ themeId, className, children }: UiPolicyLinkRenderArgs) {
  return (
    <AppLink className={className} data-policy-link={themeId} to={policyComparisonPath(themeId)}>
      {children}
    </AppLink>
  );
}
