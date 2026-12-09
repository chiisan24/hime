# えひめ投票ナビ

令和4年（2022年）第20回愛媛県知事選挙を対象に、政策一次資料の取り込みからAI解析、検証、承認、会場閲覧までを実演するためのプロジェクトです。インターネットへ一般公開せず、会場内の開発端末で動かすローカル限定デモとして構築します。

## 現在の状態

**NOT_READY**

両候補者へ同じ採用規則を適用できる2022年当時の実政策資料がまだ入手・登録されていません。別選挙の資料、架空fixture、AI生成文で不足資料を補完しません。現時点では会場利用者向けと分析者向けのP0画面skeletonを、利用者モード（Visitor Mode）と分析者モード（Analyst Mode）に分けて提供します。政策解析、通常要約、および通常比較は成功扱いせず、両modeで`NOT_READY`と不足理由を表示します。実Bedrock要求は行いません。

## 構成

- `apps/web`: React、TypeScript、Vite、Tailwind CSS、React Routerによるweb
- `apps/api`: Node.js、TypeScript、Express、ZodによるローカルAPI
- `packages/contracts`: 共通契約
- `packages/domain`: 純粋なdomain処理
- `packages/fixtures`: 架空fixture専用package

依存関係はrootの`package-lock.json`に固定します。

## ローカル実データと環境設定

実原資料と、そのmanifest、抽出結果、索引、run、承認、評価、一時artifactはすべて`data/real/`へ置きます。この領域はGit追跡と配布bundleの対象外です。利用条件が未確認または再配布不可の原資料もここから移動しません。`packages/fixtures/`は追跡可能な架空fixture専用領域であり、実資料を置きません。

空directory markerは追跡しません。必要になったdirectoryだけを安全に作成できます。

```powershell
@(
  "data/real/raw",
  "data/real/manifests",
  "data/real/extracted",
  "data/real/policy-units",
  "data/real/indexes",
  "data/real/runs",
  "data/real/approvals",
  "data/real/evaluations",
  "data/real/p0"
) | ForEach-Object { New-Item -ItemType Directory -Force -Path $_ | Out-Null }
```

`.env.example`はAPI用の秘密を含まない設定例です。Git追跡対象外の`.env.local`へコピーし、大学管理者から受け取ったBedrock APIキー（`AWS_BEARER_TOKEN_BEDROCK`）と、生成、意味判定のモデルIDを設定します。使えるモデルIDは`jp.anthropic.claude-haiku-5-5`（既定）と`jp.anthropic.claude-opus-5-5`（比較用）だけで、処理は日本国内に限定されます。埋め込みのモデルIDは最小構成では必須ではありません。APIキーは`apps/api`（サーバー側）だけが読み、ブラウザ、Git、ログ、チャットには出しません。AWS CLI、SSO、AWSプロファイル、IAM、STSは使いません。

```powershell
Copy-Item .env.example .env.local
```

### Bedrock接続の確認（任意）

`.env.local`へ上記の設定を書いたあと、PowerShellで次を実行すると、短い入力を1回だけBedrockへ送ります。`RUN_BEDROCK_SMOKE=1`を指定しない限り、何も送りません。成功すると成否、HTTPステータス、モデルID、所要時間、応答の冒頭だけを表示します。

```powershell
$env:RUN_BEDROCK_SMOKE = "1"
npm run bedrock:smoke
Remove-Item Env:RUN_BEDROCK_SMOKE
```

入力は2万文字以下、最大出力は2,000トークン、同時実行は1件、呼出しは毎分10回以下に制限し、自動再試行はしません。Bedrockを呼ぶHTTPの窓口は作りません。

### 地域課題のAI下書きの実Bedrock確認（任意・承認制）

`packages/fixtures/`の架空の事実項目だけを、`draft run`と同じ処理で実際のBedrockに通して確認します。公式データ、個人情報、秘密は送りません。次のコマンドは、リージョン、モデル、キーのアカウント（下4桁だけ）、送る内容の大きさとSHA-256、上限、費用の最悪値と、その計画のダイジェストを表示するだけで、何も送りません。

```powershell
npm run bedrock:draft-check
```

計画を確認して承認する場合だけ、表示されたダイジェストを指定して実行します。計画が1文字でも変わるとダイジェストが変わり、何も送りません。

```powershell
$env:BEDROCK_LIVE_CHECK_APPROVAL = "<表示されたダイジェスト>"
npm run bedrock:draft-check
Remove-Item Env:BEDROCK_LIVE_CHECK_APPROVAL
```

上限は、呼出し4回以内（キーを受け付けないことの確認1回を含む。`--no-auth-probe`で除ける）、費用の最悪値5セント以内（`--max-cost-usd`で下げられ、1ドルを超える値は指定できません）、最初の失敗で停止、自動再試行なしです。結果は、固定の符号、ID、件数、トークン数、費用だけを表示し、キー、入力の文、応答の文は表示しません。下書きは`dist/bedrock-live-check/`（Git管理外）へ`PENDING`で保存し、承認はしません。検査用の語の一覧は、承認前の試験専用のもの（`tests/harness/regional-values/test-config/`）です。

モデルが考える量は、`--thinking disabled|low|medium|high`で変えられます（指定しなければ、これまでと同じ要求です）。`disabled`は`jp.anthropic.claude-haiku-5-5`だけが受け付け、Opusでは計画の段階で拒否します。出力の上限（2,000トークン）は、どの設定でも変わりません。設定は計画のダイジェストに入るので、設定を変えると別の承認が要ります。結果には、呼出しごとの`headroom=`（上限までの余裕）、出力が上限で途切れた失敗の`truncated=true`、`summary tokens`の行（合計、1回の最大、最小の余裕）が出ます。

### 選挙レジストリ（ローカルCLI）

選挙は`config/election/elections.json`にデータとして登録します（2022年の第20回選挙を登録済みで、解析の対象（`CURRENT`）です）。2026年の第21回選挙の候補者の氏名は、実在の候補者の情報なので、Gitに入れません。Git管理外のローカルファイル`data/real/election/elections-local.json`に置きます（愛媛県の公式資料（開票結果・選挙公報）で氏名を確認できたものだけを登録します）。形は`elections.json`と同じ（`{ "schemaVersion": 1, "elections": [...] }`）で、`CURRENT`ではない選挙だけを書きます。`npm run election-real`は、`elections.json`とこのファイルを合わせて検証して使い、IDの重複や`CURRENT`が2つになる場合は止まります。ファイルが壊れているときも、読み飛ばさずに止まります。ファイルがなければ、`elections.json`だけを使います。テストは、架空の氏名（`tests/harness/election-real/`）だけを使います。

```powershell
npm run analysis -- election show
npm run analysis -- election change <選挙ID>
```

`election change`は変更前後の選挙名と選挙IDを表示し、承認（`y`）した場合だけ保存します。保存に失敗しても元のファイルは変わりません。

### 公式の選挙データの取り込みとローカル検証（ローカルCLI）

愛媛県などの公式サイトで無料公開されている選挙資料を取り込み、ローカルの画面で確認します。公開（Vercel）版は、これまでどおりモックデータのままです。取り込んだデータは`data/real/`（Git管理外）にだけ置き、公開用のbundleには含めません。AWS（Bedrock）やその他のネットワークは使いません。AIによる補完、要約、評価、順位付けもしません。

```powershell
npm.cmd run election-real -- register
npm.cmd run election-real -- build
```

- 取り込む資料の一覧は`config/election/real-materials.json`です。資料ごとに、公式URL、取得日時、原本のSHA-256、利用条件の確認結果、採用の判断を記録します。原本そのものは`data/real/raw/`に置きます（Git管理外）。原本の取得は、公式サイトからの手動のダウンロード（robots.txtと利用条件の確認が前提）で、このCLIは取得しません。認証が必要なページは取得しません。
- `register`は、原本を再検証して`data/real/`のingest記録とSource Manifestに登録します。`build`は、登録した資料から事実（日程、候補者別の得票数、投票率など）を固定の規則で読み取り、すべての値に資料名・該当箇所・原文の引用をつけて、ローカル専用の書き出し`data/real/election/export/election-real.json`を作ります。読み取った値は、原文の引用が資料の中に見つかり、合計などの突き合わせに通ったものだけです。
- 利用条件が不明な資料は、正式には採用せず、「候補として管理」（`EXCLUDED`）にします。事実が「承認済み」になるのは、人が`data/real/election/approvals.json`に承認を書き、かつ、その資料の利用条件が確認済み（`CONFIRMED`）で採用（`ADOPTED`）のときだけです。条件を満たさない承認は「未承認」のままです。
- 選挙公報の本文が画像のときは、文字を読み取れません（OCRと人による原本との照合が必要）。政策の要約と比較は`NOT_READY`のままで、表示しません。

画面で確認するときは、`apps/web/src/data/electionDataSource.ts`の`ELECTION_DATA_SOURCE`を、ローカルの確認のあいだだけ`"LOCAL_REAL"`に書き換え（コミットしません）、分析者モードで起動します。

```powershell
npm.cmd run dev:analyst
```

選挙日程・候補者・政策比較・会場閲覧の各画面に、値ごとの承認の状態（未承認 / 承認済み / 却下）と、利用条件が未確認であること、根拠（資料名・該当箇所・原文）が出ます。実データの画面を読み込めるのは分析者モードのビルドだけです。利用者向けのビルドとテストでは、設定を`"LOCAL_REAL"`にしてもモックデータの表示のままです（`npm run check:build-boundary`で、利用者向けのビルドに実データが入っていないことを確認します）。

#### 選挙情報の更新画面（分析者モード・ローカル専用）

分析者モードの`/analyst/election-admin`で、選挙（`data/real/election/elections-local.json`）と、日程・投票情報の手入力の値と出典URL・資料種別（`data/real/election/manual-entries.json`）を登録・更新できます。保存すると、入力を検証してから`build`と同じ処理で表示用データ（`election-real.json`）を作り直し、LOCAL_REALの画面に反映します。

```powershell
npm.cmd run election-admin   # ローカルAPI（127.0.0.1:8787だけ）
npm.cmd run dev:analyst      # 別のターミナルで。http://127.0.0.1:5173/analyst/election-admin
```

- APIは`127.0.0.1:8787`だけで待ち受け、ローカルのViteの画面（Origin）からの要求だけを受け付けます。保存には確認用の値（nonce）が要ります。APIが受け取るのはデータだけで、ファイルの場所やコマンドは指定できません。
- 不正な入力は保存しません。保存の前に今のファイルを`data/real/election/history/`に退避し、書き込みに失敗したら元に戻します。`config/`のファイルと原本（`data/real/raw/`）は書き換えません。
- この画面は承認しません。手入力の値と出典は「未承認・利用条件 未確認」（`EXCLUDED`）のままです。承認済みの公式資料の値があるときは、そちらを画面に出します。
- 入口は「新しい選挙を登録する」「登録済みの選挙を編集する」「ファイルから一括登録する」の3つです。選挙IDと候補者IDは自動で付け、登録済みのIDは変えません。
- 一括登録のファイルは、画面の「記入例のファイルをダウンロード」で取得できます（UTF-8のJSON。`elections-local.json`と同じ形のファイルも取り込めます）。取り込む前にファイル全体を検査し、問題があれば場所と直し方を表示して、何も反映しません。
- 保存した内容は、`/analyst/local-check`（ローカル確認画面）で、`electionDataSource.ts`を書き換えずに確認できます。手入力の値には「手入力」と表示します。

### 選挙公報のOCR：PaddleOCRとBedrock画像認識の比較（ローカルCLI）

選挙公報の本文は画像で、文字の抽出にはOCRが要ります。2026-11-11のPaddleOCRの試験（`ocr compare`）は、領域BでF1 0.308となり、合格基準の0.95を満たしませんでした。領域Bは大きな縦書きの氏名と小さなふりがなで、検出されたのは2つの枠だけ（一方は横長の枠）でした。ONNX Runtimeは、この作業場所でも読み込めます。つまり、原因は実行環境ではなく、縦書きと小さな文字の認識精度です。この合格基準（0.95）は、引き下げません。`ocr-vision`は、基準を下回る値を受け付けません。

画像認識の候補として、既存のBedrock Converse接続基盤にPNGの画像入力を足しました（画像は最大4枚、1枚3.75MB・一辺8,000ピクセルまで。画像のない要求は、これまでと同じです）。専用のコマンドを別に設けたのは、`npm run analysis`がBedrockを呼ばないという約束を守るためです。

```powershell
npm.cmd run ocr-vision -- plan --models haiku
npm.cmd run ocr-vision -- eval --engines paddle,paddle-per-box,paddle-segmented,haiku
npm.cmd run ocr-vision -- transcribe --source <sourceId> --page 1 --model haiku
npm.cmd run ocr-vision -- review-pack --file <file.pdf> --tags B=vertical:name-heading
```

- `plan`は、自作のテスト画像（実在の人物・資料と無関係な、縦書きの氏名とふりがな、縦書き・横書きの本文）を、どのモデルに何回送り、いくらかかるかを表示します。何も送りません。呼び出し回数、1回ごとの典型の費用と最悪の費用、計画のダイジェストが出ます。
- `eval`は、PaddleOCRとBedrockを、同じ画像・同じ基準で採点します。F1、適合率、再現率、CER、縦書き・横書きごと、氏名・本文・ふりがなごとの値、処理時間、推定費用を、数値だけで出します（`data/real/ocr-eval/`に保存。Git管理外）。基準は、`ocr compare`と同じ0.95です。1つの画像でも下回れば不合格で、縦書きの失敗を平均で隠しません。正解文が未確認のとき（`ocr truth`の下書きに「AIによる文字起こしの候補（未確認）」の注記が残っているとき）は、合格にしません（`INCONCLUSIVE`）。
- 縦書きの精度を上げるため、PaddleOCRに前処理を足した版（`paddle-segmented`）も比較に入れました。モデルと設定は同じです。画像を白い隙間で文字のかたまり（氏名の見出し、列、段落）に切り、縦書きのかたまりは反時計回りに90度回して、列を行にしてから読みます。この作業場所で、自作のテスト画像6枚を測った値は次のとおりです（基準は0.95）。元のPaddleOCR（`paddle`）はF1が全体0.847、縦書き0.091、横書き0.994で、縦書きの本文は1文字も読めませんでした。`paddle-segmented`は全体0.998、縦書き0.992、横書き1.000で、6枚とも0.95以上でした。自作のきれいな画像での値です。実在の領域B（正解文が人の確認前の下書きなので、参考値）では、`paddle`が0.308（2026-11-11と同じ値）、`paddle-per-box`が0.500、`paddle-segmented`が0.162で、どれも基準に届きませんでした。実在の領域Bは、白い隙間による切り分けで、領域のほぼ全体（655×1299ピクセル）を占める1つのかたまりになり、氏名とふりがなを分けられませんでした（文字の大きさの差が大きく、隙間の基準が合いません）。実在の選挙公報での精度は、人が確認した正解文で測るまで分かりません。
- 同じ自作のテスト画像6枚を、Haiku（`jp.anthropic.claude-haiku-5-5`、指示文`ocr-vision-v1`）で、実際にBedrockを呼んで測りました（2026-12-08。6回、計画のダイジェストを人が承認、費用上限0.01ドル。実在の資料は送っていません）。全体のF1は1.000（適合率1.000、再現率1.000）、CERは0.017で、縦書き・横書き・政策の本文・氏名の見出し・ふりがなのどれも1.000、6枚とも0.95以上でした。トークンは入力6,433・出力618、費用は約0.0010ドル、処理時間は6回で31.5秒です。原文にない文字の補完はなく、`■`も使いませんでした。差は、縦書きの氏名の並び順（ふりがなと氏名の順が、正解文と逆）と、縦書き本文で2列を1行にまとめた改行だけで、CERはこのためです。自作のきれいな画像での値で、実在の選挙公報での精度ではありません。
- 自作のテスト画像の評価では、各エンジンが読んだ文字列と、欠落・読み違い・原文にない文字の位置を、`data/real/ocr-eval/<実行ID>/synthetic-readings.json`に保存します（架空の文章だけです。実在の資料の評価では、文字列は保存せず、数値だけを出します）。
- `review-pack --file <file.pdf> [--tags ...]`は、人が原本と正解文を照らすための確認シートを作ります（`data/real/ocr/<SHA-256>/trial/review-pack/REVIEW.md`）。領域ごとの画像（OCRの枠を重ねない、原本の切り出し）、該当ページの全体図、今入力されている正解文（AIの下書きは、そうと分かる印つき）、確認箇所、`ocr truth`の手順を、1か所にまとめます。OCRの読み取り結果は載せません。このPCの中だけで動き、何も送りません。
- Bedrockへ送るのは、承認した計画だけです。`plan`が出すダイジェストを、環境変数`BEDROCK_OCR_EVAL_APPROVAL`に入れたときだけ、計画どおりに送ります（画像や、モデルや、回答の長さが1つでも違えば、ダイジェストも違います）。費用の上限は`--max-cost-usd`（既定0.10、最大1.00）で、最悪の費用の合計が上限を超える計画は、送る前に止まります。再試行はしません。最初の失敗で止まります。
- 実在の選挙公報の画像は、送信ゲートが開いたときだけ、Bedrockへ送ります。ゲートは、(1) Source Manifestで、その資料の利用条件が確認済み（`CONFIRMED`）で、記録のSHA-256が実ファイルと一致していること、(2) 人が、その資料（sourceId・revision・SHA-256）とモデルについて、`data/real/ocr-vision/transmission-approvals.json`に承認を書いていること、の両方で開きます。承認の形は、`{ "schemaVersion": 1, "approvals": [{ "sourceId", "revision", "sha256", "modelIds": [...], "approvedBy", "approvedAt", "basis" }] }`です。承認を書くのは人だけで、コードは書きません。閉じているあいだは、ページの描画もクライアントの作成もせず、何も送りません。
- `transcribe`は、ページをこのPCで描画し、白い隙間で文字のかたまり（氏名の見出し、列、段落）に切り分け、1かたまりずつ送ります。結果は`data/real/ocr/<SHA-256>/vision-bedrock-<モデル>/`に、行ごと・かたまりごとに、ページ上の位置、モデル、指示文のバージョン、送った画像のSHA-256、トークン数、費用とともに保存します。読めない文字は`■`で出し、原文にない文字は書かせません。要約、評価、推薦はしません。保存した結果は、すべて`UNREVIEWED`（人が原本と照合するまで、文字として使いません）です。
- 人による確認は、これまでと同じです。`ocr truth`で正解文を入力し、`ocr-vision eval --trial-file <file.pdf> --tags B=vertical:name-heading,A=horizontal:policy-body --source <sourceId>`で、同じ領域・同じ正解文のまま、PaddleOCRとBedrockを比べます。

## 必要環境

- Windows 10またはWindows 11
- Node.js 24.15.0以上の24.x
- npm 11.x
- PowerShell

PowerShellの実行ポリシーにより`npm.ps1`が拒否される場合は、以下の例どおり`npm.cmd`を使用してください。

## 最小コマンド

依存関係を固定lockfileから復元します。

```powershell
npm.cmd ci
```

終了する検証commandを実行します。

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
```

build後にローカルAPIを起動する場合は、1つ目のPowerShellで次を実行します。`npm.cmd run build`と`npm.cmd run build:analyst`は、どちらもAPIをbuildします。

```powershell
npm.cmd run start --workspace @ehime-vote-navigator/api
```

別のPowerShellでweb previewを起動します。次のcommandは既定のVisitor Modeで`apps/web/dist`を配信します。Analyst Modeで確認する場合は、後述の「利用者モードと分析者モード」の手順で`npm.cmd run build:analyst`を実行してから`npm.cmd run preview:analyst`を使用します。

```powershell
npm.cmd run preview --workspace @ehime-vote-navigator/web
```

APIは`http://127.0.0.1:8787/health`、webは`http://127.0.0.1:4173`で確認できます。どちらも停止するときは、それぞれのPowerShellで`Ctrl+C`を押します。Source Manifest登録と実AI実行手順は対応する後続taskで追加します。

## 利用者モードと分析者モード

webは、起動時またはbuild時にcommandで決まる2つのApplication Modeを持ちます。

| mode | 表示する画面 | 使用するcommand |
|---|---|---|
| Visitor Mode（既定） | 会場利用者向け画面だけ | `dev`、`build`、`preview` |
| Analyst Mode | 会場利用者向け画面と共同開発者向けの分析画面（`/analyst/*`） | `dev:analyst`、`build:analyst`、`preview:analyst` |

- Visitor Modeが既定値です。mode指定がない場合、空の場合、不明な値の場合もVisitor Modeになります。
- Analyst Modeになるのは、`:analyst`付きの明示commandを実行した場合だけです。query string、URL hash、cookie、Web Storage（localStorage、sessionStorage）、IndexedDB、browser toggle、API応答、および暗黙fallbackではmodeを変更できません。画面にはmode切替のbutton、select、linkがありません。
- Analyst Modeはローカル限定の共同開発者向け起動modeであり、認証やauthorizationではありません。account登録とloginは不要です。一般公開を許可する権限制御として使用しないでください。
- 両modeとも、development server（port 5173）とpreview server（port 4173）は`127.0.0.1`だけにbindします。両modeは同じportを使うため、同時には起動できません。
- Visitor Modeは`/analyst/*`をrouterへ登録しません。分析者URLを直接開いても、共通shellを維持した「ページが見つかりません」（404）を表示します。
- 両modeで、ローカル限定表示、過去選挙表示、データ種別表示、および`NOT_READY`を維持します。P1/P2画面はどちらのmodeでも対象外であり、routeを登録しません。

development serverとpreview serverは終了しない常駐processです。それぞれ専用のPowerShellで起動し、停止するときはそのPowerShellで`Ctrl+C`を押します。

### Visitor Mode（通常command）

開発用serverを起動します。`http://127.0.0.1:5173`で確認できます。

```powershell
npm.cmd run dev
```

全workspaceをbuildします。webのVisitor Buildは`apps/web/dist`へ出力します。

```powershell
npm.cmd run build
```

`apps/web/dist`のVisitor Buildだけを`http://127.0.0.1:4173`で配信します。

```powershell
npm.cmd run preview
```

### Analyst Mode（明示command）

分析者画面を含む開発用serverを起動します。`http://127.0.0.1:5173`で確認できます。

```powershell
npm.cmd run dev:analyst
```

contracts、domain、fixtures、APIをbuildした後、webのAnalyst Buildを`apps/web/dist-analyst`へ出力します。`apps/web/dist`のVisitor Buildは上書きしません。

```powershell
npm.cmd run build:analyst
```

`apps/web/dist-analyst`のAnalyst Buildだけを`http://127.0.0.1:4173`で配信します。

```powershell
npm.cmd run preview:analyst
```

### previewの事前確認

previewは起動前に、対象の出力directoryと`web-build-marker.json`を検査します。directoryがない場合、markerがないか不正な場合、またはmarkerのmodeとdirectoryが要求したmodeに一致しない場合は、serverを起動せずに終了し、再build commandを表示します。反対modeの出力へfallbackしません。preview前に、Visitor Modeでは`npm.cmd run build`、Analyst Modeでは`npm.cmd run build:analyst`を実行してください。

### build境界の確認

次のcommandは、Visitor BuildとAnalyst Buildをrepository外の一時directoryへbuildして検査し、`BUILD_BOUNDARY_RESULT PASS`または`BUILD_BOUNDARY_RESULT FAIL`を表示して終了します。Visitor Buildに分析者moduleと`/analyst/*` routeがないこと、両buildに公開`SourcesPage`と`/sources` routeがないこと、Analyst Buildに`/analyst/sources`が残ること、および両buildにruntimeのmode切替入力と認証依存がないことを確認します。検査後は一時出力を削除し、`apps/web/dist`と`apps/web/dist-analyst`は変更しません。

```powershell
npm.cmd run check:build-boundary
```

## 公開出典一覧（`/sources`）の廃止

公開側の独立した出典一覧（`/sources`）は、Visitor ModeとAnalyst Modeの両方で廃止しました。

- HomeとShared Navigationに`/sources`へのlinkはありません。
- どちらのmodeのrouterにも`/sources`を登録しません。直接開くと、共通shell、ローカル限定表示、過去選挙表示、およびHome導線を維持した「ページが見つかりません」（404）を表示します。`/analyst/sources`へredirectしません。
- 候補者情報、政策情報、比較情報、AI生成情報、および根拠表示に付随する出典、根拠引用、根拠リンク、locator、revision、checksum、来歴（provenance）は維持します。
- source data、citation contract、provenance contract、およびSource Manifestは変更しません。API機能とdomain機能も変更しません。
- Analyst Modeの内部`/analyst/sources`は、Source Manifest管理画面として維持します。資料版、来歴、checksum、利用条件、および採否を扱います。

この廃止は`visitor-analyst-mode-separation` specによる差分です。既存`ehime-vote-navigator` specのRequirement 19.1のうち、Homeから独立した出典一覧へ移動する導線だけを上書きします。政策情報に付随する出典表示と根拠要件は上書きしません。`.kiro/specs/ehime-vote-navigator/`の`requirements.md`、`design.md`、`tasks.md`は編集しません。
