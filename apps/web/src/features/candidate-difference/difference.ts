import type { TradeoffCode } from "../values/contractTypes.js";
import type { DilemmaAnswers, UiDilemmaQuestion } from "../values-v2/uiTypes.js";

/*
 * 地域価値観診断の回答と、候補者の立場（デモ用の架空の設定）との「類似点」の計算
 * （2026-12-11。最初の版は「相違点」の割合で、同じ日に利用者の指示で類似点に変えた。ファイル名はそのまま）。
 * - 比べるのは、利用者が5段階で答え、候補者の立場もある質問だけ。スキップ・未回答・候補者の記載なしは数えない
 *   （0や「同程度」として扱わない）。
 * - 1問の近さは、4 − 5段階の位置の差（同じ段階で4、反対の端で0）。類似点の割合は、近さの合計を
 *   「比べた質問の数×4」で割った百分率で、整数に四捨五入する。100% は比べたすべての質問で同じ段階、
 *   0% はすべてで反対の端を選んだことを表す。
 * - 候補者ごとに別々に計算する。ほかの候補者の値や並び順に左右されない。順位、最も近い候補者、推奨は作らない。
 */

/** 候補者の立場。診断の5段階と、記載なし */
export type StanceCode = TradeoffCode | "NOT_STATED";

/** 5段階の位置（A側を正にする。uiTypes.ts の UiSignedAnswer と同じ向き） */
const POSITION: Readonly<Record<TradeoffCode, number>> = {
  A_STRONG: 2,
  A_LEAN: 1,
  BALANCED: 0,
  B_LEAN: -1,
  B_STRONG: -2,
};

/** 2つの最も遠い位置の差（A_STRONG と B_STRONG）。1問の近さの最大値でもある */
const MAX_GAP = 4;

/**
 * 1問での、あなたと候補者の関係。
 * - SAME        : 同じ段階
 * - SAME_SIDE   : 同じ側（A側どうし、B側どうし）で、強さが違う
 * - ONE_BALANCED: どちらか一方だけが「同程度」
 * - OPPOSITE    : 一方がA側、もう一方がB側（考え方が逆）
 */
export type DifferenceRelation = "SAME" | "SAME_SIDE" | "ONE_BALANCED" | "OPPOSITE";

export type DifferenceItem = Readonly<{
  question: UiDilemmaQuestion;
  user: TradeoffCode;
  candidate: TradeoffCode;
  /** 5段階の位置の差（0〜4） */
  gap: number;
  relation: DifferenceRelation;
}>;

export type CandidateComparison = Readonly<{
  /** 類似点の割合（0〜100の整数）。比べられる質問がないときは null */
  similarityPercent: number | null;
  /** 比べた質問（質問の並び順） */
  items: readonly DifferenceItem[];
  /** 数えなかった質問の数 */
  excluded: Readonly<{ userSkipped: number; userUnanswered: number; candidateNotStated: number }>;
}>;

function isTradeoffCode(value: unknown): value is TradeoffCode {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(POSITION, value);
}

export function relationOf(user: TradeoffCode, candidate: TradeoffCode): DifferenceRelation {
  const product = POSITION[user] * POSITION[candidate];
  if (user === candidate) {
    return "SAME";
  }
  if (product > 0) {
    return "SAME_SIDE";
  }
  return product < 0 ? "OPPOSITE" : "ONE_BALANCED";
}

/** 「考え方が近かった場面」に数える関係（同じ段階か、同じ側） */
export function isNearRelation(relation: DifferenceRelation): boolean {
  return relation === "SAME" || relation === "SAME_SIDE";
}

/** 1人の候補者との類似点。questions の並び順で比べる */
export function compareWithCandidate(
  questions: readonly UiDilemmaQuestion[],
  answers: DilemmaAnswers,
  stances: Readonly<Record<string, StanceCode>>,
): CandidateComparison {
  const items: DifferenceItem[] = [];
  let userSkipped = 0;
  let userUnanswered = 0;
  let candidateNotStated = 0;
  for (const question of questions) {
    const user = answers[question.questionId];
    const candidate = stances[question.questionId];
    if (user === "SKIPPED") {
      userSkipped += 1;
    } else if (!isTradeoffCode(user)) {
      userUnanswered += 1;
    } else if (!isTradeoffCode(candidate)) {
      candidateNotStated += 1;
    } else {
      items.push({
        question,
        user,
        candidate,
        gap: Math.abs(POSITION[user] - POSITION[candidate]),
        relation: relationOf(user, candidate),
      });
    }
  }
  const closeness = items.reduce((sum, item) => sum + (MAX_GAP - item.gap), 0);
  return {
    similarityPercent: items.length === 0 ? null : Math.round((closeness * 100) / (items.length * MAX_GAP)),
    items,
    excluded: { userSkipped, userUnanswered, candidateNotStated },
  };
}
