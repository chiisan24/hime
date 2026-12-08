# 公式資料の確認記録（2026-12-07）

**状態: 確認の記録（AI作成）。承認ではない。** 出典の記録、データセット台帳、事実項目は変更していない。AWS の API と Bedrock は呼んでいない。判断は [human-approval-review.md](human-approval-review.md) の記入欄で人が行う。

| 項目 | 内容 |
| --- | --- |
| 作成 | Kiro（AI）。2026-12-07（作業環境の日付）。ブランチ `nishi15` |
| 対象 | human-approval-review.md の S1、N、U、T、D2 と、F1〜F4 の調査時点・用語 |
| 方法 | e-Stat の統計表ページを GET で取得して読んだ。公開PDFを8件取得し、リポジトリの既存の PDF 抽出（pdfjs）で文字に起こして読んだ（新しい依存なし）。AWS は公開文書だけを読んだ |
| ページ番号 | PDF のページ番号（ファイルの何ページ目か）。印刷されたページ番号が違う資料は「印刷 p○」を併記する |
| 原文の扱い | 「」内は資料からの引用。PDF の文字起こしは表の並びが崩れることがあるので、表は人が PDF で確かめる |

## 1. 取得した資料

保存先は Git 管理外（`data/real/open-data/e-stat/<調査>/reference/<statInfId>/`）。各ファイルの隣に取得の記録（`<ファイル名>.receipt.json`。URL、HTTPの状態、バイト数、SHA-256、取得日時）がある。ダウンロードURLは `https://www.e-stat.go.jp/stat-search/file-download?statInfId=<statInfId>&fileKind=2`。

| 調査 | 資料 | statInfId | ファイル | バイト数 | SHA-256 |
| --- | --- | --- | --- | --- | --- |
| 医療施設調査 | R1 調査の概要 | `000040501274` | `r1gaiyo.pdf`（2ページ） | 117,582 | `79c78fb3a19dbc7f86278e8eda1658be5768223221f85d09e1cb0a3b90fb3df7` |
| 医療施設調査 | R3 用語の解説 | `000040501276` | `r3yougo.pdf` | 124,882 | `9691f7f34a5a39f301ebaa8760de7757fdf054beaa6d828b7e6cae92db4ab6eb` |
| 医療施設調査 | R6 人口10万対比率等の再計算のお知らせ | `000040520946` | `人口10万対比率等の再計算のお知らせ.pdf`（1ページ） | 98,922 | `5e8d41f0e69576fdaf2a8a43dfbf119ff374365f05c291f49ad3b85b2d35bd6c` |
| 医療施設調査 | S1 （参考）医療施設動態調査における月別集計の取扱いについて | `000040501279` | `s1syukei.pdf`（1ページ） | 67,983 | `a5b42bf020665c453cbcb476bd34e195432d13f9387cf63af58535b179abc702` |
| 国勢調査 | 令和２年国勢調査 調査結果の利用案内－ユーザーズガイド－ | `000032088970` | `u_guide_2020.pdf`（170ページ） | 1,881,493 | `73e67e16ef628352611f292e5d42e09446b3b3a80685df43eb891bbd6089e834` |
| 経済センサス | 令和３年経済センサス‐活動調査の概要 | `000032205279` | `gaiyo.pdf` | 133,534 | `fa94d6731c3da5865520ea22a361385bd3904e733d25bf64721cc3781a8a10ee` |
| 経済センサス | 統計表利用上の注意 | `000040068621` | `k_riyou.pdf`（3ページ） | 135,521 | `cb6c372d73d858ba86c776f3efbcec3ccc6682c66df79cdd5c45e3ad5e5904a8` |
| 経済センサス | 用語の解説 | `000032270363` | `k_yougo.pdf` | 216,883 | `aaecf42ce64953446996ef18a80ea0be9f52c9fbdf2217d1b8cb88b828a0ae32` |

資料が載っている一覧のページ:

- 医療施設調査「利用上の注意」: https://www.e-stat.go.jp/stat-search/files?page=1&layout=datalist&toukei=00450021&tstat=000001030908&cycle=7&tclass1=000001247656&tclass2=000001247660&tclass3val=0
- 国勢調査「■結果表の利用に関する参考資料」: https://www.e-stat.go.jp/stat-search/files?page=1&layout=datalist&toukei=00200521&tstat=000001136464&cycle=0&tclass1=000001154126&tclass2val=0
- 経済センサス「■結果表の利用に関する参考資料」: https://www.e-stat.go.jp/stat-search/files?page=1&layout=datalist&toukei=00200553&tstat=000001145590&cycle=0&tclass1=000001165791&tclass2val=0

読んでいない資料: 医療の R2 結果表一覧、R4 人口10万対比率の算出に用いた人口、R5 二次医療圏ー市区町村対応表。国勢調査の一覧の残り12件。経済センサスの一覧の残り17件。表題から見て利用条件の資料ではないと読んだが、本文は確かめていない。（2回目に、医療の R4 と経済センサスの分類事項一覧を読み、利用案内の集計体系の頁を確かめた。結果と、残りを読まない理由は [human-approval-review.md](human-approval-review.md) の4.3）

## 2. S1 統計表ページのURL

**結果: 記録のURLを直す必要はない（AIの確認）。** ブラウザでの確認（S1 の判断）は人が行う。

記録したURL（台帳の `sourceUrl`）を、そのまま GET で取得した（HTTP 200。`dist/t32/web/get.mjs`、2026-12-07）。

| データ | 記録したURL | 取得したページで確かめたこと |
| --- | --- | --- |
| 国勢調査 | https://www.e-stat.go.jp/stat-search/files?page=1&layout=datalist&toukei=00200521&tstat=000001136464&cycle=0&tclass1=000001136469&tclass2val=0&stat_infid=000032214691 | 153,378バイト。「データセット情報」に「表番号 18」「統計表名 利用交通手段，常住地又は従業地・通学地別通勤者・通学者数（15歳以上）－全国，都道府県，市区町村」と、原本のダウンロードリンク（`statInfId=000032214691&fileKind=0`）がある |
| 国勢調査（e-Stat の一覧のリンク） | https://www.e-stat.go.jp/stat-search/files?page=2&layout=datalist&cycle=0&toukei=00200521&tstat=000001136464&tclass1=000001136469&tclass2val=0&stat_infid=000032214691 | 同じ153,378バイトで、同じ表題とリンク。表は `stat_infid` で決まり、`page` の値は表示に影響しないと読める |
| 医療施設調査 | https://www.e-stat.go.jp/stat-search/files?page=1&layout=datalist&toukei=00450021&tstat=000001030908&cycle=7&tclass1=000001247656&tclass2=000001247659&tclass3val=0&stat_infid=000040501271 | 153,413バイト。「表番号 N1」「統計表名 第１表 病院数；病床数，病院－病床の種類・二次医療圏・市区町村別」と、リンク（`statInfId=000040501271&fileKind=1`） |
| 経済センサス | https://www.e-stat.go.jp/stat-search/files?page=1&layout=datalist&toukei=00200553&tstat=000001145590&cycle=0&tclass1=000001145649&tclass2=000001145667&tclass3=000001145670&tclass4val=0&stat_infid=000040067800 | 155,393バイト。「表番号 1-1」「統計表名 経営組織(2区分)別全事業所数、男女別従業者数、1km2当たり事業所数及び従業者数－全国、都道府県、郡・支庁等、市区町村」と、リンク（`statInfId=000040067800&fileKind=0`） |

## 3. 調査時点

| データ | 記録した日 | 資料の記載（引用） | 場所 | 結果 |
| --- | --- | --- | --- | --- |
| 医療施設調査 | 2025-10-01 | 「令和７(2025)年10月１日現在」 | `r1gaiyo.pdf` p2「付表 施設の種類・現在の状況別にみた施設数」 | 一致 |
| 〃 | 〃 | 「令和７（２０２５）年１０月１日」 | 原本 `n0001.csv` 1行目 C列 | 一致 |
| 〃 | 〃 | 「動態調査は、静態調査の結果に医療施設の開設、廃止等の状況を順次加減し、医療施設の状況を把握するものであり、令和７年調査は令和６年 10 月 1 日から１年間の調査結果である。」 | `r1gaiyo.pdf` p1「(3) 調査の種類、期間及び期日」 | 10月1日現在の数は、1年間の開設・廃止を加減した結果と読める |
| 国勢調査 | 2020-10-01 | 「国勢調査で調査した人口は，調査年の10月１日午前零時現在（以下「調査時」という。）の人口」 | `u_guide_2020.pdf` p21（印刷 p15）「１ 人口の基本属性に関する用語」の「人口」(1) | 一致。e-Stat の「調査年月 2020年 10月」とも合う |
| 経済センサス | 2021-06-01 | 「２．調査日　令和３年６月１日」 | `gaiyo.pdf` p1 | 一致 |
| 〃 | 〃 | 「甲調査及び乙調査とも2021年６月１日を調査日として実施している。」 | `k_riyou.pdf` p1「調査の対象」 | 一致。e-Stat の「調査年月 2021年 6月」とも合う |

human-approval-review.md の F2〜F4 で「未確認」としていた調査時点の日は、この表の資料で確かめられる。

## 4. 発行機関と出典表記（D2 の材料）

e-Stat の統計表ページの「データセット情報」の「データセットの概要」に、担当機関と担当課室が表示される（2で取得したページの本文）。

| データ | 担当機関 | 担当課室 | 政府統計URL | 調査年月 | 公開年月日時分 | 記録した公開者 |
| --- | --- | --- | --- | --- | --- | --- |
| 医療施設調査 第１表 | 厚生労働省 | 保健統計室 | http://www.mhlw.go.jp/toukei/list/79-1.html | 2025年 | 2026-09-29 14:00 | 厚生労働省（一致） |
| 国勢調査 第１８表 | 総務省 | 統計局統計調査部国勢統計課 | https://www.stat.go.jp | 2020年 10月 | 2022-07-22 14:00 | 総務省（一致） |
| 経済センサス 第１－１表 | 総務省 | 総務省統計局・経済産業省大臣官房調査統計グループ | http://www.stat.go.jp/data/e-census/2021/index.htm | 2021年 6月 | 2023-06-27 14:00 | 総務省・経済産業省（**担当機関の欄は総務省だけ**。経済産業省は担当課室の欄にある） |

- 医療施設調査の集計者: 「厚生労働省政策統括官（総合政策、労使関係担当）において行った。」（`r1gaiyo.pdf` p1「(7) 結果の集計」）。R6 の差出しは「政策統括官付参事官付保健統計室」（R6 p1）。
- 出典表記の書き方は、e-Stat 利用規約 1）ア・イの記載例による（[human-approval-review.md](human-approval-review.md) の4.1と9.1。規約 https://www.e-stat.go.jp/terms-of-use ）。規約の例は「出典：「○○調査結果」（A省）」「「○○調査結果」（A省）を加工して作成」で、府省名を括弧に書く。
- 人が決めること（D2）: 経済センサスの括弧の中を「総務省・経済産業省」とするか「総務省」とするか。記録（台帳の公開者名）を直すかどうかも合わせて決める。

## 5. 特殊記号の意味

| データ | 記号 | 意味（引用） | 場所 |
| --- | --- | --- | --- |
| 医療施設調査 | － | 計数のない場合 | `r1gaiyo.pdf` p2「２ 利用上の注意 (1) 表章記号の規約」 |
| 〃 | … | 計数不明又は計数を表章することが不適当な場合 | 同上 |
| 〃 | ・ | 統計項目があり得ない場合 | 同上 |
| 〃 | 0.0 | 比率等が微小（0.05 未満）の場合 | 同上 |
| 〃 | △ | 減少数又は減少率を意味する場合 | 同上 |
| 国勢調査 | - | 該当数値がないもの | `u_guide_2020.pdf` p15（印刷 p9）「３ 利用上の注意 (1) 統計表中に使用されている記号等」 |
| 〃 | 0.0 | 単位未満の数値であるもの | 同上 |
| 経済センサス | － | 該当数字がないもの及び分母が０のため計算できないもの | `k_riyou.pdf` p2「その他の結果表章における注意点（四捨五入、秘匿処理等）」 |
| 〃 | ．．． | 調査していないため該当数字がないもの | 同上 |
| 〃 | X | 「集計対象となる事業所（企業等）の数が１又は２であるため、集計結果をそのまま公表すると個々の報告者の秘密が漏れるおそれがある場合に、該当数値を秘匿した箇所」。差引きで判明する箇所も「X」 | 同上 |

3件の変換後のCSVに実際にある記号（AIの数え。数字でない3文字以内のセル）:

| データ | 記号 | セル数 | 位置 | AIの読み |
| --- | --- | --- | --- | --- |
| 医療施設調査 | `-`（半角の U+002D） | 12,994 | 2〜14列 | 資料の「－」（全角）にあたる。例: 上島町の病院の数（原本 `n0001.csv` 1860行目 B列）。表は施設数と病床数だけで、比率の列はない |
| 国勢調査 | `-`（U+002D） | 118,221 | 数値の19列（5〜23列）すべて | 「該当数値がないもの」。例: 松山市の行の「0021_自宅で従業」（原本 `e18.xlsx` のセル H17711） |
| 経済センサス | `-`（U+002D） | 6 | I、J、K列（1km2当たり）の2行だけ | 「13199_境界未定地域」の2行（原本 `b1_001_1.xlsx` 1605、1606行目）。原本の注記 A4「東京都境界未定地域は「-」表章」と、資料の「分母が０のため計算できないもの」に合う |

- 「…」「・」「△」「．．．」「X」は、3件のどの表にもなかった。
- 1列目の英字（国勢調査の `a`、経済センサスの `a` と `c`）は記号ではなく地域識別コードである。国勢調査のコードの意味は `u_guide_2020.pdf` p16（印刷 p10）にある（「ａ 全国・都道府県」「２ 政令指定都市以外の市」「３ 町村」など）。
- **事実項目4件（F1〜F4）の値は、どれも記号のセルではない。**
- 前処理と取り込みは、記号をそのまま写しており、0に置き換えていない。事実項目の作成（`QUOTED`）は、数値でないセルを値にできない。
- 数値の丸め: 医療は「掲載している数値は、四捨五入をしているため、内訳の合計が｢総数｣に合わない場合がある。」（`r1gaiyo.pdf` p2 (2)）。経済センサスは「比率は、小数点以下第２位で四捨五入した。」（`k_riyou.pdf` p2）。経済センサスの1km2当たりの3列は、原本の書式どおり小数1桁で表示される（P2 の材料。[preprocess-spec-change-proposal.md](preprocess-spec-change-proposal.md) の4）。

## 6. 用語の定義（F1〜F4 の主語の材料）

### 6.1 F1 病院の数（医療施設調査）

- 病院: 「医師又は歯科医師が医業又は歯科医業を行う場所であって、患者20人以上の入院施設を有するもの」（`r3yougo.pdf` p1「医療施設の種類」）。精神科病院: 「精神病床のみを有する病院」（同 p1「病院の種類」）。
- 数える施設の範囲: `r1gaiyo.pdf` p2 の付表では、病院の総数、休止中、1年以上休診中（「－」）、活動中（集計対象。うち1年未満休診中と活動中）の数が並ぶと読める。第１表の47都道府県の行の施設数の和（AIの計算。変換後のCSVの2列目）は、集計対象の数と一致する。したがって、第１表の施設数は、休止中と1年以上の休診中を除いた病院の数と読める（AIの読み。付表は文字起こしで並びが崩れているので、人が PDF で確かめる）。
- 月の数え方: 「ある医療施設について実際にいつ開設・廃止等の事由が発生したかにかかわらず、当該医療施設の開設・廃止等について都道府県知事から厚生労働省に調査票が提出された月分として、これを集計・公表している。」（S1 `s1syukei.pdf` p1）。10月1日の直前の開設・廃止は、届出の時期によって数に入らないことがある、と読める。
- R6（2026-11-10）は、人口10万対施設数、人口10万対病床数、1病床当たり人口の再計算のお知らせである（R6 p1「【再計算した数値】」）。第１表の施設数と病床数は対象ではないと読める。原本は 2026-12-06 に取得したので、e-Stat の更新（「令和８年 11 月 10 日 14 時に再計算後の数値に更新」）より後である。

### 6.2 F2 事業所の従業者の数（経済センサス）

- 従業者: 「調査日現在で、当該事業所に所属して働いている全ての人をいう。したがって、他の会社などの別経営の事業所へ出向又は派遣している人も含まれる。一方、当該事業所で働いている人であっても、他の会社などの別経営の事業所から出向又は派遣されているなど、当該事業所から賃金・給与（現物給与を含む。）を支給されていない人は従業者に含めない。」（`k_yougo.pdf` p1「２．従業者」）
- 調査の範囲: 甲調査（民営事業所）と乙調査（国及び地方公共団体の事業所）から成る（`k_riyou.pdf` p1）。農林業・漁業の個人経営の事業所、家事サービス業、外国公務は調査の対象外（`k_riyou.pdf` p1「調査の対象」①〜④、`gaiyo.pdf` p1「３．調査対象」）。F2 の行は「0_総数」なので、民営と国・地方公共団体の両方を含む。

### 6.3 F3 通勤・通学をする人の数（国勢調査）

- 「「通勤者」とは，従業の場所が常住の場所（自宅）と異なる就業者をいいます。」「「通学者」とは非労働力人口のうち，調査週間中，学校に通っていた者をいいます。」（`u_guide_2020.pdf` p48（印刷 p42）「５ 従業地・通学地に関する用語」）
- 同じページの表: 常住地による人口 (a)=(b)+(c)+(f)+(k)。(k) は「常住者のうち，従業地・通学地が不詳の者（労働力状態が「不詳」の者を含む）」。
- 第１８表の松山市「00_総数」の行（原本 `e18.xlsx` 17711行目）: 「0021_自宅で従業」は「-」、「0022_自宅外の自市区町村で従業・通学」は「002_自市区町村で従業・通学」と同じ値。自宅で働く人は通勤者に入らないことと合う（AIの読み）。総数（E列）には「004_従業地・通学地「不詳」」の人を含む。

### 6.4 F4 自家用車を利用する人の数（国勢調査）

- 「通勤も通学もしている人については通勤に利用している交通手段を，徒歩以外に２種類以上を利用している場合はその全ての交通手段を，日によって異なる場合は主として利用している交通手段を，行きと帰りが異なる場合は「行き」の利用交通手段をそれぞれ集計しています。」（`u_guide_2020.pdf` p63（印刷 p57）「利用交通手段」）
- 自家用車: 「自家用車（事業用と兼用の自家用車を含む。）を利用している場合」「勤め先の乗用車を利用している場合も含みます。」（同上の区分の表）

## 7. 個別注記（N）と利用条件（U）の材料

- 8件のPDFの本文に、利用条件にかかわる語（転載、引用、複製、二次利用、著作権、利用規約、出典、禁止）は見当たらなかった（最初の6件は語の検索で0件。R6 と S1 は1ページずつで、AIが全文を読んだ）。
- 資料にあったのは読み方の注意（記号、丸め、時系列比較の注意、月の数え方）で、利用を制限する記載ではない、と読める。例: 「集計結果の時系列比較を行う際は、十分に留意が必要である。」（`k_riyou.pdf` p3）。
- `u_guide_2020.pdf` p2: 「この冊子に記載している，各種URL等については，令和３年３月現在のものであり，その後変更されることがありますので，利用の際は注意してください。」
- 利用条件は、e-Stat 利用規約（https://www.e-stat.go.jp/terms-of-use 。政府標準利用規約（第2.0版）準拠、CC BY 4.0 互換、平成28年1月29日制定）が3件に共通してかかる。該当箇所の引用は [human-approval-review.md](human-approval-review.md) の4.1にある。
- 1で読んでいない資料が残る。N を「注記なし」とするかは、人がこの範囲で足りるかを決める。

## 8. AWS Bedrock のデータ取り扱い条件（T の材料）

2026-12-07 に AWS の公開文書を読んだ。アカウントの設定は確かめていない（API を呼んでいない）。

| 文書 | 記載（引用） | 読み |
| --- | --- | --- |
| [Data protection](https://docs.aws.amazon.com/bedrock/latest/userguide/data-protection.html) | 「Because the model providers don't have access to those accounts, they don't have access to Amazon Bedrock logs or to customer prompts and completions.」（Model Deployment Account の段落） | モデルの提供者は、入力と出力を見られない |
| [Data retention](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html) | 「Amazon Bedrock does not share your content with model providers for any current mode.」 | どの保持モードでも、提供者には渡らない |
| 〃（モードの表） | `none`: 「Zero data retention. No request or response data is written to durable storage by AWS or shared with the model provider.」`default`: 「Actual retention depends on the model — consult the model's terms for specifics. AWS may retain the data for safety and abuse-prevention purposes.」`aws_review`: 「This mode allows your inputs and outputs to be retained for automated or human review by AWS」。`inherit`: 「This is the default for new accounts and projects.」 | 保持の有無はモードとモデルで決まる |
| 〃（「How your retention mode is determined」） | 「effective mode = first non-inherit value of (project → account → model default)」。アカウントの設定は「Account (at the Region level)」 | 設定はリージョンごと |
| 〃（「Important」） | 「each model independently declares which modes it supports through `allowed_modes`」「If a model's `allowed_modes` includes `none`, we won't persist anything.」 | モデルの `allowed_modes` を見れば保持されるかが分かる |
| 〃（例） | Claude Fable 5 系は `allowed_modes: ["aws_review", "provider_data_share"]`（人による確認が必須）。Claude Opus 4.8 は `none` を含む | このプロジェクトのモデル（下）の記載はない |
| 〃（確かめ方） | モデルの `allowed_modes` は bedrock-mantle の `GET /v1/models/<モデルID>` の `data_retention` で見る。「The Bedrock control plane does not expose a per-model retention signal.」 | 人が AWS 側で確かめる |
| [Abuse detection](https://docs.aws.amazon.com/bedrock/latest/userguide/abuse-detection.html) | 「Amazon Bedrock uses a zero operator access (ZOA) data security model, subject to the model-specific abuse and CSAM detection detailed below.」Claude Fable 5 系は「Amazon Bedrock retains all traffic for up to 30 days for automated offline abuse detection.」「Retained inputs and outputs are stored and processed by AWS and are not shared with third-party model providers.」 | 30日の保持はモデルごとの定め |
| [Cross-Region inference](https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html) | 地理的な推論プロファイルの「Data residency」は「Within geographic boundaries (such as US, EU, and APAC)」。「All data transmitted during cross-Region operations remains on the AWS network and does not traverse the public internet.」 | `jp.` の付くプロファイルは、日本の中で処理される想定 |
| [Supported Regions for inference profiles](https://docs.aws.amazon.com/bedrock/latest/userguide/inference-profiles-support.html) | 「If you have data residency requirements, call GetInferenceProfile from every source Region that you plan to use and verify all destination Regions in the response. ... Don't rely on the geographic prefix in an inference profile ID alone to determine where requests can be routed.」「Your input prompts and output results may be stored in the opt-in Regions for abuse detection purposes.」 | 送り先のリージョンは、接頭辞ではなく GetInferenceProfile で確かめる |
| [Claude Haiku 5.5](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-5-5.html)（2回目に読んだ） | 「Geo: JP」「Geo inference ID: `jp.anthropic.claude-haiku-5-5`」の表で、Source Region「ap-northeast-1 (Tokyo)」の Destination Regions は「ap-northeast-1 (Tokyo), ap-northeast-3 (Osaka)」。Regional availability の表で ap-northeast-1 は In-Region が非対応、Geo と Global が対応。保持モード（`allowed_modes`）の記載はない | 東京から呼ぶと、東京か大阪で処理される |
| [Claude Opus 5.5](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-opus-5-5.html)（同） | 「Geo: JP」の表で、「ap-northeast-1 (Tokyo)」の送り先は「ap-northeast-1 (Tokyo), ap-northeast-3 (Osaka)」。「To retrieve the current routing configuration, call GetInferenceProfile from the source Region.」 | 同上。最新は GetInferenceProfile で確かめる |

このプロジェクトの設定: モデルは `jp.anthropic.claude-haiku-5-5` と `jp.anthropic.claude-opus-5-5`（[bedrockConverse.ts](../../../../apps/api/src/aws/bedrockConverse.ts) の21、22行目）、リージョンは `ap-northeast-1`（`.env.example` の4行目）。

文書だけでは分からないこと（人が AWS 側で確かめる。AI は API を呼ばない）:

1. アカウント（ap-northeast-1）とプロジェクトの保持モード。
2. 2つのモデルの `allowed_modes`（`none` を含むか、`aws_review` が必須か）。
3. 2つの `jp.` プロファイルの送り先リージョン（ap-northeast-1 から GetInferenceProfile）。
4. モデルの利用条件（`default` のときの保持はモデルの条件による）。

送る内容（要件8.7、8.23）は `VERIFIED` の事実項目と出典の情報で、市区町村ごとの集計値である。個人の情報の列はない（human-approval-review.md の7.1）。

## 9. この確認で変えたもの

- 新しいファイル: この記録と、8件のPDF（取得の記録付き、Git 管理外）。
- 変えていないもの: 出典の記録、台帳、事実項目、原本、変換後のCSV、設定ファイル。
