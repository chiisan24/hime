# 本番設定の判断表（タスク13.1）

**状態: 判断のための案（AI作成。未承認）。** `config/regional-values/` の `neutrality.json`、`build.json`、`draft.json` は作っていない（今あるのは `map.json` だけ）。試験用設定（`tests/harness/regional-values/test-config/`）は採用しない。表の「試験用の値」の列は、取り違えを防ぐために並べたもので、案ではない。

**2026-12-07 の更新:** C1（置き場所は `draft.json`）、C2（`draft.json` は実装の形）、C4（`requiredApprovers` は1）は決めて反映した。候補の設定（`records/config-candidate/`）とテストを作り、承認が要る語と値を採用推奨・要判断・不採用推奨に分けた。最新は [human-approval-review.md](human-approval-review.md) の12で、この文書はその前の判断表として残す。

**2026-12-08 の更新:** 利用者が語と値を決め、候補をその内容に直した（[human-approval-review.md](human-approval-review.md) の12.3、12.4）。承認の記録は、本人の確認のあとに作る。**同日（2回目、コンテスト向けの方針）:** 採用推奨は一括採用、「なので」は「なので、」（読点付き）、その他の語は見直して変えない（同12.4）。承認者名と承認日は本人が明示したときに記録する。

| 項目 | 内容 |
| --- | --- |
| 作成 | Kiro（AI）。2026-12-07（作業環境の日付）。ブランチ `nishi15` |
| 元にした文書 | [../requirements.md](../requirements.md)、[../design.md](../design.md)（設定ファイルの表、追加キーの表、「因果語・仮説語・比較語の承認の流れ」）、[../tasks.md](../tasks.md) の13.1、[word-lists-proposal.md](word-lists-proposal.md) |
| 契約 | [config.ts](../../../../packages/contracts/src/models/regional/config.ts) の `NeutralityConfigSchema` と `BuildConfigSchema`（どちらも余分なキーを拒否する）、[draftCli.ts](../../../../apps/api/src/regional-values/draftCli.ts) の `DraftRunSettingsSchema`（69〜79行目） |

## 0. 使い方

1. 1の「先に決めること」を決める。
2. 2〜4の表の「判断」欄に、採用・不採用・修正（修正後の値）を書く。**空欄の項目は採用しない。**
3. 因果語、仮説の語尾、比較語は、語ごとの採否を [word-lists-proposal.md](word-lists-proposal.md) の「採否」欄に書く。この文書の5は要約である。
4. 「出どころ」の意味:
   - 要件: requirements.md に初期値がある。
   - 設計: design.md に初期値がある。
   - AI案: 文書に値がなく、AIが理由を付けて出した案。
   - なし: AIは案を出さない。人が公式の材料から作る。
5. 承認したら、7の手順で設定ファイルを作る（別の指示）。

## 1. 先に決めること

| ID | 決めること | 選択肢と材料 | 判断 |
| --- | --- | --- | --- |
| C1 | 3つの語の一覧（因果語、仮説の語尾、比較語）の置き場所 | (a) `draft.json` に置き、設計を直す。実装（`draft run`、`issues export`、`build --draft-settings`）は `DraftRunSettingsSchema` のファイルから読むので、実装は変えずに済む。(b) `neutrality.json` に置き、実装を直す。設計 L1546 はこちら。ただし `NeutralityConfigSchema` は余分なキーを拒否するので、契約と読込みの変更が要る | |
| C2 | `draft.json` の項目 | 設計 L1544 は `roles`（taskごとの generation または verification）、`sentenceMaxChars`、`maxEvidenceUnits`、`evidenceMaxChars`。実装の `DraftRunSettingsSchema` は `roles` を持たず、`themes`（6件）と3つの一覧を持つ。どちらの形で作るかを決める（C1 と一緒に決める） | |
| C3 | 承認者名と承認日 | 13.1 の「承認者名: ＿＿、承認日: ＿＿」と、`records/word-lists-approval.json`（承認者名、承認日、3つの一覧の正準JSONのSHA-256。設計 L1558）に書く | |
| C4 | 必要な承認者の数（`build.json` の `requiredApprovers`） | 設計の既定は1（L1545）。「2人目が確保できたら2に上げる」（L1718）。共同開発者を2人目にするかを決める | |

## 2. `neutrality.json`

| キー | 使う検査 | 案 | 出どころ | 試験用の値（採用しない） | 判断 |
| --- | --- | --- | --- | --- | --- |
| `candidateAndPartyNames` | 質問の文に候補者名・政党名を入れない（Req 3.3） | なし。対象の選挙の公式の候補者一覧（告示）と政党の一覧から人が作る。空の一覧も契約上は通るが、その場合は何も検出しない | なし | 試験候補甲、試験政党乙、ParX | |
| `incumbencyWords` | 現職か新人かを示す語（Req 3.3） | 現職、新人、元職 | 要件（Req 3.3 の初期値） | 同じ3語 | |
| `doubleQuestionWords` | 二重質問の型（Req 3.4） | かつ、同時に | 要件（Req 3.4 の初期値） | 同じ2語 | |
| `loadedWords` | 誘導語（Req 3.5。1語以上） | `wordCategories` の3群の語すべて（和集合を含むことが読込みの条件。設計 L1534） | 設計 | 優劣語、推奨語、投票語（仮の語） | |
| `labelLengthDiffMax` | 選択肢ラベルの文字数の差（Req 3.6） | 6 | 要件 | 6 | |
| `directionLengthDiffMax` | 方向A・Bの説明の文字数の差（Req 3.7） | 20 | 要件 | 20 | |
| `policyNames` | 大切さ質問に施策名を入れない（Req 3.13） | なし。施策名の一覧は人が作る。空なら施策名の検査は何も検出しない | なし | 試験施策丙 | |
| `budgetStanceWords` | 予算や賛否を表す語（Req 3.13） | 予算、べき、賛成、反対 | 要件（未決(7)の初期案） | 同じ4語 | |
| `importanceTemplate` | 大切さ質問の型（Req 3.13） | `{テーマ名}は、あなたの暮らしにとってどのくらい大切ですか`（`{テーマ名}` はテーマ名に置き換わる。[textChecks.ts](../../../../packages/domain/src/regional-values/bank/textChecks.ts) の28行目） | 要件（「◯◯」を実装の置き場所の書き方にした） | 同じ | |
| `premiseTemplates` | 前提文の型（Req 3.14。1件以上） | 「限られた予算や人手の中で、どちらかを先に進める場面を考えてください」の1件 | 要件（未決(7)の初期案） | 3件（2件は末尾に「あ」を足した長さの試験用） | |
| `negationWords` | 否定表現（Req 3.15） | しない、せず、やめる、より、ではなく | 要件 | 同じ5語 | |
| `exclusiveWords` | 排他的な含意の語 | だけ、のみ、しか | 要件（未決(7)の初期案） | 同じ3語 | |
| `disparagingWords` | 軽視を表す語 | 重視していません、軽視、どうでもよい | 設計（L922） | 同じ3語 | |
| `bannedWords` | 結果の文言とAI下書きの禁止語 | 一致率、一致度、ランキング、おすすめ、保守、革新、右派、左派、タイプ ＋ `wordCategories` の3群の語すべて | 要件（用語集の「禁止語一覧」。「など」とあるので追加は人が決める）、設計 L1534 | 9語 ＋ 優劣語、推奨語、投票語 | |
| `numeralExemptWords` | 漢数字を数値として扱わない語（【要確認7】） | 6を参照 | 設計の例 ＋ AI案 | 一方、万全 | |
| `wordCategories.SUPERIORITY` | 優劣の語（Req 8.9 c。1語以上） | AI案: 優れ、劣っ、劣る、優位、最善。「劣」だけは「設備の劣化」などを拾うので入れない | AI案 | 優劣語 | |
| `wordCategories.RECOMMENDATION` | 推奨の語（1語以上） | AI案: おすすめ、お勧め、お薦め、推奨、推薦 | AI案（「おすすめ」は要件の禁止語） | 推奨語 | |
| `wordCategories.VOTE_URGING` | 投票を促す語（1語以上） | AI案: 投票しましょう、投票してください、投票に行こう、投票すべき。「に投票」は「投票日に投票所へ」も拾うので要判断 | AI案 | 投票語 | |
| `guidanceNames` | 活かし方の問いに固有名を入れない（Req 6.7 a: 候補者、政党、市町村、事業者、職場、居住地） | 県内20市町の名称（6）＋ `candidateAndPartyNames` の語。「愛媛県」を入れるかは要判断（要件の列挙は市町村）。事業者・職場の名称はなし | AI案 | 試験名称丁、松山市、今治市、新居浜市、自由民主党、立憲民主党 | |
| `choiceEncouragingWords` | 選択を促す語（Req 6.7 c） | すべき、してください、がおすすめ、に投票 | 設計（L1542 の初期案） | 同じ4語 | |
| `userClaimPatterns` | 利用者を決めつける文（Req 5.10。正規表現） | `あなたは.+な人です`、`.+派です`、`.+主義です` | 設計（L1543 の初期案） | 同じ3件 | |

## 3. `build.json`

| キー | 使う検査・用途 | 案 | 出どころ | 試験用の値（採用しない） | 判断 |
| --- | --- | --- | --- | --- | --- |
| `dataVersion` | バンドルの版。webのリリースビルドが埋め込み、バンドルの `meta.dataVersion` と照合する（設計 L1264）。書式 `YYYY-MM-DD.N` | 承認した設定で最初にビルドする日 ＋ `.1`（例: `2026-12-08.1`）。日付は人が決める | AI案（書式は契約） | `2026-01-01.1` | |
| `quoteMaxChars` | 引用の長さの上限（Req 7.11） | 200 | 要件 | 200 | |
| `realNames` | 架空課題に実在名を入れない（Req 7.9。「愛媛県」を含める） | 愛媛県 ＋ 県内20市町（6）＋ `candidateAndPartyNames` の語。県外の自治体名、団体名、人名を足すかは要判断 | 要件（愛媛県）＋ AI案 | 愛媛県、松山市、今治市、新居浜市、自由民主党、立憲民主党 | |
| `properNouns` | 文の固有名詞が引用か事実項目にあること（[checkGrounding.ts](../../../../packages/domain/src/regional-values/content/checkGrounding.ts)、事実の文の検査） | 愛媛県 ＋ 県内20市町（6）。試験用設定の写しの `properNouns`、`realNames`、`numeralExemptWords` だけをこの案と6の免除語7語に差し替えた使い捨ての設定（本番の設定ではない。Git管理外に置き、確認のあと使っていない）で、事実項目4件の `real fact status` は4件とも `verifiable=true recomputation=OK`（文の検査の違反なし）だった（2026-12-07。読むだけ） | AI案 | 愛媛県、松山市、今治市、新居浜市 | |
| `requiredApprovers` | 承認者の数 | C4 のとおり（既定1） | 設計 | 1 | |

## 4. `draft.json`（C1・C2 の結果で項目が変わる。下は実装の形）

| キー | 使う検査・用途 | 案 | 出どころ | 試験用の値（採用しない） | 判断 |
| --- | --- | --- | --- | --- | --- |
| `maxEvidenceUnits` | 1回の下書きに渡す事実項目と根拠の数の上限（[checkDraftInput.ts](../../../../apps/api/src/regional-values/draft/checkDraftInput.ts) の197行目） | AI案: 10。今の事実項目は4件（すべて未検証）。10件×400字でも4,000字で、1回の入力の上限20,000（UTF-16。設計 L1415）に収まる | AI案（試験用と同じ値になる） | 10 | |
| `evidenceMaxChars` | 根拠1件の文字数の上限（同200行目） | AI案: 400。引用の表示の上限（200字）の2倍で、前後の文脈を含められる。200にすると、根拠をそのまま引用として表示できる長さに限られる | AI案（試験用と同じ値になる） | 400 | |
| `sentenceMaxChars` | 課題候補の1文の上限（60以下） | 60 | 設計（L1544） | 60 | |
| `causalWords`、`hedgeEndings`、`comparisonWords` | `DR_CAUSAL_CLAIMS`、`DR_HEDGE_REQUIRED`、`DR_COMPARISON` | 5を参照 | 案の文書 | 4語、2語、6語（試験専用） | |
| `themes`（6件） | 下書きのテーマ名 | 質問バンクのテーマ定義（[question-bank.json](../../../../packages/fixtures/src/regional-values/question-bank.json) の5〜10行目）と同じ6件を同じ順で: 地域交通、教育・子育て、地域経済・雇用、医療・福祉、防災、人口減少・地域活性化 | AI案（定義の写し） | 同じ6件 | |

## 5. 因果語・仮説の語尾・比較語（[word-lists-proposal.md](word-lists-proposal.md) の要約）

| 一覧 | 採用案 | 要判断 | 試験用（採用しない） |
| --- | --- | --- | --- |
| `causalWords`（25語） | が原因、の原因、が要因、の要因、のせい、が理由、のおかげ、をもたらし、によって引き起こ、によってもたらされ、に起因、が引き金、その結果、この結果、そのため、このため、だから、ゆえに、したがって（19語） | ためです、の影響で、の影響により、につながって、によるもの、なので（6語） | が原因、のせいで、が理由で、によってもたらされ |
| `hedgeEndings`（6件） | 可能性があります、可能性も考えられます、可能性が考えられます、かもしれません（4件） | 可能性があると考えられます、のではないかと考えられます（2件） | 可能性があります、かもしれません |
| `comparisonWords`（14語） | 比べ、比較、より多、より少、より高、より低、上回、下回、格差（9語） | 並べ、超え、との差、倍、最も（5語） | 比べて、と比較、より多、より少、上回、下回 |

あわせて決めること（同文書の「承認者に決めてほしい点」）: 常体の語尾（「可能性がある」）を認めるか。仮説の語尾が付いた因果の文を不合格にする運用でよいか。置き場所（C1）。

## 6. 県内の市町名と、漢数字の免除語

県内の20市町（国勢調査 第１８表の原本の地域名の列で確かめた名称。変換後のCSVの3列目）:

- 市（11）: 松山市、今治市、宇和島市、八幡浜市、新居浜市、西条市、大洲市、伊予市、四国中央市、西予市、東温市
- 町（9）: 上島町、久万高原町、松前町、砥部町、内子町、伊方町、松野町、鬼北町、愛南町

`numeralExemptWords` の案:

| 語 | 理由 | 出どころ | 判断 |
| --- | --- | --- | --- |
| 一方 | 「一」を数値として誤検出する（【要確認7】の例） | 設計 | |
| 万全 | 「万」を数値として誤検出する（同） | 設計 | |
| 八幡浜市 | 市名の「八」を数値として扱わないため。`properNouns` と一緒に使う | AI案 | |
| 四国中央市 | 市名の「四」 | AI案 | |
| 久万高原町 | 町名の「万」 | AI案 | |
| 二次医療圏 | 医療施設調査の表の名前（「二次医療圏・市区町村編」）。課題カードで使うなら要る | AI案（要判断） | |
| 一般 | 医療施設調査の列名（一般病院、一般診療所、一般病床）。課題カードで使うなら要る | AI案（要判断） | |

数値の検査は、免除語の中にある漢数字だけを除く（[textMetrics.ts](../../../../packages/domain/src/regional-values/bank/textMetrics.ts) の `isExempt`）。免除語を増やすほど、その語の中の漢数字は数値として照合されなくなる。

## 7. 承認のあとの手順（別の指示で行う）

1. 承認者名と承認日を13.1に記録する（C3）。
2. 承認された値だけで、`config/regional-values/neutrality.json`、`build.json`、`draft.json` を作る（C1・C2 の形）。
3. 3つの一覧の正準JSONのSHA-256を `records/word-lists-approval.json` に記録する（設計 L1558）。
4. 13.1 で作るテスト `tests/regional-values/repoConfigFixtures.test.ts`（まだない）で、設定が読めること、架空データがこの設定で検査に通ること、SHA-256 が記録と一致することを確かめる（13.1、設計 L1559）。通らない架空データは文面を直す（要件は変えない）。
5. 事実項目の検証（`verify-fact`）を `--config-dir` なしで行えるようになる（[human-approval-review.md](human-approval-review.md) の V0 の (a)）。
