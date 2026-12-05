import { DEFAULT_MIN_GROUP_SIZE, SURVEY_AGE_BANDS, SURVEY_GENDERS } from "./surveyContract.js";
import type { SurveyAnswer, SurveyRecord } from "./surveyContract.js";

/*
 * 【試作】地域の傾向調査の集計（行政に渡す表の見本）。純粋な関数で、同じ記録からいつも同じ表を作る（記録の順にもよらない）。
 *
 * 規則（案。決定待ち）:
 * 1. 全体の人数が最小の人数（k。初期値10）より少ないときは、何も出さない。
 * 2. 年代別と性別の表を、別々に出す。年代と性別の組み合わせの表は、今は出さない（人数の条件と方法を決めてから。記録の5）。
 * 3. 人数が k より少ない区分は出さない（一次秘匿）。
 * 4. 出さない区分の人数の合計が k より少ないときは、出す区分のうち人数の少ないものから順に、合計が k 以上になるまで出さない
 *    （二次秘匿）。全体から出した区分を引くと、出さない区分の合計が分かるため。
 *    この結果、出さない区分は0か2つ以上で、その合計は k 以上になる（集計の表から計算で分かるのは、出した区分と、出さない区分の合計だけ）。
 * 5. 割合は、各区分の人数に対する整数の百分率（最大剰余法で、合計を100にする）。回答の5段階は、A寄り（強く・やや）、同程度、
 *    B寄り（やや・強く）、回答なし（スキップと未回答）の4つにまとめる。
 * 6. 1件ずつの記録は出さない。
 */

export type SurveyBin = "A" | "BALANCED" | "B" | "NONE";

export const SURVEY_BINS: readonly Readonly<{ bin: SurveyBin; label: string }>[] = [
  { bin: "A", label: "Aを重視" },
  { bin: "BALANCED", label: "同程度" },
  { bin: "B", label: "Bを重視" },
  { bin: "NONE", label: "回答なし" },
];

/** 4つの区分の割合（整数の百分率。合計100） */
export type SurveyShares = Readonly<Record<SurveyBin, number>>;

export type SurveyGroupSummary =
  | Readonly<{ code: string; label: string; status: "PUBLISHED"; n: number; shares: Readonly<Record<string, SurveyShares>> }>
  | Readonly<{ code: string; label: string; status: "SUPPRESSED" }>
  | Readonly<{ code: string; label: string; status: "EMPTY" }>;

export type SurveyBreakdown = Readonly<{
  dimension: "AGE" | "GENDER";
  groups: readonly SurveyGroupSummary[];
  /** 出さない区分の人数の合計（出さない区分がないときは null）。全体から出した区分を引けば分かる数なので、表にも書く */
  suppressedTotal: number | null;
}>;

export type SurveyReport =
  | Readonly<{ status: "TOO_FEW"; minGroupSize: number }>
  | Readonly<{
      status: "PUBLISHED";
      minGroupSize: number;
      n: number;
      questionIds: readonly string[];
      overall: Readonly<Record<string, SurveyShares>>;
      byAge: SurveyBreakdown;
      byGender: SurveyBreakdown;
    }>;

export type SurveyAggregateOptions = Readonly<{
  /** この質問セットの記録だけを集計する（違う質問への回答を混ぜない） */
  questionSetId: string;
  questionIds: readonly string[];
  minGroupSize?: number;
}>;

export function binOf(answer: SurveyAnswer | undefined): SurveyBin {
  switch (answer) {
    case "A_STRONG":
    case "A_LEAN":
      return "A";
    case "BALANCED":
      return "BALANCED";
    case "B_LEAN":
    case "B_STRONG":
      return "B";
    default:
      return "NONE";
  }
}

/** 人数から整数の百分率を作る。最大剰余法で合計を100にする（端数が同じときは区分の並び順） */
export function sharesOf(counts: Readonly<Record<SurveyBin, number>>, n: number): SurveyShares {
  const raw = SURVEY_BINS.map(({ bin }) => ({ bin, value: (counts[bin] * 100) / n }));
  const result: Record<SurveyBin, number> = { A: 0, BALANCED: 0, B: 0, NONE: 0 };
  let assigned = 0;
  for (const { bin, value } of raw) {
    result[bin] = Math.floor(value);
    assigned += result[bin];
  }
  const order = raw
    .map(({ bin, value }, index) => ({ bin, fraction: value - Math.floor(value), index }))
    .sort((left, right) => right.fraction - left.fraction || left.index - right.index);
  for (const { bin } of order.slice(0, 100 - assigned)) {
    result[bin] += 1;
  }
  return result;
}

function sharesByQuestion(records: readonly SurveyRecord[], questionIds: readonly string[]): Record<string, SurveyShares> {
  const shares: Record<string, SurveyShares> = {};
  for (const questionId of questionIds) {
    const counts: Record<SurveyBin, number> = { A: 0, BALANCED: 0, B: 0, NONE: 0 };
    for (const record of records) {
      counts[binOf(record.answers[questionId])] += 1;
    }
    shares[questionId] = sharesOf(counts, records.length);
  }
  return shares;
}

/**
 * 出さない区分を決める（規則の3と4）。groups は表示の順。
 * 返す集合は、空か、2つ以上の区分で人数の合計が minGroupSize 以上（全体が minGroupSize 以上のとき）。
 */
export function suppressedGroupsOf(
  groups: readonly Readonly<{ code: string; n: number }>[],
  minGroupSize: number,
): ReadonlySet<string> {
  const suppressed = new Set(groups.filter((group) => group.n > 0 && group.n < minGroupSize).map((group) => group.code));
  const totalOf = () => groups.filter((group) => suppressed.has(group.code)).reduce((sum, group) => sum + group.n, 0);
  while (suppressed.size > 0 && totalOf() < minGroupSize) {
    const next = groups
      .map((group, index) => ({ ...group, index }))
      .filter((group) => group.n > 0 && !suppressed.has(group.code))
      .sort((left, right) => left.n - right.n || left.index - right.index)[0];
    if (next === undefined) {
      break;
    }
    suppressed.add(next.code);
  }
  return suppressed;
}

function breakdownOf(
  dimension: "AGE" | "GENDER",
  records: readonly SurveyRecord[],
  questionIds: readonly string[],
  minGroupSize: number,
): SurveyBreakdown {
  const definitions: readonly Readonly<{ code: string; label: string }>[] = dimension === "AGE" ? SURVEY_AGE_BANDS : SURVEY_GENDERS;
  const members = definitions.map((definition) => ({
    ...definition,
    records: records.filter((record) => (dimension === "AGE" ? record.ageBand : record.gender) === definition.code),
  }));
  const suppressed = suppressedGroupsOf(
    members.map((member) => ({ code: member.code, n: member.records.length })),
    minGroupSize,
  );
  const groups: SurveyGroupSummary[] = members.map((member) => {
    if (member.records.length === 0) {
      return { code: member.code, label: member.label, status: "EMPTY" };
    }
    if (suppressed.has(member.code)) {
      return { code: member.code, label: member.label, status: "SUPPRESSED" };
    }
    return {
      code: member.code,
      label: member.label,
      status: "PUBLISHED",
      n: member.records.length,
      shares: sharesByQuestion(member.records, questionIds),
    };
  });
  const suppressedTotal = members
    .filter((member) => suppressed.has(member.code))
    .reduce((sum, member) => sum + member.records.length, 0);
  return { dimension, groups, suppressedTotal: suppressed.size === 0 ? null : suppressedTotal };
}

/** 記録から、行政に渡す表を作る（規則は冒頭のとおり） */
export function aggregateSurvey(records: readonly SurveyRecord[], options: SurveyAggregateOptions): SurveyReport {
  const minGroupSize = options.minGroupSize ?? DEFAULT_MIN_GROUP_SIZE;
  if (!Number.isSafeInteger(minGroupSize) || minGroupSize < 1) {
    throw new RangeError("minGroupSize must be a positive integer");
  }
  const usable = records.filter(
    (record) =>
      record.questionSetId === options.questionSetId &&
      options.questionIds.every((questionId) => questionId in record.answers),
  );
  if (usable.length < minGroupSize) {
    return { status: "TOO_FEW", minGroupSize };
  }
  return {
    status: "PUBLISHED",
    minGroupSize,
    n: usable.length,
    questionIds: [...options.questionIds],
    overall: sharesByQuestion(usable, options.questionIds),
    byAge: breakdownOf("AGE", usable, options.questionIds, minGroupSize),
    byGender: breakdownOf("GENDER", usable, options.questionIds, minGroupSize),
  };
}
