import { isPolicyThemeId, POLICY_THEME_LABELS } from "../data/policyThemes.js";

/*
 * 政策比較画面の「最初に選ぶテーマ」を決める。
 *
 * 渡されたテーマID（診断の結果から移ってきたときなど）は、表示するテーマの初期の選択にだけ使う。
 * - 保存・送信・ログ出力をしない。
 * - 候補者の並び順や表示内容を変えない（テーマの選択だけが変わる）。
 * - 6つのテーマIDのどれでもない値は無視する（外から入る値を信用しない）。
 * - データに対応するテーマがないときは、推測で補わず、先頭のテーマを表示する。
 */

export type InitialThemeStatus =
  /** テーマIDを受け取っていない。先頭のテーマを選ぶ */
  | "NONE"
  /** 受け取ったテーマIDに当たるテーマがあり、それを選んだ */
  | "MATCHED"
  /** 6つのテーマIDのどれでもない値だった。無視して先頭のテーマを選ぶ */
  | "UNKNOWN_ID"
  /** テーマIDは正しいが、このデータには対応するテーマがない。先頭のテーマを選ぶ */
  | "NOT_PROVIDED";

export type InitialThemeResolution = Readonly<{
  /** 最初に選ぶテーマ名（データのテーマが1つもなければ空文字） */
  selected: string;
  status: InitialThemeStatus;
  /** NOT_PROVIDED のとき、見つからなかったテーマの名前（画面の案内に使う） */
  missingThemeLabel?: string;
}>;

export function resolveInitialTheme(themes: readonly string[], themeId: unknown): InitialThemeResolution {
  const first = themes[0] ?? "";
  if (themeId === undefined || themeId === null) {
    return { selected: first, status: "NONE" };
  }
  if (!isPolicyThemeId(themeId)) {
    return { selected: first, status: "UNKNOWN_ID" };
  }

  const label = POLICY_THEME_LABELS[themeId];
  return themes.includes(label)
    ? { selected: label, status: "MATCHED" }
    : { selected: first, status: "NOT_PROVIDED", missingThemeLabel: label };
}
