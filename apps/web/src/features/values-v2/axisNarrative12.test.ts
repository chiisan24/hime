import { describe, expect, it } from "vitest";
import { computeValueAxes, traceAxisAnswers } from "./axisAnalysis.js";
import { narrateAxis } from "./axisNarrative.js";
import { DILEMMA_SCALE, UI_VALUE_AXES } from "./demoDilemmas.js";
import { DEMO_DILEMMAS_12 } from "./demoDilemmas12.js";
import type { DilemmaAnswer, DilemmaAnswers, UiAxisEvidence, UiValueAxis } from "./uiTypes.js";

/*
 * 12問版（1つの軸に4問が関わる）での、軸ごとの分析文の確認。
 * 1軸の4問それぞれに「5段階の回答・スキップ・未回答」の7通りを当てはめた 7^4 = 2401 通りを、6軸すべてで調べる（全数）。
 */

const OPTIONS: readonly (DilemmaAnswer | undefined)[] = [...DILEMMA_SCALE.map((option) => option.code), "SKIPPED", undefined];
const FORBIDDEN = /中立|バランス|大切にしていない|重視していない|おすすめ|推薦|一致|適合|向いて|正しい|間違|優れ|劣る/u;
// 優先した内容を省かず具体的に述べるため、長さは140字までとする（実測の最大は137字）
const MAX_LENGTH = 140;
const MAX_SENTENCES = 3;
/** 何を優先したのか分からなくなる、曖昧な言い方 */
const VAGUE = /ほかの考え方|他の考え方|別の考え方|もう一方の考え方|ほかの価値観|その他の考え方|ほかのもの/u;
/** 分析文で、軸ごとに使う日常の言い方（axisNarrative.ts の AXIS_COPY と同じ） */
const PHRASES: Readonly<Record<string, string>> = {
  FAIRNESS: "公平な利用機会",
  STABILITY: "暮らしの安定",
  FUTURE: "地域の将来への投資",
  OPPORTUNITY: "学びや挑戦の機会",
  COMMUNITY: "住民や地元事業者のつながり",
  INFRASTRUCTURE: "地域の施設や設備の充実",
};

function questionsOf(axis: UiValueAxis) {
  return DEMO_DILEMMAS_12.filter(
    (question) => question.optionA.valueAxisId === axis.axisId || question.optionB.valueAxisId === axis.axisId,
  );
}

function answersOf(axis: UiValueAxis, index: number): DilemmaAnswers {
  const answers: Record<string, DilemmaAnswer> = {};
  let rest = index;
  for (const question of questionsOf(axis)) {
    const option = OPTIONS[rest % OPTIONS.length];
    rest = Math.floor(rest / OPTIONS.length);
    if (option !== undefined) {
      answers[question.questionId] = option;
    }
  }
  return answers;
}

function narrate(axis: UiValueAxis, answers: DilemmaAnswers) {
  const computed = computeValueAxes({ questions: DEMO_DILEMMAS_12, axes: UI_VALUE_AXES, answers });
  if (computed.status !== "ANALYZED") {
    throw new Error("unexpected status");
  }
  const value = computed.values.find((candidate) => candidate.axisId === axis.axisId);
  const links = traceAxisAnswers(DEMO_DILEMMAS_12, UI_VALUE_AXES, answers).find(
    (trace) => trace.axis.axisId === axis.axisId,
  )?.links;
  if (value === undefined || links === undefined) {
    throw new Error("missing axis");
  }
  return { value, narrative: narrateAxis({ axis, axes: UI_VALUE_AXES, value, links }) };
}

describe("axisNarrative（12問版。1軸に4問）", () => {
  it("どの軸も、4問がそろった全2401通りで、分析文が計算結果と矛盾せず、短く、禁止の言い方を含まない", () => {
    let checked = 0;
    for (const axis of UI_VALUE_AXES) {
      expect(questionsOf(axis)).toHaveLength(4);
      for (let index = 0; index < OPTIONS.length ** 4; index += 1) {
        const answers = answersOf(axis, index);
        const { value, narrative } = narrate(axis, answers);
        const context = `${axis.axisId} #${index} ${JSON.stringify(answers)}`;
        checked += 1;

        // 文の組み立て
        expect(narrative.segments.map((segment) => segment.text).join(""), context).toBe(narrative.detail);
        expect(narrative.detail.endsWith("。"), context).toBe(true);
        expect(narrative.detail.length, `${context} ${narrative.detail}`).toBeLessThanOrEqual(MAX_LENGTH);
        expect(narrative.detail.split("。").filter((part) => part.length > 0).length, context).toBeLessThanOrEqual(
          MAX_SENTENCES,
        );
        expect(narrative.detail, context).not.toMatch(FORBIDDEN);
        expect(narrative.rows, context).toHaveLength(4);
        expect(narrative.detail, context).not.toMatch(VAGUE);

        // 計算結果との整合
        if (value.state === "UNDETERMINED") {
          expect(narrative.kind, context).toBe("UNDETERMINED");
          expect(narrative.detail, context).toContain("分析できません");
          expect(narrative.rows.every((row) => !row.used), context).toBe(true);
          continue;
        }
        if (value.state !== "DETERMINED") {
          throw new Error(`unexpected state ${value.state}`);
        }
        expect(narrative.rows.filter((row) => row.used), context).toHaveLength(value.usableQuestions);
        expect(narrative.limited, context).toBe(value.usableQuestions === 1);
        if (narrative.limited) {
          expect(narrative.detail, context).toContain("1問だけ");
        }
        expectFaithful(axis, value.evidence, narrative.detail, context);
        const kinds = { 2: "STRONG_THIS", 1: "LEAN_THIS", [-1]: "LEAN_OTHER", [-2]: "STRONG_OTHER" } as const;
        if (value.level !== 0) {
          expect(narrative.kind, context).toBe(kinds[value.level]);
          expect(narrative.detail, context).toContain("優先しました");
          expect(narrative.offsetNote, context).toBeNull();
          continue;
        }
        // 傾き0は、3つに分ける。
        // - すべて「同程度」（BALANCED）
        // - 選んだ方向が分かれて打ち消し合った（OFFSET。どちらの側も選んだ回答がある）
        // - 片側を1問だけ「やや」選び、ほかは「同程度」で、丸めによって0になった（MOSTLY_BALANCED。方向は分かれていない）
        const contributions = value.state === "DETERMINED" ? usedContributions(axis, answers) : [];
        const towardThis = contributions.some((contribution) => contribution > 0);
        const towardOther = contributions.some((contribution) => contribution < 0);
        if (!towardThis && !towardOther) {
          expect(narrative.kind, context).toBe("BALANCED");
          expect(narrative.detail, context).toContain("同程度と回答");
          expect(narrative.detail, context).not.toContain("分かれています");
          expect(narrative.detail, context).not.toContain("傾きが0");
          expect(narrative.offsetNote, context).toBeNull();
        } else if (towardThis && towardOther) {
          expect(narrative.kind, context).toBe("OFFSET");
          expect(narrative.detail, context).toContain("分かれています");
          expect(narrative.offsetNote, context).toContain("0は、どちらも同程度と回答した、という意味ではありません");
        } else {
          expect(narrative.kind, context).toBe("MOSTLY_BALANCED");
          // 選んだのは「やや」1問だけで、ほかはすべて「同程度」。方向が分かれたとは書かず、理由を述べる
          expect(contributions.filter((contribution) => contribution !== 0)).toHaveLength(1);
          expect(Math.abs(contributions.find((contribution) => contribution !== 0) ?? 0)).toBe(1);
          expect(contributions.filter((contribution) => contribution === 0).length).toBeGreaterThanOrEqual(2);
          expect(narrative.detail, context).toContain("同程度と回答したため、傾きが0になりました。");
          expect(narrative.detail, context).not.toContain("分かれています");
          expect(narrative.offsetNote, context).toBeNull();
        }
      }
    }
    expect(checked).toBe(6 * 2401);
  });

  it("同じ入力からは、いつも同じ文になる", () => {
    const axis = UI_VALUE_AXES[0];
    if (axis === undefined) {
      throw new Error("no axis");
    }
    for (const index of [0, 1, 700, 1234, 2400]) {
      expect(narrate(axis, answersOf(axis, index)).narrative).toEqual(narrate(axis, answersOf(axis, index)).narrative);
    }
  });
});

/** 軸の4問のうち、答えがある質問の寄与（テストの期待値の計算用。axisAnalysis の evidence から取る） */
function usedContributions(axis: UiValueAxis, answers: DilemmaAnswers): readonly number[] {
  const computed = computeValueAxes({ questions: DEMO_DILEMMAS_12, axes: UI_VALUE_AXES, answers });
  if (computed.status !== "ANALYZED") {
    return [];
  }
  const result = computed.values.find((value) => value.axisId === axis.axisId);
  return (result?.evidence ?? []).flatMap((item) => (item.contribution === null ? [] : [item.contribution]));
}

/**
 * 分析文が、実際の回答と一致することを確かめる（回答していない内容を推測しない）。
 * - 優先したと述べた内容は、実際に優先した回答の内容と一致する（選んでいない内容を書かない・選んだ内容を省かない）。
 *   選んだものがすべて比べた相手の側のときだけ、この軸の言い方を、比べる対象として添える。
 * - 回答したテーマは文に出る。スキップ・未回答のテーマは文に出ない。
 * - 「強く」「やや」は、実際の回答の強さがあるときだけ出る（違う強さを、同じ強さに見せない）。
 * - 「一方、」は、この軸を優先した回答と、比べた相手を優先した回答の両方があるときだけ出る。
 */
function expectFaithful(axis: UiValueAxis, evidence: readonly UiAxisEvidence[], detail: string, context: string): void {
  const used = evidence.filter((item) => item.contribution !== null);
  const chosen = used.filter((item) => item.contribution !== 0);
  const positive = chosen.filter((item) => (item.contribution ?? 0) > 0);
  const negative = chosen.filter((item) => (item.contribution ?? 0) < 0);

  const expected = new Set<string>();
  if (positive.length > 0) {
    expected.add(PHRASES[axis.axisId] ?? "");
  }
  for (const item of negative) {
    expected.add(PHRASES[item.opposingAxisId] ?? "");
  }
  if (positive.length === 0 && negative.length > 0) {
    expected.add(PHRASES[axis.axisId] ?? "");
  }
  for (const [axisId, phrase] of Object.entries(PHRASES)) {
    expect(detail.includes(phrase), `${context} ${axisId} を述べているか`).toBe(expected.has(phrase));
  }

  const usedThemes = new Set(used.map((item) => item.themeLabel));
  // 選んだものがすべて比べた相手の側で、2つ以上あるときは、「今回の質問では、〜よりも、A、Bを優先しました」の形で、
  // 優先した内容だけを並べる（テーマごとの内訳は、同程度のテーマの文と、詳しい分析の行に出る）
  const comparisonFrame = positive.length === 0 && negative.length >= 2;
  const chosenThemes = new Set(chosen.map((item) => item.themeLabel));
  for (const item of evidence) {
    const mentioned = detail.includes(item.themeLabel);
    if (comparisonFrame && chosenThemes.has(item.themeLabel)) {
      continue;
    }
    if (usedThemes.has(item.themeLabel)) {
      expect(mentioned, `${context} 回答した ${item.themeLabel}`).toBe(true);
    } else {
      expect(mentioned, `${context} 回答していない ${item.themeLabel}`).toBe(false);
    }
  }

  expect(detail.includes("強く"), `${context} 強く`).toBe(chosen.some((item) => Math.abs(item.contribution ?? 0) === 2));
  expect(detail.includes("やや"), `${context} やや`).toBe(chosen.some((item) => Math.abs(item.contribution ?? 0) === 1));
  expect(detail.includes("同程度と回答"), `${context} 同程度`).toBe(used.some((item) => item.contribution === 0));
  expect(detail.includes("一方、"), `${context} 一方`).toBe(positive.length > 0 && negative.length > 0);
}

describe("axisNarrative（12問版。代表的な回答状態の文）", () => {
  const axisOf = (axisId: string): UiValueAxis => {
    const found = UI_VALUE_AXES.find((axis) => axis.axisId === axisId);
    if (found === undefined) {
      throw new Error(`no axis ${axisId}`);
    }
    return found;
  };
  const detailOf = (axisId: string, answers: DilemmaAnswers) => narrate(axisOf(axisId), answers).narrative.detail;

  it("この軸を優先した回答と、比べた相手を優先した回答は、「一方、」で文を分け、相手の内容を具体的に述べる", () => {
    // 公平性: 地域交通 +1、地域経済・雇用 −1（学びや挑戦の機会）、医療・福祉 −1（施設や設備の充実）、人口減少・地域活性化 +1
    const answers: DilemmaAnswers = {
      "demo-dilemma-transport": "A_LEAN",
      "demo-dilemma-economy-work": "B_LEAN",
      "demo-dilemma-healthcare": "A_LEAN",
      "demo-dilemma-population-activities": "B_LEAN",
    };
    expect(detailOf("FAIRNESS", answers)).toBe(
      "地域交通や人口減少・地域活性化では、公平な利用機会をやや優先しました。一方、地域経済・雇用では学びや挑戦の機会を、医療・福祉では地域の施設や設備の充実を、どちらもやや優先しました。質問によって選んだ方向が分かれています。",
    );
  });

  it("強さの違う回答は、同じ強さにまとめず、テーマごとに書き分ける（相殺されたときも）", () => {
    // 将来への投資: 教育・子育て +2、地域経済・雇用 +1、防災 −1（暮らしの安定）、人口減少・地域活性化 −2（学びや挑戦の機会）
    const answers: DilemmaAnswers = {
      "demo-dilemma-education-facilities": "B_STRONG",
      "demo-dilemma-economy": "A_LEAN",
      "demo-dilemma-disaster-budget": "B_LEAN",
      "demo-dilemma-population": "A_STRONG",
    };
    const narrative = narrate(axisOf("FUTURE"), answers).narrative;
    expect(narrative.kind).toBe("OFFSET");
    expect(narrative.detail).toBe(
      "教育・子育てでは、地域の将来への投資を強く、地域経済・雇用ではやや優先しました。一方、防災では暮らしの安定をやや、人口減少・地域活性化では学びや挑戦の機会を強く優先しました。質問によって選んだ方向が分かれています。",
    );
    expect(narrative.segments.filter((segment) => segment.strong).map((segment) => segment.text)).toEqual([
      "地域の将来への投資",
      "暮らしの安定",
      "学びや挑戦の機会",
    ]);
  });

  it("比べた相手だけを4問とも選んだときは、4つの内容を具体的に述べる（「ほかの考え方」にまとめない）", () => {
    const answers: DilemmaAnswers = {
      "demo-dilemma-transport": "B_STRONG",
      "demo-dilemma-economy-work": "B_LEAN",
      "demo-dilemma-healthcare": "A_STRONG",
      "demo-dilemma-population-activities": "A_LEAN",
    };
    const narrative = narrate(axisOf("FAIRNESS"), answers).narrative;
    expect(narrative.kind).toBe("STRONG_OTHER");
    expect(narrative.detail).toBe(
      "今回の質問では、公平な利用機会よりも、暮らしの安定を強く、学びや挑戦の機会をやや、地域の施設や設備の充実を強く、住民や地元事業者のつながりをやや優先しました。",
    );
  });

  it("一部をスキップしたときは、答えたテーマだけを述べ、強さの違いも残す", () => {
    const answers: DilemmaAnswers = {
      "demo-dilemma-education-facilities": "B_STRONG",
      "demo-dilemma-economy": "A_LEAN",
      "demo-dilemma-disaster-budget": "SKIPPED",
      "demo-dilemma-population": "SKIPPED",
    };
    expect(detailOf("FUTURE", answers)).toBe("教育・子育てでは、地域の将来への投資を強く、地域経済・雇用ではやや優先しました。");
  });

  it("同程度が混ざるときは、優先した文と別に述べる。すべて同程度のときは、打ち消しとは別の文になる", () => {
    const mixed: DilemmaAnswers = {
      "demo-dilemma-transport": "A_STRONG",
      "demo-dilemma-economy-work": "BALANCED",
      "demo-dilemma-healthcare": "A_LEAN",
      "demo-dilemma-population-activities": "BALANCED",
    };
    // 公平性: 地域交通 +2、医療・福祉 −1（施設や設備の充実）。同程度は地域経済・雇用と人口減少・地域活性化
    expect(detailOf("FAIRNESS", mixed)).toBe(
      "地域交通では、公平な利用機会を強く優先しました。一方、医療・福祉では、地域の施設や設備の充実をやや優先しました。地域経済・雇用や人口減少・地域活性化では、どちらの選択肢も同程度と回答しており、質問によって選んだ方向が分かれています。",
    );
    const balanced = Object.fromEntries(QUESTION_ID_LIST.map((id) => [id, "BALANCED" as const]));
    expect(detailOf("FAIRNESS", balanced)).toBe(
      "地域交通、地域経済・雇用、医療・福祉や人口減少・地域活性化では、どちらの選択肢も同程度と回答しました。",
    );
  });
});

const QUESTION_ID_LIST = DEMO_DILEMMAS_12.map((question) => question.questionId);

describe("axisNarrative（12問版。傾き0の3つの区別と、近い状態との境目）", () => {
  const axis = UI_VALUE_AXES.find((candidate) => candidate.axisId === "FAIRNESS");
  if (axis === undefined) {
    throw new Error("no axis");
  }
  /** 公平性の4問（地域交通A、地域経済・雇用A、医療・福祉B、人口減少・地域活性化B）への、寄与のとおりの回答を作る */
  const answersFor = (contributions: readonly (0 | 1 | -1 | 2 | -2)[]): DilemmaAnswers => {
    const ids = ["demo-dilemma-transport", "demo-dilemma-economy-work", "demo-dilemma-healthcare", "demo-dilemma-population-activities"] as const;
    const sides = ["A", "A", "B", "B"] as const;
    const codeOf: Record<string, DilemmaAnswer> = { "2": "A_STRONG", "1": "A_LEAN", "0": "BALANCED", "-1": "B_LEAN", "-2": "B_STRONG" };
    return Object.fromEntries(
      ids.map((id, index) => {
        const contribution = contributions[index] ?? 0;
        const signed = sides[index] === "A" ? contribution : -contribution;
        return [id, codeOf[String(signed)] as DilemmaAnswer];
      }),
    );
  };
  const narrativeFor = (contributions: readonly (0 | 1 | -1 | 2 | -2)[]) => narrate(axis, answersFor(contributions)).narrative;

  it("MOSTLY_BALANCED: 片側を「やや」1問だけ選び、ほかの3問が「同程度」だと、25点で水準0。方向が分かれたとは書かず、同程度で0になったと述べる", () => {
    const own = narrativeFor([1, 0, 0, 0]);
    expect(own.kind).toBe("MOSTLY_BALANCED");
    expect(own.detail).toBe(
      "地域交通では、公平な利用機会をやや優先しました。地域経済・雇用、医療・福祉や人口減少・地域活性化では、どちらの選択肢も同程度と回答したため、傾きが0になりました。",
    );
    expect(own.offsetNote).toBeNull();
    const other = narrativeFor([0, -1, 0, 0]);
    expect(other.kind).toBe("MOSTLY_BALANCED");
    expect(other.detail).toBe(
      "地域経済・雇用では、公平な利用機会よりも学びや挑戦の機会をやや優先しました。地域交通、医療・福祉や人口減少・地域活性化では、どちらの選択肢も同程度と回答したため、傾きが0になりました。",
    );
  });

  it("MOSTLY_BALANCED の境目: 3問に答えて1問がスキップのときも同じ（33点）。「強く」1問や、「やや」2問になると、0にならない", () => {
    const skipped = { ...answersFor([1, 0, 0, 0]), "demo-dilemma-population-activities": "SKIPPED" as const };
    const three = narrate(axis, skipped).narrative;
    expect(three.kind).toBe("MOSTLY_BALANCED");
    // 「強く」1問と同程度3問は 50 点で水準+1（0ではない）
    expect(narrativeFor([2, 0, 0, 0]).kind).toBe("LEAN_THIS");
    // 「やや」2問と同程度2問も 50 点で水準+1
    expect(narrativeFor([1, 1, 0, 0]).kind).toBe("LEAN_THIS");
    // 答えが1問だけのとき、「やや」は 100 点で水準+1（参考程度）
    const single = narrate(axis, { "demo-dilemma-transport": "A_LEAN" }).narrative;
    expect(single.kind).toBe("LEAN_THIS");
    expect(single.limited).toBe(true);
  });

  it("同程度（BALANCED）、打ち消し（OFFSET）、丸めによる0（MOSTLY_BALANCED）、回答不足、分析不能は、互いに区別される", () => {
    expect(narrativeFor([0, 0, 0, 0]).kind).toBe("BALANCED");
    expect(narrativeFor([2, -2, 0, 0]).kind).toBe("OFFSET");
    expect(narrativeFor([1, 0, 0, 0]).kind).toBe("MOSTLY_BALANCED");
    const limited = narrate(axis, { "demo-dilemma-transport": "BALANCED" }).narrative;
    expect(limited.kind).toBe("BALANCED");
    expect(limited.limited).toBe(true);
    expect(narrate(axis, {}).narrative.kind).toBe("UNDETERMINED");
    expect(narrate(axis, Object.fromEntries(QUESTION_ID_LIST.map((id) => [id, "SKIPPED" as const]))).narrative.kind).toBe("UNDETERMINED");
    // 5つの状態の文は、すべて異なる
    const texts = [
      narrativeFor([0, 0, 0, 0]).detail,
      narrativeFor([2, -2, 0, 0]).detail,
      narrativeFor([1, 0, 0, 0]).detail,
      limited.detail,
      narrate(axis, {}).narrative.detail,
    ];
    expect(new Set(texts).size).toBe(texts.length);
  });
});
