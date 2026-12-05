import type { ThemeId } from "../../values/contractTypes.js";
import type { UiQuestionSet } from "../questionSets.js";
import type { UiDilemmaQuestion } from "../uiTypes.js";

/*
 * 【未承認の下書き】地域課題に基づく v2 の質問（B案: 既存の6軸と計算を保つ）。クイック版の3テーマに4問ずつ、12問。
 *
 * - 公開の画面（/values と /values/v2）からは読み込まない。公開の画面の質問（questionSets.ts の PUBLIC_QUESTION_SET。
 *   今は DEMO）を置き換えない。使うのはテストと、ローカル専用のプレビュー（values-v2-preview.html#regional-draft）だけ。
 *   正式な反映は、質問の文面と考え方A・Bの区分（A5）、6軸との対応と計算仕様（A6）、中立性の語の一覧と検査の結果（A7）の
 *   承認の後に、承認の記録をつけた APPROVED のセットとして行う。
 * - 作成は Kiro（AI）。各テーマの前半2問は2026-11-30、後半2問は2026-12-04（12問への拡張）。
 *   AIによる偏り確認と、人による確認と承認は済んでいない。
 * - 状況文と考え方の文には、事実、数値、調査年、実在の地名を書かない。事実は、検証済みの事実項目をもとにした
 *   課題カードで別に示す（質問は価値の判断だけをたずねる）。
 * - 各軸は4問に現れ、2回はA側、2回はB側になる（既存の計算の前提。全問を同じ段階で答えると、どの軸も0になる）。
 *   12問が比べる軸の組は、すべて違う（同じ2軸を2回比べない）。どの軸も3テーマすべてに出る。
 * - isDemo は true のまま。検証済みの事実も承認もないため、画面には下書きであること（QUESTION_SET_LABELS の DRAFT）を出す。
 *
 * 記録: .kiro/specs/regional-values-map/records/v2-regional-redesign.md（10が12問への拡張）
 */

/** クイック版の3テーマ（2026-11-30の開発方針）。下書きの質問は、この順に4問ずつ並べる */
export const DRAFT_THEME_IDS: readonly ThemeId[] = [
  "POPULATION_REVITALIZATION",
  "DISASTER_PREVENTION",
  "EDUCATION_CHILDCARE",
];

export const DRAFT_REGIONAL_DILEMMAS: readonly UiDilemmaQuestion[] = [
  {
    questionId: "draft-v2-population-services",
    themeId: "POPULATION_REVITALIZATION",
    themeLabel: "人口減少・地域活性化",
    situation: "人が少なくなってきた地域で、役所の窓口や公民館などの置き方を話し合っています。",
    optionA: { text: "地域の拠点に施設を集め、設備を整えて長く使えるようにする", valueAxisId: "INFRASTRUCTURE" },
    optionB: { text: "どの地区に住んでいても、近くで同じ窓口を使えるようにする", valueAxisId: "FAIRNESS" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-population-horizon",
    themeId: "POPULATION_REVITALIZATION",
    themeLabel: "人口減少・地域活性化",
    situation: "人が少なくなってきた地域で、限られた予算の使い道を話し合っています。",
    optionA: { text: "次の世代が住み続けたいと思える地域づくりに、長い目で取り組む", valueAxisId: "FUTURE" },
    optionB: { text: "今住んでいる人の暮らしの負担を軽くし、生活の見通しを立てやすくする", valueAxisId: "STABILITY" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-population-jobs",
    themeId: "POPULATION_REVITALIZATION",
    themeLabel: "人口減少・地域活性化",
    situation: "人が少なくなってきた地域で、働く場をつくる取り組みを話し合っています。",
    optionA: { text: "地域の産業を次の世代へ引き継げるよう、時間をかけて育てていく", valueAxisId: "FUTURE" },
    optionB: { text: "新しく仕事を始めたい人が挑戦しやすいよう、学びや相談の機会を増やす", valueAxisId: "OPPORTUNITY" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-population-daily",
    themeId: "POPULATION_REVITALIZATION",
    themeLabel: "人口減少・地域活性化",
    situation: "人が少なくなってきた地域で、身近な店や移動の手段の支え方を話し合っています。",
    optionA: { text: "住民や地元の事業者が力を合わせ、地域の店や移動の手段を支える", valueAxisId: "COMMUNITY" },
    optionB: { text: "利用する人の費用の負担を軽くし、暮らしの見通しを立てやすくする", valueAxisId: "STABILITY" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-disaster-evacuation",
    themeId: "DISASTER_PREVENTION",
    themeLabel: "防災",
    situation: "地域で、大雨や地震のときの避難の備え方を話し合っています。",
    optionA: { text: "住民どうしで声をかけ合い、助け合って避難する仕組みを育てる", valueAxisId: "COMMUNITY" },
    optionB: { text: "避難場所の設備や備蓄を整え、多くの人を受け入れられるようにする", valueAxisId: "INFRASTRUCTURE" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-disaster-priority",
    themeId: "DISASTER_PREVENTION",
    themeLabel: "防災",
    situation: "地域で、限られた予算の中での災害への備えの進め方を話し合っています。",
    optionA: { text: "どの地区に住んでいても、同じように避難の支援を受けられるようにする", valueAxisId: "FAIRNESS" },
    optionB: { text: "次の世代のために、災害に強いまちづくりに長い目で取り組む", valueAxisId: "FUTURE" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-disaster-learning",
    themeId: "DISASTER_PREVENTION",
    themeLabel: "防災",
    situation: "地域で、住民が防災について学ぶ場の作り方を話し合っています。",
    optionA: { text: "関心のある人が、専門的な防災の知識や技術を深く学べる機会を増やす", valueAxisId: "OPPORTUNITY" },
    optionB: { text: "住む地区にかかわらず、みんなが同じ内容の防災の講習を受けられるようにする", valueAxisId: "FAIRNESS" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-disaster-quake",
    themeId: "DISASTER_PREVENTION",
    themeLabel: "防災",
    situation: "地域で、地震に備えるための予算の使い道を話し合っています。",
    optionA: { text: "家庭が住まいを地震に強くするときの、費用の負担を軽くする", valueAxisId: "STABILITY" },
    optionB: { text: "学校や公民館など、みんなが使う建物を地震に強くする", valueAxisId: "INFRASTRUCTURE" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-education-schools",
    themeId: "EDUCATION_CHILDCARE",
    themeLabel: "教育・子育て",
    situation: "子どもが少なくなってきた地域で、小学校のあり方を話し合っています。",
    optionA: { text: "近くの学校をまとめ、多くの友だちや先生と学べる機会を広げる", valueAxisId: "OPPORTUNITY" },
    optionB: { text: "地域に学校を残し、住民と学校の結びつきで子どもを支える", valueAxisId: "COMMUNITY" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-education-support",
    themeId: "EDUCATION_CHILDCARE",
    themeLabel: "教育・子育て",
    situation: "地域で、限られた予算の中での子育て支援の進め方を話し合っています。",
    optionA: { text: "子育てにかかる今の負担を軽くし、家庭の暮らしの見通しを立てやすくする", valueAxisId: "STABILITY" },
    optionB: { text: "子どもが新しい分野を学んだり挑戦したりできる機会を増やす", valueAxisId: "OPPORTUNITY" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-education-facilities",
    themeId: "EDUCATION_CHILDCARE",
    themeLabel: "教育・子育て",
    situation: "地域で、学校の学びの環境にかける予算の使い道を話し合っています。",
    optionA: { text: "校舎や体育館を安全に長く使えるよう、建物や設備を整える", valueAxisId: "INFRASTRUCTURE" },
    optionB: { text: "子どもたちの将来を見すえて、新しい学び方を時間をかけて取り入れる", valueAxisId: "FUTURE" },
    isDemo: true,
  },
  {
    questionId: "draft-v2-education-curriculum",
    themeId: "EDUCATION_CHILDCARE",
    themeLabel: "教育・子育て",
    situation: "地域で、学校での学びの内容の決め方を話し合っています。",
    optionA: { text: "どの学校でも同じように学べるよう、学ぶ内容や教材をそろえる", valueAxisId: "FAIRNESS" },
    optionB: { text: "地域の人や事業者と協力し、地域ならではの学びを授業に取り入れる", valueAxisId: "COMMUNITY" },
    isDemo: true,
  },
];

/** 下書き12問の質問セット（DRAFT）。公開の画面では使えない（questionSets.ts の publicationIssuesOf が断る） */
export const REGIONAL_DRAFT_QUESTION_SET: UiQuestionSet = {
  setId: "regional-draft-12",
  status: "DRAFT",
  label: "地域課題に基づく12問（3テーマに4問ずつ。未承認の下書き）",
  questions: DRAFT_REGIONAL_DILEMMAS,
  approvals: [],
};
