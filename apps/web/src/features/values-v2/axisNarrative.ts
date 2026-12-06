import { axisLevelOf, contributionOf, roundAxisScore } from "./axisAnalysis.js";
import type { UiAxisDisplayValue, UiAxisTraceLink, UiValueAxis } from "./uiTypes.js";

/*
 * 結果画面の「6つの考え方」のカードに出す、軸ごとの分析文（利用者向けの言葉）。
 *
 * - 計算はしない。軸の水準（level）と、使った質問の数は、既存の計算（axisAnalysis.ts）の結果をそのまま使う。
 *   水準に至った回答の内訳（どのテーマで、何と比べて、どちらをどのくらい選んだか）は、回答そのものから文にする。
 * - 固定の文章を出すのではなく、実際の回答（質問のテーマ、比べた相手の考え方、選んだ強さ）から文を組み立てる。
 *   同じ回答からは、いつも同じ文になる（AIによる生成や、乱数は使わない）。
 * - カードには、何を優先したかを日常の言葉で述べる1〜2文（detail）を出す。優先した内容などの要点は太字（segments）にする。
 *   考え方の専門的な名前（公平性など）は、カードの見出しにあるので、文の中では繰り返さず、日常の言い方（公平な利用機会など）にする。
 *   強さ（強く・やや）の違いと、打ち消し合いの仕組みは、折りたたみの「詳しい分析」の行（rows、offsetNote）に出す。
 * - 傾き0は「中立」「バランスがよい」とは書かない。使った回答がすべて「同程度」の場合と、
 *   質問によって選んだ方向が分かれて打ち消し合った場合を、回答の内訳から区別する。
 * - 使った質問が1問だけの結果は、その1問だけに基づく結果であることと、参考程度であることを述べる。
 * - 反対側を選んだことは、その質問で、比べた相手を選んだという事実だけを述べる（大切にしていない、とは書かない）。
 * - 軸の短い説明と、日常の言い方は、画面に出す表現の案（人の承認前）。正式な定義（UiValueAxis.definition）は変えない。
 */

type AxisCopy = Readonly<{
  /** カードに出す、考え方の意味の短い説明。正式な定義（definition）の意味を変えない */
  description: string;
  /** 分析文の中で「何を優先したか」を述べる日常の言い方（名詞句。「〜を優先しました」につながる） */
  phrase: string;
}>;

const AXIS_COPY: ReadonlyMap<string, AxisCopy> = new Map([
  ["FAIRNESS", { description: "誰もが公平にサービスを利用できること", phrase: "公平な利用機会" }],
  ["STABILITY", { description: "今の暮らしや負担の見通しが立つこと", phrase: "暮らしの安定" }],
  [
    "FUTURE",
    {
      description: "成果がすぐに出なくても、次の世代や地域の将来のために取り組むこと",
      phrase: "地域の将来への投資",
    },
  ],
  ["OPPORTUNITY", { description: "一人ひとりの学びや挑戦の機会", phrase: "学びや挑戦の機会" }],
  [
    "COMMUNITY",
    {
      description: "住民どうしや地元事業者の結びつきで、地域を支えること",
      phrase: "住民や地元事業者のつながり",
    },
  ],
  [
    "INFRASTRUCTURE",
    {
      description: "施設・設備・拠点など、地域の共通の基盤を整えること",
      phrase: "地域の施設や設備の充実",
    },
  ],
]);

/** カードに出す、考え方の意味の短い説明。定義が登録にない軸（下書きなど）は、正式な定義をそのまま使う */
export function shortDescriptionOf(axis: UiValueAxis): string {
  return AXIS_COPY.get(axis.axisId)?.description ?? axis.definition;
}

/** 分析文の状態。画面の属性と、テストでの区別に使う */
export type AxisNarrativeKind =
  | "STRONG_THIS" // この軸を強く重視した
  | "LEAN_THIS" // この軸をやや重視した
  | "BALANCED" // 使った回答がすべて「同程度」
  | "OFFSET" // 質問によって選び方が分かれ、打ち消し合って傾きが0（回答の内訳で確かめられたときだけ）
  /**
   * 傾きは0だが、選び方は分かれていない。片側を選んだ回答のほかは「同程度」で、あわせると0になった（例: +1, 0, 0）。
   * 1つの軸に3問以上あるとき（12問の下書きなど）だけ起きる。2問以下の軸では、片側だけを選ぶと必ず ±1 以上になる
   */
  | "MOSTLY_BALANCED"
  | "ZERO_UNVERIFIED" // 傾きは0だが、内訳を確かめられない（差し替えた分析など）
  | "LEAN_OTHER" // 比べた相手の考え方をやや重視した
  | "STRONG_OTHER" // 比べた相手の考え方を強く重視した
  | "UNDETERMINED" // 回答がなく、分析できない（スキップ・未回答）
  | "NOT_ASKED"; // この診断に、この軸の質問がない

/** 文の一部。strong が true の部分は、太字で出す（優先した内容など、要点） */
export type NarrativeSegment = Readonly<{ text: string; strong: boolean }>;

/** 折りたたみの「詳しい分析」に出す、テーマごとの1行 */
export type AxisBreakdownRow = Readonly<{
  theme: string;
  text: string;
  /** 計算に使った回答か（スキップと未回答は false） */
  used: boolean;
}>;

export type AxisNarrative = Readonly<{
  kind: AxisNarrativeKind;
  /** 回答に基づく分析文（1〜2文）。太字の指定を除いた文字列（テストと読み上げの確認用） */
  detail: string;
  /** 分析文を、太字の指定つきで分けたもの。segments の text をつなげると detail になる */
  segments: readonly NarrativeSegment[];
  /** 回答の内訳。テーマごとの短い行（強さも含む）。スキップと未回答の質問も、使っていないことを示して入れる */
  rows: readonly AxisBreakdownRow[];
  /** 選び方が分かれて打ち消し合ったときの、仕組みの説明（それ以外は null） */
  offsetNote: string | null;
  /** 使った質問が1問だけの結果（回答不足）。分析文に、その1問だけに基づく参考程度の結果であることを述べている */
  limited: boolean;
}>;

type NarrativeInput = Readonly<{
  axis: UiValueAxis;
  /** 比べた相手の軸の名前と言い方を引くための、すべての軸 */
  axes: readonly UiValueAxis[];
  /** 既存の計算の結果。なければ、分析できない軸として扱う */
  value: UiAxisDisplayValue | undefined;
  /** この軸が現れる質問と、その質問への回答（traceAxisAnswers の結果） */
  links: readonly UiAxisTraceLink[];
}>;

type UsedAnswer = Readonly<{
  theme: string;
  /** 比べた相手の軸 */
  opposingId: string;
  opposing: string;
  contribution: -2 | -1 | 0 | 1 | 2;
}>;

const quote = (name: string) => `「${name}」`;
const plain = (text: string): NarrativeSegment => ({ text, strong: false });
const strong = (text: string): NarrativeSegment => ({ text, strong: true });

/** テーマ名を並べる（「地域交通や医療・福祉」「A、BやC」） */
function joinThemes(themes: readonly string[]): string {
  if (themes.length <= 1) {
    return themes.join("");
  }
  const last = themes[themes.length - 1] ?? "";
  return `${themes.slice(0, -1).join("、")}や${last}`;
}

/** 言い方を並べる（「AとB」「A、B、C」） */
function joinPhrases(phrases: readonly string[]): string {
  return phrases.length === 2 ? `${phrases[0]}と${phrases[1]}` : phrases.join("、");
}

/** 重なりを除く（出てきた順を保つ）。同じテーマの質問が2問以上ある軸（12問の下書きなど）で、テーマ名を1回だけ挙げるために使う */
function unique(names: readonly string[]): readonly string[] {
  return names.filter((name, index) => names.indexOf(name) === index);
}

/** 折りたたみの1行。比べた相手と、選んだ強さを名前で述べる */
function rowTextOf(label: string, used: UsedAnswer): string {
  const self = quote(label);
  const other = quote(used.opposing);
  const c = used.contribution;
  if (c === 0) {
    return `${other}と${self}を同程度とした`;
  }
  const strength = Math.abs(c) === 2 ? "強く" : "やや";
  return c > 0 ? `${other}より${self}を${strength}選んだ` : `${self}より${other}を${strength}選んだ`;
}

const strengthOf = (item: UsedAnswer): "強く" | "やや" => (Math.abs(item.contribution) === 2 ? "強く" : "やや");

/** 同じ強さなら「強く」「やや」、違うなら null */
function commonStrength(items: readonly UsedAnswer[]): "強く" | "やや" | null {
  const first = items[0];
  if (first === undefined) {
    return null;
  }
  return items.every((item) => strengthOf(item) === strengthOf(first)) ? strengthOf(first) : null;
}

/** 優先した内容（言い方）ごとにまとめた回答。同じものを優先したテーマは、1つにまとめる */
type PriorityGroup = Readonly<{ phrase: string; items: readonly UsedAnswer[] }>;

/** テーマ名を、重ねずに並べる（同じテーマの質問が2問以上あっても、テーマ名は1回だけ挙げる） */
const joinThemesOf = (items: readonly UsedAnswer[]) => joinThemes(unique(items.map((item) => item.theme)));

/**
 * 優先した内容ひとつ分の文の部品（「地域交通では公平な利用機会を強く」）。優先した内容は太字にする。
 * - 強さがそろっているときは、「強く」「やや」を付ける（省略するときは omitAdverb）。
 * - 強さが違うときは、強さの違いを消さずに、「Xでは〜を強く、Yではやや」と書き分ける（同じ強さに見せない）。
 */
function priorityPart(group: PriorityGroup, comma: boolean, omitAdverb: boolean): readonly NarrativeSegment[] {
  const lead = comma ? "、" : "";
  const strength = commonStrength(group.items);
  if (strength !== null) {
    return [plain(`${joinThemesOf(group.items)}では${lead}`), strong(group.phrase), plain(`を${omitAdverb ? "" : strength}`)];
  }
  // 強さが違うとき: テーマごとの強さ（同じテーマの2問で強さが違うときは「強くとやや」）を調べ、強さごとにテーマをまとめる
  const strengthOfTheme = (theme: string): string => {
    const set = new Set(group.items.filter((item) => item.theme === theme).map(strengthOf));
    return set.size > 1 ? "強くとやや" : (set.values().next().value ?? "やや");
  };
  const themes = unique(group.items.map((item) => item.theme));
  const order = ["強く", "やや", "強くとやや"];
  const labels = [...unique(themes.map(strengthOfTheme))].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const out: NarrativeSegment[] = [];
  labels.forEach((label, index) => {
    const names = joinThemes(themes.filter((theme) => strengthOfTheme(theme) === label));
    if (index === 0) {
      out.push(plain(`${names}では${lead}`), strong(group.phrase), plain(`を${label}`));
    } else {
      out.push(plain(`、${names}では${label}`));
    }
  });
  return out;
}

/**
 * 優先した内容の文（1文）。prefix は文頭に付ける語（「一方、」など）。
 * - 内容が1つなら「Xでは、〜を強く優先しました。」。
 * - 2つ以上なら、内容ごとに「Xでは〜を強く、Yでは〜をやや優先しました。」。強さが全部同じなら「どちらも／いずれも強く」にまとめる。
 */
function prioritySentence(groups: readonly PriorityGroup[], prefix: string): readonly NarrativeSegment[] {
  const out: NarrativeSegment[] = prefix === "" ? [] : [plain(prefix)];
  const [only] = groups;
  if (groups.length === 1 && only !== undefined) {
    out.push(...priorityPart(only, true, false), plain("優先しました。"));
    return out;
  }
  const strengths = groups.map((group) => commonStrength(group.items));
  const shared = strengths.every((strength) => strength !== null && strength === strengths[0]) ? (strengths[0] ?? null) : null;
  groups.forEach((group, index) => {
    out.push(...priorityPart(group, false, shared !== null), plain(index < groups.length - 1 ? "、" : ""));
  });
  const sharedText = shared === null ? "" : `、${groups.length === 2 ? "どちらも" : "いずれも"}${shared}`;
  out.push(plain(`${sharedText}優先しました。`));
  return out;
}

/**
 * 分析文。実際に回答したテーマと、優先した内容を、日常の言葉で具体的に述べる。内容を省いたり、ぼかしたりしない。
 * - 同じものを優先したテーマは1つにまとめ、言い方を繰り返さない。
 * - この軸を優先した回答と、比べた相手の考え方を優先した回答は、文を分け、後の文を「一方、」で始める。
 * - 選んだものがすべて、比べた相手の側のときは、「〇〇よりも、△△を優先しました。」の形にする。
 * - 強さ（強く・やや）が違う回答は、同じ強さにまとめず、書き分ける。
 * - 「同程度」の回答は、優先した回答と別の文にする。
 */
function sentencesOf(
  phraseOf: (axisId: string) => string,
  selfPhrase: string,
  used: readonly UsedAnswer[],
  kind: AxisNarrativeKind,
): readonly NarrativeSegment[] {
  const chosen = used.filter((item) => item.contribution !== 0);
  const same = used.filter((item) => item.contribution === 0);
  const out: NarrativeSegment[] = [];

  if (chosen.length === 0) {
    // すべて「同程度」
    out.push(plain(`${joinThemesOf(same)}では、どちらの選択肢も`), strong("同程度と回答"), plain("しました。"));
    return out;
  }

  // 優先した内容ごとにまとめる。この軸を優先した回答と、比べた相手を優先した回答を分ける
  const ownItems = chosen.filter((item) => item.contribution > 0);
  const own: PriorityGroup | undefined = ownItems.length > 0 ? { phrase: selfPhrase, items: ownItems } : undefined;
  const others: { phrase: string; items: UsedAnswer[] }[] = [];
  for (const item of chosen.filter((candidate) => candidate.contribution < 0)) {
    const phrase = phraseOf(item.opposingId);
    const group = others.find((candidate) => candidate.phrase === phrase);
    if (group === undefined) {
      others.push({ phrase, items: [item] });
    } else {
      group.items.push(item);
    }
  }

  const otherStrengths = others.map((group) => commonStrength(group.items));
  const first = others[0];
  if (own === undefined && otherStrengths.every((strength) => strength !== null) && first !== undefined) {
    // 選んだものがすべて、比べた相手の側。何と比べたかが分かるよう、この価値観の言い方を「〜よりも」で添える
    const lead = chosen.length === 1 ? `${first.items[0]?.theme ?? ""}では、${selfPhrase}よりも` : `今回の質問では、${selfPhrase}よりも、`;
    const shared = otherStrengths.every((strength) => strength === otherStrengths[0]) ? (otherStrengths[0] ?? null) : null;
    out.push(plain(lead));
    if (shared !== null) {
      out.push(strong(joinPhrases(others.map((group) => group.phrase))), plain(`を${shared}優先しました。`));
    } else {
      others.forEach((group, index) => {
        out.push(strong(group.phrase), plain(`を${otherStrengths[index] ?? ""}${index < others.length - 1 ? "、" : "優先しました。"}`));
      });
    }
  } else {
    if (own !== undefined) {
      out.push(...prioritySentence([own], ""));
    }
    if (others.length > 0) {
      out.push(...prioritySentence(others, own === undefined ? "" : "一方、"));
    }
  }

  const prioritySentences = (own === undefined ? 0 : 1) + (others.length > 0 ? 1 : 0);
  const sameText = `${joinThemesOf(same)}では、どちらの選択肢も`;
  if (same.length > 0 && kind === "OFFSET" && prioritySentences >= 2) {
    // 文が4つになるときは、「同程度」と、選んだ方向が分かれていることを、1文にまとめる
    out.push(plain(sameText), strong("同程度と回答"), plain("しており、質問によって選んだ方向が分かれています。"));
    return out;
  }
  if (same.length > 0) {
    // MOSTLY_BALANCED は、選び方は分かれていないが、「同程度」の回答とあわせると傾きが0になったとき。理由を同じ文で述べる
    out.push(
      plain(sameText),
      strong("同程度と回答"),
      plain(kind === "MOSTLY_BALANCED" ? "したため、傾きが0になりました。" : "しました。"),
    );
  }
  if (kind === "OFFSET") {
    out.push(plain("質問によって選んだ方向が分かれています。"));
  }
  return out;
}

const BREAKDOWN_FALLBACK = "回答の内訳は、「詳しい分析」で確かめられます。";
const OFFSET_NOTE =
  "質問によって選んだ考え方が分かれ、強さを差し引くと傾きが0になりました。0は、どちらも同程度と回答した、という意味ではありません。";

const textOf = (segments: readonly NarrativeSegment[]) => segments.map((segment) => segment.text).join("");

/**
 * 軸1つの分析文を作る。
 * 水準（level）は既存の計算の結果を使う。説明の文は、回答から組み立てた水準が、計算の結果と一致するときだけ出す
 * （差し替えた分析の関数などで食い違うときは、内訳を推測せず、「詳しい分析」への案内にとどめる）。
 */
export function narrateAxis({ axis, axes, value, links }: NarrativeInput): AxisNarrative {
  const label = axis.label;
  const labelOf = (axisId: string) => axes.find((candidate) => candidate.axisId === axisId)?.label ?? axisId;
  const phraseOf = (axisId: string) => AXIS_COPY.get(axisId)?.phrase ?? labelOf(axisId);
  const selfPhrase = phraseOf(axis.axisId);

  const result = (kind: AxisNarrativeKind, segments: readonly NarrativeSegment[], rows: readonly AxisBreakdownRow[], limited: boolean, offsetNote: string | null = null): AxisNarrative => ({
    kind,
    detail: textOf(segments),
    segments,
    rows,
    offsetNote,
    limited,
  });

  if (value?.state === "NOT_ASKED") {
    return result("NOT_ASKED", [plain("この診断には、この価値観の"), strong("質問がありません"), plain("。")], [], false);
  }

  // 計算に使った回答（スキップと未回答は含まない）と、テーマごとの行
  const used: UsedAnswer[] = [];
  const rows: AxisBreakdownRow[] = links.map((link) => {
    const theme = link.question.themeLabel;
    const contribution = contributionOf(link.answer, link.side);
    if (contribution === null) {
      return {
        theme,
        text: link.answer === "SKIPPED" ? "スキップしたため、計算に入れていません" : "未回答のため、計算に入れていません",
        used: false,
      };
    }
    const opposingOption = link.side === "A" ? link.question.optionB : link.question.optionA;
    const item: UsedAnswer = {
      theme,
      opposingId: opposingOption.valueAxisId,
      opposing: labelOf(opposingOption.valueAxisId),
      contribution,
    };
    used.push(item);
    return { theme, text: rowTextOf(label, item), used: true };
  });

  if (value === undefined || value.state === "UNDETERMINED") {
    const skipped = unique(links.filter((link) => link.answer === "SKIPPED").map((link) => link.question.themeLabel));
    const unanswered = unique(links.filter((link) => link.answer === undefined).map((link) => link.question.themeLabel));
    const skippedText = `${joinThemes(skipped)}の質問をスキップ`;
    const unansweredText = `${joinThemes(unanswered)}の質問が未回答`;
    const reason =
      skipped.length > 0 && unanswered.length > 0
        ? `${skippedText}し、${unansweredText}のため、`
        : skipped.length > 0
          ? `${skippedText}したため、`
          : unanswered.length > 0
            ? `${unansweredText}のため、`
            : "この価値観が出てくる質問に回答がないため、";
    return result("UNDETERMINED", [plain(reason), strong("分析できません"), plain("。")], rows, false);
  }

  const sum = used.reduce((total, item) => total + item.contribution, 0);
  const rebuiltLevel = used.length > 0 ? axisLevelOf(roundAxisScore(sum, used.length)) : null;
  const consistent = rebuiltLevel === value.level && used.length === value.usableQuestions;
  const limited = value.usableQuestions === 1;

  let kind: AxisNarrativeKind;
  if (value.level === 2) {
    kind = "STRONG_THIS";
  } else if (value.level === 1) {
    kind = "LEAN_THIS";
  } else if (value.level === -1) {
    kind = "LEAN_OTHER";
  } else if (value.level === -2) {
    kind = "STRONG_OTHER";
  } else if (!consistent) {
    // 傾きは0だが、内訳を確かめられないときは、選び方が分かれたとも同程度とも書かない
    kind = "ZERO_UNVERIFIED";
  } else {
    // 傾き0。「中立」とは書かず、回答の内訳で、「同程度」だけのとき、選び方が分かれたとき、
    // 片側をやや選んだ1問のほかは「同程度」だったとき（1つの軸に3問以上あるときだけ）を区別する
    const towardThis = used.some((item) => item.contribution > 0);
    const towardOther = used.some((item) => item.contribution < 0);
    kind = !towardThis && !towardOther ? "BALANCED" : towardThis && towardOther ? "OFFSET" : "MOSTLY_BALANCED";
  }

  if (!consistent) {
    return result(kind, [plain(BREAKDOWN_FALLBACK)], rows, limited);
  }

  const sentences = [...sentencesOf(phraseOf, selfPhrase, used, kind)];
  const only = used[0];
  if (limited && only !== undefined) {
    sentences.push(plain(`この結果は、${only.theme}の`), strong("1問だけ"), plain("に基づくため、参考程度です。"));
  }
  return result(kind, sentences, rows, limited, kind === "OFFSET" ? OFFSET_NOTE : null);
}
