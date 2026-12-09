import { mkdir } from "node:fs/promises";
import { basename } from "node:path";

import { createCanvas, loadImage } from "@napi-rs/canvas";
import type { Result } from "@ehime-vote-navigator/domain";

import { createStoragePathConfig } from "../../config/paths.js";
import type { AtomicFileOperationOverrides } from "../../store/atomicFiles.js";
import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";
import { countChars } from "../eval/metrics.js";
import { readTrial, type RegionTag, type TrialRegionRecord } from "../eval/trialSamples.js";
import { FULL_PAGE, type NormalizedBox, type PageRasterizer } from "../ocrTypes.js";

/**
 * The sheet that a person uses to check the typed text of the regions of a real document against the original:
 * for each region its picture (cut from the PDF, without any mark of an OCR engine), its page and place, the text
 * that is typed now, what to look at, and the commands of `ocr truth` and `ocr compare` in one file.
 *
 * It is made from files on this machine and sends nothing anywhere. It never holds a result of an OCR engine: a
 * person who types after reading a machine's result carries its mistakes into the reference, which then
 * rewards the same mistakes. The typed text is shown as it is, including a draft that an AI wrote (marked as such),
 * because the person must compare that very text with the original. The sheet and the pictures stay below
 * `data/real` (local, not tracked by Git).
 */

export const REVIEW_PACK_DIRECTORY = "review-pack";
export const REVIEW_SHEET_FILE = "REVIEW.md";
/** The resolution of the picture of a whole page, which shows where the regions are. */
export const REVIEW_PAGE_DPI = 80;

export type ReviewState = "AI_DRAFT" | "EMPTY" | "TYPED";

export type ReviewPackError = Readonly<{
  code: "RAW_FILE_UNREADABLE" | "RENDER_FAILED" | "RESULTS_NOT_FOUND" | "WRITE_FAILED";
}>;

export type ReviewRegion = Readonly<{
  chars: number;
  id: string;
  imageName: string;
  imageSize: Readonly<{ height: number; width: number }>;
  page: number;
  pageImageName: string;
  record: TrialRegionRecord;
  state: ReviewState;
  tag: RegionTag | undefined;
}>;

export type ReviewPackSummary = Readonly<{
  /** The folder of the sheet, relative to `data/real`. */
  directory: string;
  files: readonly string[];
  regions: readonly Readonly<{ chars: number; id: string; page: number; state: ReviewState }>[];
}>;

const STATE_LABEL: Readonly<Record<ReviewState, string>> = {
  AI_DRAFT: "AIの下書き(未確認)",
  EMPTY: "未入力",
  TYPED: "入力済み(下書きの注記なし)",
};

const ORIENTATION_LABEL = { horizontal: "横書き", vertical: "縦書き" } as const;
const KIND_LABEL = { "name-heading": "氏名の見出し", "policy-body": "政策の本文", ruby: "ふりがな" } as const;

export function reviewStateOf(record: TrialRegionRecord): ReviewState {
  if (record.reference.text === "") {
    return "EMPTY";
  }
  return record.reference.draft ? "AI_DRAFT" : "TYPED";
}

function percent(value: number): string {
  return `${(value * 100).toFixed(1)}%`;
}

function boxText(box: NormalizedBox): string {
  return `左${percent(box.x0)} 〜 右${percent(box.x1)}、上${percent(box.y0)} 〜 下${percent(box.y1)}`;
}

/** A fence that is longer than any run of backticks in the text, so that the text cannot close it. */
function fenceFor(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/gu) ?? []).map((run) => run.length));
  return "`".repeat(Math.max(3, longest + 1));
}

/** What to look at, for the kind of text of a region. */
export function checklistFor(tag: RegionTag | undefined): readonly string[] {
  const items = [
    "画像と原本(紙面またはPDFの該当ページ)を並べ、1文字ずつ照らす(画像は原本から切り出したもの)",
    "旧字体・異体字、似た形の字(例: 己・已・巳、末・未、土・士)",
    "数字・単位・年号、句読点、かっこ、「・」などの記号",
    "読めない文字は ■ と書く(採点では不一致として数える。推測で埋めない)",
    "空白と全角・半角の違いは採点で無視されるので、気にしなくてよい",
  ];
  if (tag === undefined) {
    return [
      ...items,
      "縦書きは右の列から、各列を上から下へ。横書きは上の行から、左から右へ。読む順に1行ずつ書く",
      "小さな文字(ふりがな・注記)があれば、本文とは別の行に書く",
    ];
  }
  const order =
    tag.orientation === "vertical"
      ? "縦書き: 右の列から、各列を上から下へ読む順に、1列を1行として書く"
      : "横書き: 上の行から、左から右へ読む順に、1行ずつ書く";
  const byKind: Readonly<Record<RegionTag["kind"], string>> = {
    "name-heading": "氏名の漢字と、小さなふりがなの文字・位置。ふりがなは氏名とは別の行に書く",
    "policy-body": "段組みがあるときは読む順(段の順)。行頭・行末の送り、箇条書きの記号、小さな注記",
    ruby: "ひらがなとカタカナの違い、小さい「ゃゅょっ」、長音「ー」",
  };
  return [...items, order, byKind[tag.kind]];
}

/** The sheet, as Markdown. It is a pure function of what it is given, so that it can be checked without any file. */
export function renderReviewSheet(
  input: Readonly<{
    directory: string;
    dpi: number;
    file: string;
    regions: readonly ReviewRegion[];
    sha256: string;
    tagsArgument: string;
  }>,
): string {
  const folder = `data/real/${input.directory}`;
  const lines: string[] = [];
  const out = (...texts: string[]): void => {
    lines.push(...texts);
  };

  out(
    "# 選挙公報OCR: 正解文の確認シート",
    "",
    `対象の原本: \`data/real/raw/${input.file}\`(SHA-256 の先頭12桁: \`${input.sha256.slice(0, 12)}\`)`,
    "",
    "- このシートは自動で作られます。直接は書き換えないでください。正解文は、下の「3. 入力の手順」のファイルに入力します。",
    "- このシートと画像は、このPCの `data/real` の中だけにあります(Gitには入りません)。**実際の選挙公報は、Bedrockなど外部には送っていません。**",
    "- OCR(PaddleOCR)の読み取り結果は載せていません。見てから入力すると、機械の誤りを正解文に引き継いでしまうためです。",
    "",
    "## 1. 確認する領域",
    "",
    "| 領域 | ページ | ページ内の位置 | 画像の大きさ(px) | 種類(指定時) | 正解文の状態 | 文字数 |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const region of input.regions) {
    const kind =
      region.tag === undefined
        ? "指定なし"
        : `${ORIENTATION_LABEL[region.tag.orientation]}・${KIND_LABEL[region.tag.kind]}`;
    out(
      `| ${region.id} | ${String(region.page)} | ${boxText(region.record.box)} | ${String(region.imageSize.width)}×${String(region.imageSize.height)} | ${kind} | ${STATE_LABEL[region.state]} | ${String(region.chars)} |`,
    );
  }
  out(
    "",
    "正解文の状態: 「未入力」は、まだ誰も入力していません。「AIの下書き(未確認)」は、AIが書いた下書きが入っていて、人が原本と照らすまで正式な正解文として使えません。「入力済み(下書きの注記なし)」は、下書きの注記がなくなった状態です。",
    "",
    "種類は、コマンドで指定された値です(画像を見て決めたものではありません)。画像と違うときは、`--tags` を直してシートを作り直してください。",
    "",
    "## 2. 領域ごとの確認",
  );

  for (const region of input.regions) {
    const text = region.record.reference.text;
    const fence = fenceFor(text);
    out(
      "",
      `### 領域 ${region.id}(${String(region.page)}ページ)`,
      "",
      `- 画像: [${region.imageName}](${region.imageName})`,
      `- ページ内の位置(枠で示した全体図): [${region.pageImageName}](${region.pageImageName})`,
      `- 正解文のファイル: \`${folder}/ground-truth-${region.id}.txt\``,
      `- 状態: ${STATE_LABEL[region.state]}`,
      "",
      `![領域${region.id}](${region.imageName})`,
      "",
    );
    if (region.state === "EMPTY") {
      out("現在の正解文: (未入力)");
    } else {
      out(
        region.state === "AI_DRAFT"
          ? "現在の正解文(AIの下書き。原本と一致する保証はありません。1文字ずつ照らして直してください):"
          : "現在の正解文:",
        "",
        `${fence}text`,
        text,
        fence,
      );
    }
    out("", "確認箇所:");
    for (const item of checklistFor(region.tag)) {
      out(`- [ ] ${item}`);
    }
    out(
      region.state === "AI_DRAFT"
        ? "- [ ] 直し終えたら、ファイルの「AIによる文字起こしの候補…(未確認)」の注記の行(`#` で始まる行)を消す"
        : "- [ ] 入力を終えたら、保存する",
    );
  }

  const regionIds = input.regions.map((region) => region.id);
  const emptyIds = input.regions.filter((region) => region.state === "EMPTY").map((region) => region.id);
  const untaggedIds = input.regions.filter((region) => region.tag === undefined).map((region) => region.id);
  out(
    "",
    "## 3. 入力の手順(`ocr truth`)",
    "",
    "コマンドは、リポジトリの最上位のフォルダで実行します。",
    "",
    "1. 原本(紙面またはPDFの該当ページ)と、上の画像を開く。",
  );
  out(
    emptyIds.length === 0
      ? "2. 入力するファイルを用意する。ファイルがすでにあれば、`ocr truth` は何も変更しません。"
      : `2. まだ入力していない領域(${emptyIds.join("、")})は、入力用のファイルを作る。ファイルがすでにあれば、何も変更しません。`,
    "",
    "   ```powershell",
    ...regionIds.map((id) => `   npm.cmd run analysis -- ocr truth --file ${input.file} --region ${id}`),
    "   ```",
    "",
    `3. \`${folder}/ground-truth-<領域>.txt\` を開き、先頭の \`#\` の行より下に、画像を見て原本どおりに入力する。**OCRの結果(\`region-*-ocr.txt\` など)は、入力が終わるまで見ない。**`,
    "4. AIの下書きが入っている領域は、先に画像だけを見て自分で入力してから下書きと見比べると、下書きに引きずられにくくなります。直したら、下書きの注記の行を消す。注記が残っている間は、評価で「判定不能」になり、合格にはなりません。",
    "5. 保存する。",
    "",
    "## 4. 入力したあとの確認(数値だけが出る。外部には送らない)",
    "",
    "```powershell",
    `npm.cmd run analysis -- ocr compare --file ${input.file}`,
    `npm.cmd run ocr-vision -- eval --engines paddle,paddle-per-box,paddle-segmented --trial-file ${input.file} --tags ${input.tagsArgument}`,
    "```",
    "",
    "合格の基準は、どちらも F1 0.95 です。引き下げることはできません。1つの領域でも下回れば不合格です。",
    ...(untaggedIds.length === 0
      ? []
      : [
          "",
          `種類の指定がない領域(${untaggedIds.join("、")})は、画像を見て向きと種類を決め、\`--tags\` に \`<領域ID>=<horizontal|vertical>:<name-heading|policy-body|ruby>\` の形で加えてください。入力した領域に指定がないと、\`ocr-vision eval\` は \`TAG_MISSING\` で止まります。`,
        ]),
    "",
    "## 5. Bedrockへ送る前に(まだ送っていません)",
    "",
    "実際の選挙公報の画像は、次の両方がそろうまで、Bedrockには送れません。",
    "",
    "1. 利用条件の確認: Source Manifest の `usage.status` が `CONFIRMED` で、`sourceChecksum` が上の原本のSHA-256と同じであること。",
    "2. 人が書いた送信の承認: `data/real/ocr-vision/transmission-approvals.json` に、資料ID・版・SHA-256・モデルIDが一致する承認があること。",
    "",
    "そろったあとに、`ocr-vision eval ... --source <資料ID>` で、PaddleOCRと同じ領域・同じ正解文のまま比較します。呼び出し回数と費用の見積もりは、READMEの「選挙公報のOCR」の節にあります。承認を書き込むコードはありません。",
    "",
  );
  return lines.join("\n");
}

/** One picture of a page with a labelled frame around every region of that page. */
async function drawPageOverview(
  page: Uint8Array,
  regions: readonly Readonly<{ box: NormalizedBox; id: string }>[],
): Promise<Uint8Array> {
  const image = await loadImage(Buffer.from(page));
  const canvas = createCanvas(image.width, image.height);
  const context = canvas.getContext("2d");
  context.drawImage(image, 0, 0);
  context.lineWidth = Math.max(2, Math.round(image.width / 250));
  context.strokeStyle = "#dc2626";
  context.fillStyle = "#dc2626";
  context.font = `bold ${Math.max(16, Math.round(image.width / 30))}px sans-serif`;
  for (const region of regions) {
    const x = region.box.x0 * image.width;
    const y = region.box.y0 * image.height;
    context.strokeRect(x, y, (region.box.x1 - region.box.x0) * image.width, (region.box.y1 - region.box.y0) * image.height);
    context.fillText(region.id, x + 4, y + Math.max(18, Math.round(image.width / 30)));
  }
  return new Uint8Array(canvas.toBuffer("image/png"));
}

/**
 * Makes the sheet and the pictures of the default trial of one PDF below `<trial folder>/review-pack/`.
 * Existing files of the pack are replaced; the typed texts are only read.
 */
export async function buildReviewPack(
  input: Readonly<{
    file: string;
    operations?: AtomicFileOperationOverrides;
    rasterizer: PageRasterizer;
    tags: ReadonlyMap<string, RegionTag>;
    tagsArgument?: string;
    workspaceRoot: string;
  }>,
): Promise<Result<ReviewPackSummary, ReviewPackError>> {
  const trial = await readTrial({ file: input.file, workspaceRoot: input.workspaceRoot });
  if (!trial.ok) {
    return trial;
  }
  const { bytes, directory, dpi, regions, sha256 } = trial.value;

  const pictures = await input.rasterizer.rasterize(
    bytes,
    regions.map((region) => ({ dpi, page: region.page, region: region.box })),
  );
  const pages = [...new Set(regions.map((region) => region.page))].sort((left, right) => left - right);
  const overviews = await input.rasterizer.rasterize(
    bytes,
    pages.map((page) => ({ dpi: REVIEW_PAGE_DPI, page, region: FULL_PAGE })),
  );
  if (!pictures.ok || !overviews.ok) {
    return { ok: false, error: { code: "RENDER_FAILED" } };
  }

  const storage = createStoragePathConfig(input.workspaceRoot);
  const files: Array<{ bytes: Uint8Array; name: string }> = [];
  const reviewRegions: ReviewRegion[] = [];
  try {
    for (const [index, record] of regions.entries()) {
      const picture = pictures.value[index];
      if (picture === undefined) {
        return { ok: false, error: { code: "RENDER_FAILED" } };
      }
      const imageName = `region-${record.id}.png`;
      files.push({ bytes: picture.png, name: imageName });
      reviewRegions.push({
        chars: countChars(record.reference.text, "").referenceChars,
        id: record.id,
        imageName,
        imageSize: { height: picture.height, width: picture.width },
        page: record.page,
        pageImageName: `page-${String(record.page)}-regions.png`,
        record,
        state: reviewStateOf(record),
        tag: input.tags.get(record.id),
      });
    }
    for (const [index, page] of pages.entries()) {
      const overview = overviews.value[index];
      if (overview === undefined) {
        return { ok: false, error: { code: "RENDER_FAILED" } };
      }
      files.push({
        bytes: await drawPageOverview(
          overview.png,
          regions.filter((region) => region.page === page).map((region) => ({ box: region.box, id: region.id })),
        ),
        name: `page-${String(page)}-regions.png`,
      });
    }
  } catch {
    return { ok: false, error: { code: "RENDER_FAILED" } };
  }

  const tagsArgument =
    input.tagsArgument ?? "<領域ID>=<horizontal|vertical>:<name-heading|policy-body|ruby>,...(入力した領域すべてについて)";
  files.push({
    bytes: new TextEncoder().encode(
      renderReviewSheet({ directory, dpi, file: basename(input.file), regions: reviewRegions, sha256, tagsArgument }),
    ),
    name: REVIEW_SHEET_FILE,
  });

  try {
    await mkdir(storage.realDataRoot, { recursive: true });
    for (const file of files) {
      await atomicReplaceFile({
        allowedRoot: storage.realDataRoot,
        bytes: file.bytes,
        relativePath: `${directory}/${REVIEW_PACK_DIRECTORY}/${file.name}`,
        ...(input.operations === undefined ? {} : { operations: input.operations }),
      });
    }
  } catch {
    return { ok: false, error: { code: "WRITE_FAILED" } };
  }

  return {
    ok: true,
    value: {
      directory: `${directory}/${REVIEW_PACK_DIRECTORY}`,
      files: files.map((file) => file.name),
      regions: reviewRegions.map((region) => ({ chars: region.chars, id: region.id, page: region.page, state: region.state })),
    },
  };
}
