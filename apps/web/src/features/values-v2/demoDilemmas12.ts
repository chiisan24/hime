import { DEMO_DILEMMAS } from "./demoDilemmas.js";
import type { UiDilemmaQuestion } from "./uiTypes.js";

/*
 * 地域価値観診断（v2）の12問版の、架空のデモ用の質問（6テーマ×2問）。質問セットの DEMO（questionSets.ts の DEMO_QUESTION_SET_12）。
 *
 * - 各テーマの1問目は、6問版の質問（demoDilemmas.ts の DEMO_DILEMMAS）をそのまま使う（質問ID・文面・割り当てを変えない）。
 *   2問目は、同じテーマの別の判断基準を問う質問を新しく作った。
 * - 状況文は「ある町」の架空の話にし、実際の数値、調査年、地名、事実を書かない（愛媛県の実際の状況を述べるものではない）。
 *   承認済みの地域課題データに差し替えるときは、この配列を、同じ形（UiDilemmaQuestion）の承認済みの質問で置き換える。
 * - 考え方A・Bには、異なる価値観軸を割り当てる。6軸のどれも、考え方Aに2回、考え方Bに2回（合計4回）出る。
 *   A→B の組は12問ですべて異なり、どの軸も、4つの別の軸と比べられる。
 * - 質問の文面、A・Bの区分、軸との対応は、暫定の案（人の承認前）。中立性の点検も済んでいない。
 *   一覧と理由: .kiro/specs/regional-values-map/records/values-12-question-design.md
 *
 * 並びは、テーマの定義順（地域交通 → 教育・子育て → 地域経済・雇用 → 医療・福祉 → 防災 → 人口減少・地域活性化）で、
 * 同じテーマの2問を続けて出す。回答によって並べ替えない。
 */

function existingQuestion(questionId: string): UiDilemmaQuestion {
  const question = DEMO_DILEMMAS.find((candidate) => candidate.questionId === questionId);
  if (question === undefined) {
    throw new Error(`The 6-question demo set has no question ${questionId}`);
  }
  return question;
}

export const DEMO_DILEMMAS_12: readonly UiDilemmaQuestion[] = [
  // 地域交通
  existingQuestion("demo-dilemma-transport"),
  {
    questionId: "demo-dilemma-transport-mobility",
    themeId: "TRANSPORT",
    themeLabel: "地域交通",
    situation: "ある町で、交通にかけられる予算の使い道を話し合っています。",
    optionA: {
      text: "学びたい人や働きたい人が出かけられるよう、移動の手段を一人ひとりの事情に合わせて支える",
      valueAxisId: "OPPORTUNITY",
    },
    optionB: {
      text: "バス停や駅、道路などの設備を計画的に整え、安全に使える交通の土台をつくる",
      valueAxisId: "INFRASTRUCTURE",
    },
    isDemo: true,
  },
  // 教育・子育て
  existingQuestion("demo-dilemma-education"),
  {
    questionId: "demo-dilemma-education-facilities",
    themeId: "EDUCATION_CHILDCARE",
    themeLabel: "教育・子育て",
    situation: "ある町で、学校や保育の場づくりを話し合っています。",
    optionA: {
      text: "今ある学校や保育所の建物や設備を整え直して、安全で使いやすい場にする",
      valueAxisId: "INFRASTRUCTURE",
    },
    optionB: {
      text: "子どもの数や暮らし方の変化を見すえて、新しい学びや預け方の形を長い目で試していく",
      valueAxisId: "FUTURE",
    },
    isDemo: true,
  },
  // 地域経済・雇用
  existingQuestion("demo-dilemma-economy"),
  {
    questionId: "demo-dilemma-economy-work",
    themeId: "ECONOMY_EMPLOYMENT",
    themeLabel: "地域経済・雇用",
    situation: "ある町で、働く場をふやすための支援を話し合っています。",
    optionA: {
      text: "どの地区に住んでいる人にも、同じ条件で仕事の紹介や相談を受けられるようにする",
      valueAxisId: "FAIRNESS",
    },
    optionB: {
      text: "意欲のある人が起業や新しい仕事に挑戦できるよう、費用や相談を手厚く支える",
      valueAxisId: "OPPORTUNITY",
    },
    isDemo: true,
  },
  // 医療・福祉
  existingQuestion("demo-dilemma-healthcare"),
  {
    questionId: "demo-dilemma-healthcare-aging",
    themeId: "HEALTHCARE_WELFARE",
    themeLabel: "医療・福祉",
    situation: "ある町で、高齢の人の暮らしを支える進め方を話し合っています。",
    optionA: {
      text: "医療や介護にかかる今の負担を軽くして、安心して暮らし続ける見通しを立てやすくする",
      valueAxisId: "STABILITY",
    },
    optionB: {
      text: "住民やボランティアが日ごろから見守りや声かけを行い、地域の支え合いで暮らしを支える",
      valueAxisId: "COMMUNITY",
    },
    isDemo: true,
  },
  // 防災
  existingQuestion("demo-dilemma-disaster"),
  {
    questionId: "demo-dilemma-disaster-budget",
    themeId: "DISASTER_PREVENTION",
    themeLabel: "防災",
    situation: "ある町で、災害への備えにかけられる予算の使い方を話し合っています。",
    optionA: {
      text: "将来の災害に備えて、長い期間をかけて、災害に強い地域づくりを進める",
      valueAxisId: "FUTURE",
    },
    optionB: {
      text: "災害にあったときの生活の立て直しや費用の見通しを、今のうちから整えておく",
      valueAxisId: "STABILITY",
    },
    isDemo: true,
  },
  // 人口減少・地域活性化
  existingQuestion("demo-dilemma-population"),
  {
    questionId: "demo-dilemma-population-activities",
    themeId: "POPULATION_REVITALIZATION",
    themeLabel: "人口減少・地域活性化",
    situation: "ある町で、人が減っていく中での地域の活動を話し合っています。",
    optionA: {
      text: "住民どうしや地元の団体が協力して、祭りや行事、日ごろの交流を続けられるようにする",
      valueAxisId: "COMMUNITY",
    },
    optionB: {
      text: "どの地区に住んでいても、同じ水準で行政サービスや生活の情報を受けられるようにする",
      valueAxisId: "FAIRNESS",
    },
    isDemo: true,
  },
];
