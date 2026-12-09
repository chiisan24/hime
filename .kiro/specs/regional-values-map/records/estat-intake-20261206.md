# e-Stat 公式データの前処理・取り込みの記録（3テーマ、2026-12-06）

**状態: 取り込み済み（台帳は `CANDIDATE`）。事実項目4件は `PROVISIONAL`（未検証）。** 利用の可否・送信の可否・採用は人が決める前で、すべて `UNKNOWN`。AWS と Bedrock は呼んでいない。12問の質問、診断の画面、選挙の画面は変えていない。commit・push・merge はしていない。

| 項目 | 内容 |
| --- | --- |
| 作業 | Kiro（AI）。2026-12-06〜07（作業環境の日付）。ブランチ `nishi15` |
| 指示 | 西原さんの指示「公式データの前処理・取り込み」（3テーマ各1件程度を、前処理・取り込み・検証まで） |
| 新しい依存 | なし。xlsx は `node:zlib`（Node標準）で読む小さな読み取り器を作った |
| 取得 | 3件とも e-Stat の「ファイル」から直接ダウンロードできた（GET のみ、ログインなし）。手動の操作は不要だった |

## 1. 取得した原本（変更せず保持）

原本は `data/real/open-data/e-stat/` の下（Git管理外）。各ファイルの隣に取得の記録（`<ファイル名>.receipt.json`: URL、HTTPの状態、ヘッダ、バイト数、SHA-256、取得日時）がある。

| テーマ | 統計表 | e-Stat の表番号・ID | 原本 | バイト数 | SHA-256 | 取得日時（UTC） | 公開（更新）日 | 調査時点 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 医療・福祉 | 令和７年医療施設（動態）調査 二次医療圏・市区町村編 第１表 病院数；病床数，病院－病床の種類・二次医療圏・市区町村別 | N1、statInfId `000040501271`、CSV | `medical-facility-dynamic-2025/000040501271/n0001.csv`（Shift_JIS、CRLF） | 127,981 | `4cabedfef54e720c4737c2456e39f82206b212656649f7bc61cf160a55ed62d2` | 2026-12-06T16:05:00.213Z | 2026-09-29 | 2025-10-01 |
| 地域交通 | 令和２年国勢調査 従業地・通学地による人口・就業状態等集計 第１８表 利用交通手段，常住地又は従業地・通学地別通勤者・通学者数（15歳以上）－全国，都道府県，市区町村 | 表18、statInfId `000032214691`、EXCEL | `census-2020/000032214691/e18.xlsx` | 2,582,079 | `d31f37e8924ec3aafa5ca4080e4228c5a2a9ebc6d74ce5833577f8784fcbf2ad` | 2026-12-06T16:05:03.449Z | 2022-07-22 | 2020-10-01 |
| 地域経済・雇用 | 令和３年経済センサス‐活動調査 第１－１表 経営組織(2区分)別全事業所数、男女別従業者数、1km2当たり事業所数及び従業者数－全国、都道府県、郡・支庁等、市区町村 | 表1-1、statInfId `000040067800`、EXCEL | `economic-census-2021/000040067800/b1_001_1.xlsx` | 349,982 | `88d3b5af0b4822a6459cac55fbb2cc8e7d1a439253306680fbe2d6cbfb2f39bc` | 2026-12-06T16:05:07.159Z | 2023-06-27 | 2021-06-01 |

- ダウンロードURL: `https://www.e-stat.go.jp/stat-search/file-download?statInfId=<ID>&fileKind=<1はCSV、0はEXCEL>`。統計表のページURLは取り込みの要求（`records/preprocess/*.intake.json` の `dataset.sourceUrl`）にある。
- 地域交通は2020年が最新（利用交通手段は大規模調査の年だけ。令和７年国勢調査のこの表は、e-Stat にまだない）。医療は令和７年が最新。経済センサスは令和３年が最新の活動調査。
- 取得できなかったデータはない。e-Stat API（`appId` の登録が必要）とデータベースのCSVダウンロード（ブラウザの操作が必要）は使っていない。

## 2. 利用条件と出典

- e-Stat の利用規約（`https://www.e-stat.go.jp/terms-of-use`、2026-12-06に本文を読んだ）: 政府標準利用規約（第2.0版）に準拠し、CC BY 4.0 と互換。出典の記載が要る（例「出典：政府統計の総合窓口(e-Stat)（https://www.e-stat.go.jp/）」、または「出典：「令和７年医療施設（動態）調査」（厚生労働省）」）。加工したときは加工したことを書き（例「「令和２年国勢調査」（総務省）を加工して作成」）、国が作成したように見せない。数値データと簡単な表は著作物ではないとされる。API は別の規約（未使用）。
- 取り込みの `license` には上の規約の名称とURLを書いた。**利用の可否（usage）、個別注記（datasetNote）、外部AIへの送信（transmission）、採用（adoption）は人の判断で、`UNKNOWN` のまま**（記録する命令はない）。
- 各調査の「利用上の注意」は未読（人が読む）。医療施設調査は同じ分類に「調査の概要」「用語の解説」「人口10万対比率等の再計算のお知らせ（2026-11-10）」がある（第１表は施設数と病床数で、人口10万対の値は含まない）。国勢調査は「■結果表の利用に関する参考資料」の分類がある。
- 原本の注記（前処理の記録 `rows.excludedText` にそのまま残した）:
  - 国勢調査 表18: 「利用交通手段については，該当する調査項目が複数回答可能であるため，内訳となる項目を足し上げても「総数」とは一致しない。」ほか1件。
  - 経済センサス 表1-1: 面積は国土地理院「令和３年全国都道府県市区町村別面積調」による（1km2当たりの列）。「従業者数_男女計：男女の別「不詳」を含む」。

## 3. 前処理（`table-flatten-v1`）

複数行の見出しを持つ表を、既存の取り込み（`real intake csv`）が受け取るCSV（見出し1行、全行同じ列数、UTF-8、LF）に変える。手順書（spec）は `records/preprocess/*.spec.json`、実装は `apps/api/src/regional-values/intake/preprocessTable.ts`（xlsx の読み取りは `xlsxSheet.ts`）、命令は `real preprocess table|verify --spec <spec.json>`。

決まり（記録の `rules` にも同じ文がある）:

- 原本は読むだけ。CSVの各セルは原本の1セルの文字列をそのまま写す（数値、単位、調査年、地域名、欠損の記号、前後の空白を変えない）。
- 欠損の記号（`-`、`…`、`x` など）と空欄は0にしない。記号ごとの数を列ごとに記録する。
- xlsx は表示ではなく格納値を写す。数値セルの格納値は、同じ倍精度の値になる最短の10進表記で書く（経済センサスの `65.599999999999994` は `65.6`）。値が同じことを全セルで照合し、書き方を変えたセルの数を列ごとに記録する。
- 列名は見出し行のセルを上から順に連結して作る（段の区切りは「／」）。見出しが空欄の列だけ、手順書で名前を付ける（医療の1列目「地域」）。
- 取らなかった行（表題、見出し行、空行、注記）と理由、取らなかった列を記録する。3件とも列は全部取った。データ行は全部取った（地域を絞っていない。全国の表のまま）。
- 書き出したCSVを読み直して全セルを原本と照合し、不一致が1つでもあれば何も出力しない。同じ原本と手順書からは同じバイト列ができ、`verify` で確かめられる。

| 原本 | 見出し行（列名に使う段） | 取ったデータ行 | 除外した行 | 列 | 照合したセル | 不一致 | 変換後CSV（`converted/`） | CSVのSHA-256 | 前処理の記録（procedureFile）のSHA-256 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| n0001.csv | 3〜8行（[3]、[4〜8]。3・4行は左のセルが右の空欄に掛かる） | 10〜2278行（2,269行） | 1〜2行 表題、3〜8行 見出し、9行 空行 | 14 | 31,780 | 0 | `n0001-flat.csv`（142,875バイト） | `3da98f9e5b97dc4f3edac9dbafd42f541b8327e13e2c9124521a20c2a4015d90` | `323fe5b26e2f2476b77c01c528de33069a468a2cf54ef48ec0f4abdc2c32cf70` |
| b1_001_1.xlsx | 6〜8行（[6]、[7]単位、[8]） | 9〜4590行（4,582行） | 1〜5行 表題と注記、6〜8行 見出し | 11 | 50,413 | 0 | `b1_001_1-flat.csv`（325,541バイト） | `f8bc069773dcff4216beba6ab5c0ed6aa69bae66f41f25148c15e77deeae4ddb` | `38b6b68c0d15d41d6bd6fac2ddee59b6ca664a0571fac5f6726682593c54c642` |
| e18.xlsx | 6〜11行（[9]、[10]単位、[11]。6〜8行は全列共通の見出しと階層の数字で、記録だけに残す） | 12〜21626行（21,615行） | 1〜5行 表題と注記、6〜11行 見出し | 23 | 497,168 | 0 | `e18-flat.csv`（2,427,998バイト） | `e03895fce36beccf9509243369688885aed954bde70e00c2769d61af560417d2` | `fab703a4c674698535a261ed96b62cd12fbd996af3775423a9dd9411eaee07a3` |

- 欠損の記号: 医療は `-` が多い（例: 結核病床の列で1,914セル）。国勢調査も `-`（例:「001_従業も通学もしていない」の列は全セルが `-`）。経済センサスは1km2当たりの3列に `－` が2セルずつ（原本の注「東京都境界未定地域は「-」表章」）。いずれも記号のまま写した。日本の統計表の `-` は「該当なし（0）」を意味することが多いが、0とみなすかは人が利用上の注意で確かめる。
- 列名の例: 医療「施設数／総　数」「病床数／一　般病　床」（原本の全角空白をそのまま含む。取り込みは NFKC で読む）、経済「従業者数_男女計／人」、交通「0_常住地による人口／人」。

## 4. 取り込みの結果

`npm run regional-values -- real intake csv --request .kiro/specs/regional-values-map/records/preprocess/<sourceId>.intake.json`（実行は `node apps/api/dist/regional-values/main.js` で同じ）。

| sourceId | 結果 | 行 | 列 | 空欄 | 重複行 | 台帳 |
| --- | --- | --- | --- | --- | --- | --- |
| `estat-medical-dynamic-2025-n1` | `INTAKE_OK status=CREATED revision=r1 encoding=UTF-8` | 2,269 | 14 | 0 | 0 | `CREATED`（`CANDIDATE`、format=CSV/UNKNOWN） |
| `estat-econ-census-2021-t1-1` | `INTAKE_OK status=CREATED revision=r1 encoding=UTF-8` | 4,582 | 11 | 0 | 0 | `CREATED`（`CANDIDATE`、format=XLSX） |
| `estat-census-2020-t18` | `INTAKE_OK status=CREATED revision=r1 encoding=UTF-8` | 21,615 | 23 | 0 | 0 | `CREATED`（`CANDIDATE`、format=XLSX） |

- `conversion` は `procedureId: table-flatten-v1`、`procedureFile`: 前処理の記録、`convertedBy: kiro-agent`、`correspondence: ROWS_PRESERVED`。`originalRowCount` は「見出しの複数行を1行、データ行を1行ずつ」数えた数（2,270、4,583、21,616）で、数え方は前処理の記録の `intake.countingRule` にある。
- `real original verify-stored`: 3件とも `MATCH`（`ORIGINALS_OK count=3`）。`real dataset check`: `DATASET_CHECK_OK datasets=3 sources=3`。`real dataset list`: 3件とも `adoption=CANDIDATE usage=UNKNOWN note=UNCHECKED transmission=UNKNOWN`。
- 医療の台帳の文字コードが `UNKNOWN` なのは、取り込みが受け取ったのが変換後のCSVだからである。原本は Shift_JIS（前処理の記録の `input.encoding`）。

## 5. 事実項目（PROVISIONAL、4件）

要求は `records/preprocess/facts/*.fact.json`（未検証の事実項目の値を持つので、このPCだけに置き、Git に入れない。2026-12-09）。事実項目の値と文も、人が検証するまでこの文書には書かない（記録 `data/real/regional-values/facts/` にあり、`real fact status` と `verify-fact` が表示する）。`real fact create ... --config-dir tests/harness/regional-values/test-config` で作った（本番の語の一覧（13.1）が未承認のため、テスト用の設定で文を確かめた）。値は変換後CSVの1行の1セルを引用したもの（QUOTED）で、機械が原本の行にその数があることを確かめた。

| factId | 地域 | 主語 | 値 | 調査時点 | 引用元（変換後CSVの行、列） |
| --- | --- | --- | --- | --- | --- |
| `estat-medical-2025-matsuyama-hospitals` | 松山市 | 病院の数 | 記録だけにある（単位「施設」） | 2025-10-01 | 1854行「38201 松山市」、「施設数／総　数」 |
| `estat-econ-2021-matsuyama-workers` | 松山市 | 事業所の従業者の数 | 記録だけにある（単位「人」） | 2021-06-01 | 3742行「38201_松山市」「0_総数」、「従業者数_男女計／人」（男女の別「不詳」を含む） |
| `estat-census-2020-matsuyama-commuters` | 松山市 | 通勤・通学をする人の数 | 記録だけにある（単位「人」） | 2020-10-01 | 17701行「38201_松山市」「00_総数」、「0_常住地による人口／人」（15歳以上） |
| `estat-census-2020-matsuyama-commute-car` | 松山市 | 通勤・通学に自家用車を利用する人の数 | 記録だけにある（単位「人」） | 2020-10-01 | 17706行「38201_松山市」「05_自家用車」、同じ列（複数回答） |

- `real fact status`: 4件とも `stored=PROVISIONAL effective=PROVISIONAL verifiable=true recomputation=OK`、`FACT_STATUS_NOT_VERIFIED count=4`（未検証なので終了コード1は想定どおり）。
- 自家用車の割合（自家用車を利用する人の数 ÷ 通勤・通学をする人の数）のような値は、2件を人が検証したあとに `DERIVED` で作る。複数回答なので、手段別の割合を足しても100%にならない。

## 6. 12問（7〜12問）との対応（AIの評価。無理に結び付けない）

| 問 | 質問ID | 取り込んだデータで示せること | 示せないこと |
| --- | --- | --- | --- |
| 7 | `draft-v2-transport-support` | 弱い。通勤・通学の手段の構成（自家用車、乗合バスなど）は示せる | 状況文は通院や買い物の移動。目的が違い、バスの便数や利用者も示さない |
| 8 | `draft-v2-transport-future` | なし | 駅、バス停、道路、新しい仕組みの根拠 |
| 9 | `draft-v2-economy-jobs` | 一部。市町ごとの事業所と従業者の規模（2021年） | 産業の見通し、変化（1時点だけ） |
| 10 | `draft-v2-economy-support` | 弱い。事業所の数は示せる | 支援が必要かどうか、商店の状況 |
| 11 | `draft-v2-healthcare-burden` | B側の一部。市町ごとの病院の数と病床数（2025年） | 一般診療所（同じ分類の第２表、未取得）、介護の施設、A側の費用の負担 |
| 12 | `draft-v2-healthcare-workers` | なし | 医療と介護の担い手 |

事実項目は松山市の4件だけである。課題カードには、県内の市町の比べや時点の比べが要り、その事実項目と人の検証がまだない。

## 7. 人の操作が必要なもの（保留）

1. 4件の事実項目の検証（`verify-fact <factId> --verifier <id>`。e-Stat の原本の値と見比べる）。
2. 3件の利用の可否、個別注記、外部AIへの送信、採用の判断（記録する命令はない）。各調査の「利用上の注意」を読むこと。`-` を0とみなすかもここで決める。
3. 要件7.24の変更の承認: 現在の契約は「変換は人の作業で、機械は再現できない」としている。今回は機械の前処理で、再現と全セルの照合ができる。`convertedBy: kiro-agent` と見出しの複数行を1行と数える数え方を、このまま認めるか、機械の変換を表す種類を契約に足すか。
4. 本番の語の一覧（13.1）の承認。事実項目の文はテスト用の設定で確かめた。
5. 表示するときの出典と加工の表示の文言（2の例のどれを使うか）。発行者の名称（厚生労働省、総務省、総務省・経済産業省）は e-Stat の担当機関の表示と見比べていない。

## 8. やり直しの手順

```text
npm.cmd run regional-values -- real preprocess verify --spec .kiro/specs/regional-values-map/records/preprocess/estat-medical-dynamic-2025-n1.spec.json
npm.cmd run regional-values -- real preprocess verify --spec .kiro/specs/regional-values-map/records/preprocess/estat-econ-census-2021-t1-1.spec.json
npm.cmd run regional-values -- real preprocess verify --spec .kiro/specs/regional-values-map/records/preprocess/estat-census-2020-t18.spec.json
npm.cmd run regional-values -- real original verify-stored
npm.cmd run regional-values -- real fact status --config-dir tests/harness/regional-values/test-config
```

別の端末では、1の表のURLから原本を同じ場所に置き、SHA-256を見比べてから `real preprocess table` と `real intake csv` を実行する。同じ原本なら同じCSVと記録ができる。
