# 架空の知事選挙デモ（P0）の実装記録と、診断との連携契約案

**状態: 実装済み（未コミット）。診断との連携は、B案（パス `/comparison/:themeId`）で実装済み。西原さんと合意済み（承認者名・日付は下の欄に、実際に判断した人が記入する）。**

| 項目 | 内容 |
| --- | --- |
| 作成 | Kiro（AI）。2026-12-01（作業環境の日付） |
| 作業のもとにした main | `b0320ed`（PR #23 のあと） |
| 変更しないもの | 既存の仕様書（本書は、新しく足した記録）、診断の質問・6軸の計算・レーダー・回答の状態管理（`features/values*`。コメント1行のみ変更）、`scripts/build-boundary.mjs` の検査の処理（公開パスの一覧に1行足しただけ）、`packages/*`、`apps/api` |
| 承認者名・承認日 | （未記入。実際に判断した人が記入する。推測では書かない） |

## 1. 何を作ったか

既存の選挙関連の画面は、`data/mock/electionMockData.ts` にデータを入れると、4つのページ（日程・候補者・政策比較・会場）が自動で表示に切り替わる作りだった。新しい画面は作らず、データと契約を足した。

| 追加・変更 | 内容 |
| --- | --- |
| `data/mock/electionMockData.ts` | 架空の愛媛県知事選挙、候補者3名、6テーマ×3名の政策（18件）、架空の出典3件、会場の説明2件 |
| `data/mock/types.ts` | データ契約の拡張（すべて省略できる。省略した場合の表示は以前のまま） |
| `data/policyThemes.ts`（新規） | 政策比較の共通テーマ6つ。診断のテーマ（`THEME_IDS`）と同じ値・同じ並び |
| `services/comparisonTheme.ts`（新規） | 最初に選ぶテーマの決め方（外から入る値を信用しない） |
| `app/public/pages.tsx` | 比較カードの項目に値を出す、候補者詳細にテーマ別の政策と出典を出す、架空の表示、`ComparisonPage` が初期テーマを受け取る、`ComparisonThemePage`（`/comparison/:themeId` の入口） |
| `app/visitor/*`、`app/analyst/*` の `routeContracts.ts`・`routes.tsx` | `/comparison/:themeId` を、両モードに同じ形で追加（`/values/v2` を足したときと同じ、通常の登録） |
| `scripts/build-boundary.mjs` | 公開パスの一覧 `PUBLIC_ROUTE_PATHS` に `/comparison/:themeId` を1行追加。検査の処理は変更していない |
| `app/public/policyComparisonLink.tsx` | 診断の結果のリンクの行き先を `/comparison/<テーマID>` に変更（`comparisonPathOfTheme` を使う） |
| `shared/ui/AppShell.tsx` | 共通ナビの「政策比較」の `end` を `true` → `false`。`/comparison/TRANSPORT` でも「政策比較」を現在の画面として示すため（候補者と同じ指定）。共通ファイルなので、コミット前に確認が要る |

## 2. データ契約

| 項目 | 内容 |
| --- | --- |
| 選挙の識別 | `electionId`、`municipalityId`（自治体ID）、`electionKind`（`GOVERNOR` など）。市町長選挙などに広げるときは、データだけで区別できる。今回の実装は `GOVERNOR` だけ |
| 候補者の人数 | 固定しない。`candidates` の件数がそのまま人数（今は3名。テストは2名以上を求める） |
| 実在との切り分け | `dataKind: "FICTIONAL_DEMO"`。出典の `kind` は型が `FICTIONAL_DEMO` だけで、実在の資料は、この型では書けない |
| 比較の記載 | `entries` の `fields`（対象・内容・条件・例外・否定・実施段階・期限）と `sourceId`。`fields` を持つ記載では、書かれていない項目を「記載なし」、持たない記載では従来どおり「開発中」と出す |
| 出典 | 候補者ごとの架空のパンフレット。URL を持たない（実在の公式資料と誤認させない） |

実在との誤認を防ぐ対策: 選挙名・候補者名・党派・資料名のすべてに「架空」と書く。投票日は 2099-04-12（実在の選挙日と重ならない）。画面に、架空である旨の通知を常に出す。

中立性の対策: 各テーマで、3つの異なる取り組み方を候補者ごとに入れ替えて割り当て、特定の候補者の傾きが偏らないようにした。要約の長さが偏らないこと、全候補者が同じ項目を持つことは、テストで確かめる。並び順はデータの並びのままで、画面は並べ替えない。

## 3. 診断との連携: テーマの受け取り方（B案で実装）

### 3.1 事実の確認

| 事実 | 根拠 |
| --- | --- |
| 診断側は、以前は `/comparison?theme=<ThemeId>` へ送っていた（PR #22） | `app/public/policyComparisonLink.tsx` |
| 公開ビルドの境界検査は、`useSearchParams`、`URLSearchParams`、`createSearchParams` の使用と、`location.search`／`location.hash` の参照を拒否する | `apps/web/scripts/build-boundary.mjs` |
| 検査の趣旨は、実行時の入力で**アプリのモード**（visitor・analyst）を切り替えられないようにすること | `visitor-analyst-mode-separation/requirements.md` の `Runtime_Mode_Source`（36行） |
| 検査の実装は、識別子を一律に拒否する。`?theme=` はモードを変えないが、そのままでは検査を通らない | 同上 |

### 3.2 採らなかった方法

- A（遷移の状態）: URL で指定できず、再読み込みで消える。`navigation.tsx` の変更も要る。
- C（クエリ `?theme=` ＋ 検査の変更）: 検査を弱める変更になる。
- 検査を通すためだけの書き方（`const { search } = useLocation()`）: 検査の意図を、書き方で避けるだけなので採らない。

### 3.3 採用: B（パス `/comparison/:themeId`）

| 項目 | 内容 |
| --- | --- |
| 合意 | 西原さんと合意（日付・記入者は、承認者の欄に記入する） |
| 受け取り | `ComparisonThemePage` が `useParams` で `themeId` を読み、`ComparisonPage` へ渡す。クエリ文字列、ハッシュ、保存領域は読まない。検査の処理は変更していない（`useParams` は、候補者詳細と同じく許されている） |
| 最初のテーマ | `resolveInitialTheme` が決める。結果は、`MATCHED`（URL のテーマを選ぶ）、`NONE`（指定なし。先頭を選ぶ）、`UNKNOWN_ID`（未知の値。先頭を選び、固定の案内文を出す）、`NOT_PROVIDED`（テーマは正しいが、データがない。先頭を選び、案内を出す） |
| 切り替え | テーマのボタンを押すと、`navigate("/comparison/<ID>", { replace: true })` で URL を置き換える。表示と URL が一致し、履歴は増えない。再読み込み、共有、戻る操作でも同じテーマが開く |
| 不正な値 | 入力された値は画面に出さない（案内の文は固定）。HTML としても解釈しない（React の通常の出力） |
| `/comparison` | これまでどおり使える（指定なし。先頭のテーマ） |
| テーマの定義 | `data/policyThemes.ts` の1か所。診断の `THEME_IDS`・`DEMO_DILEMMAS` のラベルとの一致は、テストで確かめる |

### 3.4 診断側への影響

リンクの行き先が `/comparison?theme=…` から `/comparison/…` に変わった。診断の質問・6軸・レーダー・回答の状態は、変更していない。回答の値は URL や外部通信に出ない（出るのは、パスのテーマIDだけ）。`features/values-v2/ValuesDiagnosisV2.test.tsx` と `drafts/regionalDilemmasConnection.test.tsx` は、リンクの描画を差し替えるテスト用の部品に、古い形の URL（`?theme=`）を書いたまま。本番のコードを使わないので結果に影響せず、西原さんの担当のファイルなので、変更していない。
## 4. 既存仕様との食い違い（本文は変えていない。提案のみ）

| 仕様 | 食い違い | 提案 |
| --- | --- | --- |
| `ehime-vote-navigator` | 対象を2022年の第20回愛媛県知事選挙とし、「ローカル限定デモ」「完成期限 2026-11-15」「一般公開しない」とする（requirements 5行）。政策比較は「固定7テーマ・2候補者」（design 486行ほか）。現在は、架空の知事選挙を、公開のデモとして出し、6テーマ・3名 | 先頭に、「現在の方針（架空の知事選挙・公開デモ・6テーマ）」の注記を足す。2022年の記述は、過去選挙として残す |
| `multi-election-ai-analysis` | 「2026年の愛媛県知事選挙を現在選挙として追加」「`apps/web` は変更しない」「`config/themes.json` は教育・経済・防災の3テーマ」（requirements 5、13行） | 架空の選挙を「デモ選挙」として扱う旨の注記。テーマ設定（3テーマ）と、診断の6テーマとの対応は、AI処理（P1）の前に決める |
| `ai-policy-matching` | 一致度・網羅率を計算して表示し、12問の質問を持つ（requirements 9、19行ほか） | 現方針（一致率・ランキングなし、診断は別機能）との矛盾を示す注記。本文は、将来の参考として残す |
| `visitor-analyst-mode-separation` | `Runtime_Mode_Source` は、モードを変える入力源（36行）。実装の検査は、識別子を一律に拒否する | 検査の趣旨と実装のずれを、記録として残す（3.1）。検査の見直しは、別の判断 |
| `regional-values-map` | `design.md` の「図の形式の決定」は、レーダーは v2 に限って採用（`9d37067` で追記済み） | 本件では対象外 |
| `bedrock-api-key-access`、`session-api-redaction-regression` | ローカル専用。公開画面とは接続しない | 方針と一致。変更不要 |

## 5. 未実装・承認待ち

| 項目 | 状態 |
| --- | --- |
| P1（AI による政策の抽出・分類） | 別途（本書の範囲外）。既存の `apps/api/src/analysis/` と `config/themes.json`（3テーマ）の整理が先に要る |
| P2（管理者画面、Bedrock の実呼び出し、実在の選挙データ、複数選挙） | 対象外 |
| `AppShell.tsx` の `end: false` | 共通ファイルの変更。コミット前に承認が要る |
| 診断側のテスト用部品の古い URL 表記 | 西原さんの担当。次に診断側を触るときに直す |
| 架空の政策文、候補者の経歴・党派名、投票日、会場の説明の確認 | 人の確認が要る（実在の人物・団体・政党に似ていないか、各候補者の分量と調子が揃っているか） |
