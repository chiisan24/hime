/*
 * 候補者一覧の「あなたとの相違点」に使う、候補者ごとの立場。【すべて架空】
 *
 * - 架空の知事選挙（electionMockData.ts の demo-governor-ehime）の架空の候補者3名が、地域価値観診断の12の場面
 *   （公開の質問セット demo-dilemmas-12）で、考え方AとBのどちらをどのくらい重視するかを、このデモのために設定した。
 *   実在の人物の考えではない。架空の政策（electionMockData.ts）に沿うように Kiro（AI）が設定した固定の値で、
 *   人の確認はまだ（records/candidate-difference-design.md の6）。
 * - 値は診断と同じ5段階（A_STRONG〜B_STRONG）と、記載なし（NOT_STATED）。記載なしは相違点の計算に入れない。
 * - 特定の候補者が仕組みの上で有利にならないよう、どの候補者も「強く」3・「やや」4・「同程度」3・「記載なし」2の
 *   同じ数にした。すべての場面で「同程度」と答えた人には、3名とも同じ割合になる（candidateStances.test.ts）。
 *   どの場面でAとBのどちらを選ぶかは、候補者ごとに違う。
 * - 実在の選挙（過去の選挙・ローカル検証用の実データ）の候補者の立場は、ここに書かない。書くときは、
 *   出典と人の承認の記録を持つ別のデータにする（.kiro/specs/regional-values-map/records/candidate-difference-design.md）。
 */

/** 候補者の立場。診断の5段階と、資料に記載がないこと（NOT_STATED） */
export type CandidateStanceCode = "A_STRONG" | "A_LEAN" | "BALANCED" | "B_LEAN" | "B_STRONG" | "NOT_STATED";

export type CandidateStanceSet = Readonly<{
  /** 架空のデモ用データ */
  dataKind: "FICTIONAL_DEMO";
  /** 立場を設定した選挙（モックデータの選挙ID） */
  electionId: string;
  /** 立場を設定した質問セット（地域価値観診断の質問セットID） */
  questionSetId: string;
  /** 候補者ID → 質問ID → 立場 */
  stances: Readonly<Record<string, Readonly<Record<string, CandidateStanceCode>>>>;
}>;

/** 公開の質問セット（demo-dilemmas-12）の質問ID。診断の並び順 */
const QUESTION_IDS = [
  "demo-dilemma-transport",
  "demo-dilemma-transport-mobility",
  "demo-dilemma-education",
  "demo-dilemma-education-facilities",
  "demo-dilemma-economy",
  "demo-dilemma-economy-work",
  "demo-dilemma-healthcare",
  "demo-dilemma-healthcare-aging",
  "demo-dilemma-disaster",
  "demo-dilemma-disaster-budget",
  "demo-dilemma-population",
  "demo-dilemma-population-activities",
] as const;

type TwelveStances = readonly [
  CandidateStanceCode, CandidateStanceCode, CandidateStanceCode, CandidateStanceCode,
  CandidateStanceCode, CandidateStanceCode, CandidateStanceCode, CandidateStanceCode,
  CandidateStanceCode, CandidateStanceCode, CandidateStanceCode, CandidateStanceCode,
];

/** 12問の立場（QUESTION_IDS の順）を、質問IDごとの表にする */
function stancesOf(values: TwelveStances): Readonly<Record<string, CandidateStanceCode>> {
  return Object.fromEntries(QUESTION_IDS.map((questionId, index) => [questionId, values[index] ?? "NOT_STATED"]));
}

export const DEMO_CANDIDATE_STANCES: CandidateStanceSet = {
  dataKind: "FICTIONAL_DEMO",
  electionId: "demo-governor-ehime",
  questionSetId: "demo-dilemmas-12",
  stances: {
    // 瀬戸内 海斗さん（架空）: 今ある路線や診療所を保ち、住民どうしの支え合いを重んじる設定
    "seto-kaito": stancesOf([
      "A_STRONG", "B_LEAN", "NOT_STATED", "BALANCED",
      "B_LEAN", "BALANCED", "B_STRONG", "A_LEAN",
      "A_STRONG", "NOT_STATED", "BALANCED", "A_LEAN",
    ]),
    // 石鎚 さくらさん（架空）: 新しい移動手段や学びの形を試し、専門の医療を拠点に集める設定
    "ishizuchi-sakura": stancesOf([
      "BALANCED", "A_STRONG", "B_STRONG", "B_LEAN",
      "B_LEAN", "NOT_STATED", "A_STRONG", "BALANCED",
      "B_LEAN", "NOT_STATED", "A_LEAN", "BALANCED",
    ]),
    // 道後 健一さん（架空）: 幹線や施設を整え、新しい産業を呼び込む設定
    "dogo-kenichi": stancesOf([
      "B_STRONG", "B_LEAN", "BALANCED", "A_LEAN",
      "A_STRONG", "B_LEAN", "NOT_STATED", "B_LEAN",
      "B_STRONG", "BALANCED", "BALANCED", "NOT_STATED",
    ]),
  },
};

/** 選挙IDに合う立場のデータ。なければ null（実在の選挙や、テスト用の差し替えデータには立場がない） */
export function candidateStancesOf(electionId: string | undefined): CandidateStanceSet | null {
  return electionId === DEMO_CANDIDATE_STANCES.electionId ? DEMO_CANDIDATE_STANCES : null;
}
