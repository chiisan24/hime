import { describe, expect, it } from "vitest";

import { analyzeValueAxes, contributionOf, traceAxisAnswers } from "./axisAnalysis.js";
import { narrateAxis, shortDescriptionOf } from "./axisNarrative.js";
import type { AxisNarrative } from "./axisNarrative.js";
import { DEMO_DILEMMAS, UI_VALUE_AXES } from "./demoDilemmas.js";
import type { DilemmaAnswer, DilemmaAnswers, UiAxisDisplayValue } from "./uiTypes.js";

/*
 * 軸ごとの分析文（結果画面の「6つの考え方」のカード）の確認。
 * 計算（axisAnalysis.ts）は変えず、その結果と回答の内訳から、利用者向けの自然な日本語の文を作る。
 * カードには、何を優先したかを日常の言葉で述べる1〜2文を出し、要点は太字にする。
 * 強さを含む内訳は、テーマごとの行（rows）にして、折りたたみの「詳しい分析」に出す。
 */

type Key = "AS" | "AL" | "BA" | "BL" | "BS" | "SK" | "NO";
const CODES: Readonly<Record<Key, DilemmaAnswer | undefined>> = {
  AS: "A_STRONG",
  AL: "A_LEAN",
  BA: "BALANCED",
  BL: "B_LEAN",
  BS: "B_STRONG",
  SK: "SKIPPED",
  NO: undefined,
};
const ALL_KEYS: readonly Key[] = ["AS", "AL", "BA", "BL", "BS", "SK", "NO"];

/** 分析文の中での、各軸の日常の言い方（検査のための控え。実装の値と一致することを確かめる） */
const PHRASES: Readonly<Record<string, string>> = {
  FAIRNESS: "公平な利用機会",
  STABILITY: "暮らしの安定",
  FUTURE: "地域の将来への投資",
  OPPORTUNITY: "学びや挑戦の機会",
  COMMUNITY: "住民や地元事業者のつながり",
  INFRASTRUCTURE: "地域の施設や設備の充実",
};

/** DEMO_DILEMMAS の順（地域交通、教育・子育て、地域経済・雇用、医療・福祉、防災、人口減少・地域活性化）に答える */
function answersOf(plan: readonly Key[]): DilemmaAnswers {
  const answers: Record<string, DilemmaAnswer> = {};
  plan.forEach((key, index) => {
    const code = CODES[key];
    const question = DEMO_DILEMMAS[index];
    if (code !== undefined && question !== undefined) {
      answers[question.questionId] = code;
    }
  });
  return answers;
}

function narrativesOf(answers: DilemmaAnswers): ReadonlyMap<string, AxisNarrative> {
  const analysis = analyzeValueAxes({ questions: DEMO_DILEMMAS, axes: UI_VALUE_AXES, answers });
  if (analysis.status !== "ANALYZED") {
    throw new Error("the demo answers must be analyzable");
  }
  const traces = traceAxisAnswers(DEMO_DILEMMAS, UI_VALUE_AXES, answers);
  return new Map(
    traces.map(({ axis, links }) => [
      axis.axisId,
      narrateAxis({ axis, axes: UI_VALUE_AXES, value: analysis.values.find((v) => v.axisId === axis.axisId), links }),
    ]),
  );
}

function narrativeOf(plan: readonly Key[], axisId: string): AxisNarrative {
  const narrative = narrativesOf(answersOf(plan)).get(axisId);
  if (narrative === undefined) {
    throw new Error(`missing axis ${axisId}`);
  }
  return narrative;
}

const strongParts = (narrative: AxisNarrative) => narrative.segments.filter((segment) => segment.strong).map((segment) => segment.text);

// 質問の位置: 0 地域交通(公平性A/暮らしの安定B)、1 教育・子育て(暮らしの安定A/個人の可能性B)、
// 2 地域経済・雇用(将来への投資A/地域のつながりB)、3 医療・福祉(公共基盤A/公平性B)、
// 4 防災(地域のつながりA/公共基盤B)、5 人口減少・地域活性化(個人の可能性A/将来への投資B)

describe("5段階の回答に応じた分析文", () => {
  it("同じものを強く優先した回答が続いたときは、そのテーマをまとめて、日常の言葉で述べる（専門的な名前を使わない）", () => {
    // 個人の可能性は、教育・子育てでB（個人の可能性）を強く、人口減少・地域活性化でA（個人の可能性）を強く
    const narrative = narrativeOf(["NO", "BS", "NO", "NO", "NO", "AS"], "OPPORTUNITY");
    expect(narrative.kind).toBe("STRONG_THIS");
    expect(narrative.detail).toBe("教育・子育てや人口減少・地域活性化では、学びや挑戦の機会を強く優先しました。");
    expect(strongParts(narrative)).toEqual(["学びや挑戦の機会"]);
    expect(narrative.detail).not.toContain("個人の可能性");
    expect(narrative.rows).toEqual([
      { theme: "教育・子育て", text: "「暮らしの安定」より「個人の可能性」を強く選んだ", used: true },
      { theme: "人口減少・地域活性化", text: "「将来への投資」より「個人の可能性」を強く選んだ", used: true },
    ]);
    expect(narrative.limited).toBe(false);
    expect(narrative.offsetNote).toBeNull();
  });

  it("やや優先した回答のときは、「やや優先」と述べる", () => {
    const narrative = narrativeOf(["AL", "NO", "NO", "BL", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("LEAN_THIS");
    expect(narrative.detail).toBe("地域交通や医療・福祉では、公平な利用機会をやや優先しました。");
    expect(narrative.rows.map((row) => row.text)).toEqual([
      "「暮らしの安定」より「公平性」をやや選んだ",
      "「公共基盤の充実」より「公平性」をやや選んだ",
    ]);
  });

  it("強さの違う回答が同じものを優先したときは、同じ強さに見せず、テーマごとに強さを書き分ける", () => {
    // 公平性: 地域交通A強（+2）、医療・福祉B弱（+1）
    const narrative = narrativeOf(["AS", "NO", "NO", "BL", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("STRONG_THIS");
    expect(narrative.detail).toBe("地域交通では、公平な利用機会を強く、医療・福祉ではやや優先しました。");
    expect(strongParts(narrative)).toEqual(["公平な利用機会"]);
    expect(narrative.rows.map((row) => row.text)).toEqual([
      "「暮らしの安定」より「公平性」を強く選んだ",
      "「公共基盤の充実」より「公平性」をやや選んだ",
    ]);
  });

  it("比べた相手を選んだときは、「〜よりも」で、この価値観と、実際に優先したものを述べる", () => {
    // 公平性は、地域交通でB（暮らしの安定）をやや、医療・福祉でA（公共基盤の充実）をやや選んだ
    const narrative = narrativeOf(["BL", "NO", "NO", "AL", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("LEAN_OTHER");
    expect(narrative.detail).toBe("今回の質問では、公平な利用機会よりも、暮らしの安定と地域の施設や設備の充実をやや優先しました。");
    expect(strongParts(narrative)).toEqual(["暮らしの安定と地域の施設や設備の充実"]);
    expect(narrative.rows.map((row) => row.text)).toEqual([
      "「公平性」より「暮らしの安定」をやや選んだ",
      "「公平性」より「公共基盤の充実」をやや選んだ",
    ]);
  });

  it("比べた相手を強く選んだときは、「強く優先」と述べる", () => {
    const narrative = narrativeOf(["BS", "NO", "NO", "AS", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("STRONG_OTHER");
    expect(narrative.detail).toBe("今回の質問では、公平な利用機会よりも、暮らしの安定と地域の施設や設備の充実を強く優先しました。");
  });
});

describe("傾きが0のときの区別", () => {
  it("使った回答がすべて「同程度」のときは、「同程度と回答」と述べ、中立やバランスとは書かない", () => {
    const narrative = narrativeOf(["BA", "BA", "BA", "BA", "BA", "BA"], "FAIRNESS");
    expect(narrative.kind).toBe("BALANCED");
    expect(narrative.detail).toBe("地域交通や医療・福祉では、どちらの選択肢も同程度と回答しました。");
    expect(strongParts(narrative)).toEqual(["同程度と回答"]);
    expect(narrative.rows.map((row) => row.text)).toEqual([
      "「暮らしの安定」と「公平性」を同程度とした",
      "「公共基盤の充実」と「公平性」を同程度とした",
    ]);
    expect(narrative.offsetNote).toBeNull();
  });

  it("質問によって選んだ方向が分かれたときは、選んだものをテーマごとに述べ、「同程度」とは書かない", () => {
    // 全問A: 公平性は、地域交通で公平性を（+2）、医療・福祉で公共基盤の充実を（公平性は −2）選んだ
    const narrative = narrativeOf(["AS", "AS", "AS", "AS", "AS", "AS"], "FAIRNESS");
    expect(narrative.kind).toBe("OFFSET");
    expect(narrative.detail).toBe(
      "地域交通では、公平な利用機会を強く優先しました。一方、医療・福祉では、地域の施設や設備の充実を強く優先しました。質問によって選んだ方向が分かれています。",
    );
    expect(strongParts(narrative)).toEqual(["公平な利用機会", "地域の施設や設備の充実"]);
    expect(narrative.detail).not.toMatch(/同程度|打ち消し/u);
    // 打ち消し合う仕組みは、折りたたみの詳しい分析に出す
    expect(narrative.offsetNote).toContain("差し引くと傾きが0になりました");
    expect(narrative.offsetNote).toContain("どちらも同程度と回答した、という意味ではありません");
  });

  it("利用者の例: 教育では学びや挑戦の機会を、人口減少への対策では将来への投資を優先した", () => {
    const narrative = narrativeOf(["NO", "BS", "NO", "NO", "NO", "BS"], "OPPORTUNITY");
    expect(narrative.kind).toBe("OFFSET");
    expect(narrative.detail).toBe(
      "教育・子育てでは、学びや挑戦の機会を強く優先しました。一方、人口減少・地域活性化では、地域の将来への投資を強く優先しました。質問によって選んだ方向が分かれています。",
    );
  });

  it("全問A、全問Bのどちらでも、6軸すべてで、各テーマで優先したものを述べる", () => {
    for (const key of ["AS", "BS", "AL", "BL"] as const) {
      const map = narrativesOf(answersOf([key, key, key, key, key, key]));
      expect([...map.values()].map((narrative) => narrative.kind)).toEqual(Array.from({ length: 6 }, () => "OFFSET"));
      for (const narrative of map.values()) {
        expect(narrative.detail).toMatch(/では、.+を(強く|やや)優先しました。一方、.+では、.+を(強く|やや)優先しました。質問によって選んだ方向が分かれています。$/u);
      }
    }
  });

  it("「同程度」の回答と、優先した回答が混ざるときは、両方の事実を、別の文で述べる", () => {
    // 将来への投資: 地域経済・雇用で同程度（0）、人口減少・地域活性化で将来への投資を強く（+2）→ やや重視
    const narrative = narrativeOf(["NO", "NO", "BA", "NO", "NO", "BS"], "FUTURE");
    expect(narrative.kind).toBe("LEAN_THIS");
    expect(narrative.detail).toBe(
      "人口減少・地域活性化では、地域の将来への投資を強く優先しました。地域経済・雇用では、どちらの選択肢も同程度と回答しました。",
    );
    // 内訳は、質問の提示順のテーマごとの行
    expect(narrative.rows.map((row) => row.theme)).toEqual(["地域経済・雇用", "人口減少・地域活性化"]);
  });
});

describe("回答不足、分析不能、未出題", () => {
  it("使った質問が1問だけのときは、その1問だけに基づく参考程度の結果であることを述べる", () => {
    const narrative = narrativeOf(["AS", "SK", "NO", "NO", "NO", "NO"], "FAIRNESS");
    expect(narrative.limited).toBe(true);
    expect(narrative.detail).toBe(
      "地域交通では、公平な利用機会を強く優先しました。この結果は、地域交通の1問だけに基づくため、参考程度です。",
    );
    expect(strongParts(narrative)).toEqual(["公平な利用機会", "1問だけ"]);
    expect(narrative.detail).not.toContain("傾向");
    // 使わなかった質問は、詳しい分析の行に、計算に入れていないことを示す
    expect(narrative.rows).toEqual([
      { theme: "地域交通", text: "「暮らしの安定」より「公平性」を強く選んだ", used: true },
      { theme: "医療・福祉", text: "未回答のため、計算に入れていません", used: false },
    ]);
  });

  it("1問だけで、比べた相手を選んだときは、何と比べたかを述べる", () => {
    const narrative = narrativeOf(["BS", "NO", "NO", "NO", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("STRONG_OTHER");
    expect(narrative.detail).toBe(
      "地域交通では、公平な利用機会よりも暮らしの安定を強く優先しました。この結果は、地域交通の1問だけに基づくため、参考程度です。",
    );
  });

  it("1問だけで、その回答が「同程度」のときも、参考程度であることを述べる", () => {
    const narrative = narrativeOf(["BA", "NO", "NO", "SK", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("BALANCED");
    expect(narrative.limited).toBe(true);
    expect(narrative.detail).toBe(
      "地域交通では、どちらの選択肢も同程度と回答しました。この結果は、地域交通の1問だけに基づくため、参考程度です。",
    );
    expect(narrative.rows[1]).toEqual({ theme: "医療・福祉", text: "スキップしたため、計算に入れていません", used: false });
  });

  it("2問ともスキップしたときは、スキップした質問を理由として、分析できないと述べる", () => {
    const narrative = narrativeOf(["SK", "NO", "NO", "SK", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("UNDETERMINED");
    expect(narrative.detail).toBe("地域交通や医療・福祉の質問をスキップしたため、分析できません。");
    expect(strongParts(narrative)).toEqual(["分析できません"]);
    expect(narrative.rows.every((row) => !row.used)).toBe(true);
  });

  it("2問とも未回答のときは、未回答の質問を理由として述べる", () => {
    const narrative = narrativeOf(["NO", "NO", "NO", "NO", "NO", "NO"], "FAIRNESS");
    expect(narrative.detail).toBe("地域交通や医療・福祉の質問が未回答のため、分析できません。");
  });

  it("スキップと未回答が混ざるときは、それぞれを区別して述べる", () => {
    const narrative = narrativeOf(["SK", "NO", "NO", "NO", "NO", "NO"], "FAIRNESS");
    expect(narrative.detail).toBe("地域交通の質問をスキップし、医療・福祉の質問が未回答のため、分析できません。");
  });

  it("この診断に質問がない軸は、質問がないと述べる", () => {
    const [axis] = UI_VALUE_AXES;
    if (axis === undefined) {
      throw new Error("axes missing");
    }
    const narrative = narrateAxis({ axis, axes: UI_VALUE_AXES, value: { axisId: axis.axisId, state: "NOT_ASKED" }, links: [] });
    expect(narrative.kind).toBe("NOT_ASKED");
    expect(narrative.detail).toBe("この診断には、この価値観の質問がありません。");
    expect(strongParts(narrative)).toEqual(["質問がありません"]);
  });

  it("計算の結果と回答の内訳が食い違うとき（差し替えた分析など）は、内訳を推測せず、詳しい分析へ案内する", () => {
    const [axis] = UI_VALUE_AXES;
    if (axis === undefined) {
      throw new Error("axes missing");
    }
    const answers = answersOf(["AS", "NO", "NO", "BL", "NO", "NO"]);
    const links = traceAxisAnswers(DEMO_DILEMMAS, UI_VALUE_AXES, answers).find((trace) => trace.axis.axisId === axis.axisId)?.links ?? [];
    // 回答からは公平性は +2 だが、差し替えた分析は −1 を返した
    const value: UiAxisDisplayValue = { axisId: axis.axisId, state: "DETERMINED", level: -1, usableQuestions: 2 };
    const narrative = narrateAxis({ axis, axes: UI_VALUE_AXES, value, links });
    expect(narrative.detail).toBe("回答の内訳は、「詳しい分析」で確かめられます。");
    // 傾き0でも、内訳を確かめられないときは、選び方が分かれたとも同程度とも書かない
    const zero = narrateAxis({ axis, axes: UI_VALUE_AXES, value: { ...value, level: 0 }, links });
    expect(zero.kind).toBe("ZERO_UNVERIFIED");
    expect(zero.detail).toBe("回答の内訳は、「詳しい分析」で確かめられます。");
    expect(zero.offsetNote).toBeNull();
  });
});

describe("すべての回答の組み合わせでの性質", () => {
  // 1つの軸は2つの質問に現れる。その2問に、5段階・スキップ・未回答の7通りずつ（49通り）を、軸ごとにすべて確かめる
  const FORBIDDEN = /中立|バランス|優れ|劣|大切にしていない|性格|思想|一致|ランキング|おすすめ/u;
  // 専門的な名前（軸の名前）が、そのまま説明に出ていないこと。ただし、日常の言い方の一部になっている名前は除く
  const TECHNICAL_NAMES = ["公平性", "個人の可能性", "地域のつながり", "公共基盤の充実"];

  type Item = { theme: string; opposingId: string; contribution: number };

  function enumerateAxis(axisIndex: number) {
    const axis = UI_VALUE_AXES[axisIndex];
    if (axis === undefined) {
      throw new Error("axis missing");
    }
    const positions = DEMO_DILEMMAS.flatMap((question, index) =>
      question.optionA.valueAxisId === axis.axisId || question.optionB.valueAxisId === axis.axisId ? [index] : [],
    );
    const cases: { plan: readonly Key[]; narrative: AxisNarrative; axisId: string; items: Item[]; skippedThemes: string[]; level: number | null }[] = [];
    for (const first of ALL_KEYS) {
      for (const second of ALL_KEYS) {
        const plan: Key[] = ["NO", "NO", "NO", "NO", "NO", "NO"];
        plan[positions[0] ?? 0] = first;
        plan[positions[1] ?? 0] = second;
        const answers = answersOf(plan);
        const analysis = analyzeValueAxes({ questions: DEMO_DILEMMAS, axes: UI_VALUE_AXES, answers });
        if (analysis.status !== "ANALYZED") {
          throw new Error("not analyzed");
        }
        const value = analysis.values.find((v) => v.axisId === axis.axisId);
        const links = traceAxisAnswers(DEMO_DILEMMAS, UI_VALUE_AXES, answers).find((t) => t.axis.axisId === axis.axisId)?.links ?? [];
        const narrative = narrateAxis({ axis, axes: UI_VALUE_AXES, value, links });
        const items: Item[] = links.flatMap((link) => {
          const c = contributionOf(link.answer, link.side);
          if (c === null) {
            return [];
          }
          const opposing = link.side === "A" ? link.question.optionB : link.question.optionA;
          return [{ theme: link.question.themeLabel, opposingId: opposing.valueAxisId, contribution: c }];
        });
        cases.push({
          plan,
          narrative,
          axisId: axis.axisId,
          items,
          skippedThemes: links.filter((link) => contributionOf(link.answer, link.side) === null).map((link) => link.question.themeLabel),
          level: value?.state === "DETERMINED" ? value.level : null,
        });
      }
    }
    return cases;
  }

  it.each(UI_VALUE_AXES.map((axis, index) => ({ label: axis.label, index })))(
    "$label: 49通りの回答すべてで、計算結果と分析文が矛盾せず、決まった性質を満たす",
    ({ index }) => {
      const cases = enumerateAxis(index);
      const again = enumerateAxis(index);
      expect(cases).toHaveLength(49);
      for (const [position, item] of cases.entries()) {
        const { narrative, items, level, axisId, skippedThemes } = item;
        const used = items.length;
        const sum = items.reduce((total, entry) => total + entry.contribution, 0);
        const where = JSON.stringify(item.plan);
        const text = [narrative.detail, narrative.offsetNote ?? "", ...narrative.rows.map((row) => row.text)].join("");

        // 同じ回答からは、同じ文になる。太字の指定を除いた文字列は、detail と一致する
        expect(narrative, where).toEqual(again[position]?.narrative);
        expect(narrative.segments.map((segment) => segment.text).join(""), where).toBe(narrative.detail);
        // 断定や、価値の優劣、人格・思想の推測、推薦に当たる語を使わない
        expect(text, where).not.toMatch(FORBIDDEN);
        // 説明は3文まで（この軸を優先した文、「一方、」で始まる比べた相手を優先した文、同程度または方向が分かれた旨の文）。
        // 専門的な名前（「」つきの名前も）を、そのまま出さない
        expect((narrative.detail.match(/。/gu) ?? []).length, where).toBeLessThanOrEqual(3);
        expect(narrative.detail, where).not.toContain("「");
        for (const name of TECHNICAL_NAMES) {
          expect(narrative.detail, `${where} ${name}`).not.toContain(name);
        }
        // 同じ言い方を、繰り返さない
        for (const phrase of Object.values(PHRASES)) {
          expect((narrative.detail.match(new RegExp(phrase, "gu")) ?? []).length, `${where} ${phrase}`).toBeLessThanOrEqual(1);
        }
        // 回答の内訳の行は、質問ごとに1行。計算に使った回答だけが used
        expect(narrative.rows, where).toHaveLength(2);
        expect(narrative.rows.filter((row) => row.used), where).toHaveLength(used);
        for (const row of narrative.rows.filter((entry) => !entry.used)) {
          expect(row.text, where).toMatch(/^(スキップしたため|未回答のため)、計算に入れていません$/u);
        }

        if (used === 0) {
          expect(level, where).toBeNull();
          expect(narrative.kind, where).toBe("UNDETERMINED");
          expect(narrative.detail, where).toMatch(/(スキップ|未回答).*分析できません。$/u);
          expect(narrative.segments.filter((segment) => segment.strong).map((segment) => segment.text), where).toEqual(["分析できません"]);
          continue;
        }
        // 傾きの向きは、回答の合計の向きと一致する
        const direction = ["STRONG_THIS", "LEAN_THIS"].includes(narrative.kind) ? 1 : ["STRONG_OTHER", "LEAN_OTHER"].includes(narrative.kind) ? -1 : 0;
        expect(Math.sign(sum), where).toBe(direction);
        expect(narrative.kind === "BALANCED" || narrative.kind === "OFFSET", where).toBe(sum === 0);
        // 傾き0は、「同程度」だけのときと、選び方が分かれたときを分ける
        if (sum === 0) {
          const allZero = items.every((entry) => entry.contribution === 0);
          expect(narrative.kind, where).toBe(allZero ? "BALANCED" : "OFFSET");
          expect(narrative.offsetNote === null, where).toBe(allZero);
          expect(narrative.detail.includes("同程度"), where).toBe(allZero);
          expect(narrative.detail.includes("方向が分かれています"), where).toBe(!allZero);
        } else {
          expect(narrative.offsetNote, where).toBeNull();
        }
        // 実際の回答と文が一致する: 優先したものは文に出て、「同程度」の回答は「同程度」と述べる
        for (const entry of items) {
          if (entry.contribution > 0) {
            expect(narrative.detail, `${where} ${entry.theme}`).toContain(PHRASES[axisId] ?? "");
          } else if (entry.contribution < 0) {
            expect(narrative.detail, `${where} ${entry.theme}`).toContain(PHRASES[entry.opposingId] ?? "");
          } else {
            expect(narrative.detail, `${where} ${entry.theme}`).toContain("同程度");
          }
        }
        // 1問だけの結果は、その1問だけに基づく参考程度であることを述べる
        expect(narrative.limited, where).toBe(used === 1);
        expect(narrative.detail.includes("1問だけに基づくため、参考程度です"), where).toBe(used === 1);
        // 回答のないテーマは、説明に出さない（推測しない）
        for (const theme of skippedThemes) {
          expect(narrative.detail, `${where} ${theme}`).not.toContain(theme);
        }
      }
    },
  );

  it("説明は、3文までで、長くても140字以内（不自然に削らず、読める長さにとどめる）", () => {
    let longest = 0;
    for (let index = 0; index < UI_VALUE_AXES.length; index += 1) {
      for (const { narrative } of enumerateAxis(index)) {
        longest = Math.max(longest, narrative.detail.length);
      }
    }
    expect(longest).toBeLessThanOrEqual(140);
  });
});

describe("考え方の短い説明", () => {
  it("6つの軸すべてに、正式な定義と別の、短い説明がある（正式な定義は変えない）", () => {
    for (const axis of UI_VALUE_AXES) {
      const short = shortDescriptionOf(axis);
      expect(short.length, axis.axisId).toBeGreaterThan(0);
      expect(short.length, axis.axisId).toBeLessThanOrEqual(axis.definition.length);
      expect(short, axis.axisId).not.toContain("考え方");
    }
    expect(UI_VALUE_AXES.map((axis) => axis.definition)).toEqual([
      "住む場所や事情にかかわらず、同じようにサービスを受けられることを大切にする考え方",
      "今の暮らしや負担の見通しが立つことを大切にする考え方",
      "すぐに成果が出なくても、先の世代や地域の将来のために取り組むことを大切にする考え方",
      "一人ひとりが学んだり挑戦したりする機会が広がることを大切にする考え方",
      "住民どうしや地元の事業者の結びつきで、地域を支えることを大切にする考え方",
      "施設・設備・拠点など、形のある共通の基盤を整えることを大切にする考え方",
    ]);
  });

  it("登録にない軸は、正式な定義をそのまま説明に使う", () => {
    expect(shortDescriptionOf({ axisId: "FAIRNESS", label: "公平性", definition: "x" })).not.toBe("x");
    expect(shortDescriptionOf({ axisId: "OTHER" as never, label: "仮の軸", definition: "仮の定義" })).toBe("仮の定義");
  });
});

describe("1つの軸の質問が、同じテーマに2問以上あるとき（12問の下書きなど）", () => {
  // 公平性が出る2問（0 地域交通、3 医療・福祉）を、どちらも地域交通の質問にした写し。計算は質問のテーマを使わない
  const SAME_THEME = DEMO_DILEMMAS.map((question, index) =>
    index === 3 ? { ...question, themeId: "TRANSPORT" as const, themeLabel: "地域交通" } : question,
  );

  function narrateSameTheme(plan: readonly Key[], axisId: string): AxisNarrative {
    const answers: Record<string, DilemmaAnswer> = {};
    plan.forEach((key, index) => {
      const code = CODES[key];
      const question = SAME_THEME[index];
      if (code !== undefined && question !== undefined) {
        answers[question.questionId] = code;
      }
    });
    const analysis = analyzeValueAxes({ questions: SAME_THEME, axes: UI_VALUE_AXES, answers });
    if (analysis.status !== "ANALYZED") {
      throw new Error("the copied questions must be analyzable");
    }
    const trace = traceAxisAnswers(SAME_THEME, UI_VALUE_AXES, answers).find((item) => item.axis.axisId === axisId);
    if (trace === undefined) {
      throw new Error(`missing axis ${axisId}`);
    }
    return narrateAxis({
      axis: trace.axis,
      axes: UI_VALUE_AXES,
      value: analysis.values.find((value) => value.axisId === axisId),
      links: trace.links,
    });
  }

  it("同じものを優先した2問は、テーマ名を1回だけ挙げる（内訳の行は、質問ごとに2行のまま）", () => {
    const narrative = narrateSameTheme(["AS", "NO", "NO", "BS", "NO", "NO"], "FAIRNESS");
    expect(narrative.kind).toBe("STRONG_THIS");
    expect(narrative.detail).toBe("地域交通では、公平な利用機会を強く優先しました。");
    expect(narrative.rows.map((row) => row.theme)).toEqual(["地域交通", "地域交通"]);
  });

  it("2問とも「同程度」のときも、テーマ名を1回だけ挙げる", () => {
    expect(narrateSameTheme(["BA", "NO", "NO", "BA", "NO", "NO"], "FAIRNESS").detail).toBe(
      "地域交通では、どちらの選択肢も同程度と回答しました。",
    );
  });

  it("2問ともスキップしたとき、2問とも未回答のときも、理由のテーマ名を1回だけ挙げる", () => {
    expect(narrateSameTheme(["SK", "NO", "NO", "SK", "NO", "NO"], "FAIRNESS").detail).toBe(
      "地域交通の質問をスキップしたため、分析できません。",
    );
    expect(narrateSameTheme(["NO", "NO", "NO", "NO", "NO", "NO"], "FAIRNESS").detail).toBe(
      "地域交通の質問が未回答のため、分析できません。",
    );
  });
});

describe("1つの軸の質問が3問以上あるとき（12問の下書きなど）の傾き0", () => {
  // 公平性が出る質問を3問にした写し: 0 地域交通（公平性A）、3 医療・福祉（公平性B）に、0 の写しの防災の質問（公平性A）を足す
  const [transport] = DEMO_DILEMMAS;
  if (transport === undefined) {
    throw new Error("the demo questions are missing");
  }
  const THREE = [
    ...DEMO_DILEMMAS,
    { ...transport, questionId: "copy-disaster-fairness", themeId: "DISASTER_PREVENTION" as const, themeLabel: "防災" },
  ];

  function narrateThree(first: Key, fourth: Key, added: Key): AxisNarrative {
    const answers: Record<string, DilemmaAnswer> = {};
    for (const [index, key] of [
      [0, first],
      [3, fourth],
      [6, added],
    ] as const) {
      const code = CODES[key];
      const question = THREE[index];
      if (code !== undefined && question !== undefined) {
        answers[question.questionId] = code;
      }
    }
    const analysis = analyzeValueAxes({ questions: THREE, axes: UI_VALUE_AXES, answers });
    if (analysis.status !== "ANALYZED") {
      throw new Error("the copied questions must be analyzable");
    }
    const trace = traceAxisAnswers(THREE, UI_VALUE_AXES, answers).find((item) => item.axis.axisId === "FAIRNESS");
    if (trace === undefined) {
      throw new Error("missing axis FAIRNESS");
    }
    const value = analysis.values.find((item) => item.axisId === "FAIRNESS");
    expect(value).toMatchObject({ state: "DETERMINED", level: 0, usableQuestions: 3 });
    return narrateAxis({ axis: trace.axis, axes: UI_VALUE_AXES, value, links: trace.links });
  }

  it("片側をやや選んだ1問のほかが「同程度」で傾き0になったときは、選んだ方向が分かれたとは書かず、同程度の回答で0になったと述べる", () => {
    // +1、0、0（3問）→ 0。2問の軸なら、+1、0 は +1 になり、この形は起きない
    const narrative = narrateThree("AL", "BA", "BA");
    expect(narrative.kind).toBe("MOSTLY_BALANCED");
    expect(narrative.detail).toBe(
      "地域交通では、公平な利用機会をやや優先しました。医療・福祉や防災では、どちらの選択肢も同程度と回答したため、傾きが0になりました。",
    );
    expect(narrative.detail).not.toContain("方向が分かれています");
    expect(narrative.offsetNote).toBeNull();
    // 比べた相手の側をやや選んだときも同じ
    const other = narrateThree("BL", "BA", "BA");
    expect(other.kind).toBe("MOSTLY_BALANCED");
    expect(other.detail).toBe(
      "地域交通では、公平な利用機会よりも暮らしの安定をやや優先しました。医療・福祉や防災では、どちらの選択肢も同程度と回答したため、傾きが0になりました。",
    );
  });

  it("両方の側を選んで傾き0になったときは、これまでどおり、選んだ方向が分かれたと述べる", () => {
    // +2、−1、0 → 合計 +1（3問）→ 0
    const narrative = narrateThree("AS", "AL", "BA");
    expect(narrative.kind).toBe("OFFSET");
    expect(narrative.detail).toContain("質問によって選んだ方向が分かれています。");
    expect(narrative.offsetNote).not.toBeNull();
  });
});
