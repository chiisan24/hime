import type { ThemeId } from "../../values/contractTypes.js";
import type { UiQuestionSet } from "../questionSets.js";
import type { UiDilemmaQuestion } from "../uiTypes.js";

/*
 * 【未承認の下書き】地域課題に基づく v2 の質問（B案: 既存の6軸と計算を保つ）。6テーマに2問ずつ、12問。
 *
 * - 公開の画面（/values と /values/v2）からは読み込まない。公開の画面の質問（questionSets.ts の PUBLIC_QUESTION_SET。
 *   今は DEMO）を置き換えない。使うのはテストと、ローカル専用のプレビュー（values-v2-preview.html#regional-draft）だけ。
 *   正式な反映は、質問の文面と考え方A・Bの区分（A5）、6軸との対応と計算仕様（A6）、中立性の語の一覧と検査の結果（A7）の
 *   承認の後に、承認の記録をつけた APPROVED のセットとして行う。
 * - 作成は Kiro（AI）。人口減少・地域活性化、防災、教育・子育ての2問ずつは2026-11-30の下書き（文面も軸も変えていない）。
 *   地域交通、地域経済・雇用、医療・福祉の2問ずつは2026-12-05に、3テーマ×4問の試作（2026-12-04）で足した6問を、
 *   軸の組とA・Bの向きを変えずに、各テーマの具体的な場面に書き直した（2026-12-05の開発方針。6テーマ×2問）。
 *   AIによる偏り確認と、人による中立性の確認と承認は済んでいない。
 * - 地域交通、地域経済・雇用、医療・福祉の3テーマは、公式データで地域課題を確かめていない（課題候補の受け渡しの前）。
 * - 状況文と考え方の文には、事実、数値、調査年、実在の地名を書かない。事実は、検証済みの事実項目をもとにした
 *   課題カードで別に示す（質問は価値の判断だけをたずねる）。
 * - 各軸は4問に現れ、2回はA側、2回はB側になる（既存の計算の前提。全問を同じ段階で答えると、どの軸も0になる）。
 *   12問が比べる軸の組は、すべて違う（同じ2軸を2回比べない）。どの軸も3つ以上のテーマに出る。
 *   同じテーマで同じ軸が2回出るのは、教育・子育ての2問（個人の可能性）だけ。
 * - isDemo は true のまま。検証済みの事実も承認もないため、画面には下書きであること（QUESTION_SET_LABELS の DRAFT）を出す。
 *
 * 記録: .kiro/specs/regional-values-map/records/v2-regional-redesign.md（10が3テーマ×4問の試作、11が6テーマ×2問）
 */

/** 6テーマ（2026-12-05の開発方針の順）。下書きの質問は、この順に2問ずつ並べる */
export const DRAFT_THEME_IDS: readonly ThemeId[] = [
  "POPULATION_REVITALIZATION",
  "DISASTER_PREVENTION",
  "EDUCATION_CHILDCARE",
  "TRANSPORT",
  "ECONOMY_EMPLOYMENT",
  "HEALTHCARE_WELFARE",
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
    // 3×4の試作の「身近な店と移動」（地域のつながり／暮らしの安定）を、移動の手段だけの場面に書き直した
    questionId: "draft-v2-transport-support",
    themeId: "TRANSPORT",
    themeLabel: "地域交通",
    situation: "地域で、通院や買い物に使うバスなど、移動の手段の支え方を話し合っています。",
    optionA: { text: "住民や地元の事業者が力を合わせ、乗り合いの車などで移動を支える", valueAxisId: "COMMUNITY" },
    optionB: { text: "利用する人の運賃の負担を軽くし、今の暮らしを続けやすくする", valueAxisId: "STABILITY" },
    isDemo: true,
  },
  {
    // 3×4の試作の「学びの環境」（公共基盤の充実／将来への投資）を、移動の手段の予算の場面に書き直した
    questionId: "draft-v2-transport-future",
    themeId: "TRANSPORT",
    themeLabel: "地域交通",
    situation: "地域で、これからの移動の手段にかける予算の使い道を話し合っています。",
    optionA: { text: "今ある駅やバス停、道路などを、安全に長く使えるよう整える", valueAxisId: "INFRASTRUCTURE" },
    optionB: { text: "地域の将来に向けて、自動運転のバスなど新しい仕組みを時間をかけて試す", valueAxisId: "FUTURE" },
    isDemo: true,
  },
  {
    // 3×4の試作の「働く場」（将来への投資／個人の可能性）。考え方の文は変えず、状況文から人口減少の前提を外した
    questionId: "draft-v2-economy-jobs",
    themeId: "ECONOMY_EMPLOYMENT",
    themeLabel: "地域経済・雇用",
    situation: "地域で、働く場をつくる取り組みを話し合っています。",
    optionA: { text: "地域の産業を次の世代へ引き継げるよう、時間をかけて育てていく", valueAxisId: "FUTURE" },
    optionB: { text: "新しく仕事を始めたい人が挑戦しやすいよう、学びや相談の機会を増やす", valueAxisId: "OPPORTUNITY" },
    isDemo: true,
  },
  {
    // 3×4の試作の「学びの内容」（公平性／地域のつながり）を、商店や事業者への支援の場面に書き直した
    questionId: "draft-v2-economy-support",
    themeId: "ECONOMY_EMPLOYMENT",
    themeLabel: "地域経済・雇用",
    situation: "地域で、商店や事業者を支える予算の使い道を話し合っています。",
    optionA: { text: "規模や地区にかかわらず、同じ条件で支援を受けられるようにする", valueAxisId: "FAIRNESS" },
    optionB: { text: "地元の事業者どうしが協力して進める、地域ぐるみの取り組みを支える", valueAxisId: "COMMUNITY" },
    isDemo: true,
  },
  {
    // 3×4の試作の「地震への備え」（暮らしの安定／公共基盤の充実）を、医療と介護の予算の場面に書き直した
    questionId: "draft-v2-healthcare-burden",
    themeId: "HEALTHCARE_WELFARE",
    themeLabel: "医療・福祉",
    situation: "地域で、医療や介護にかける予算の使い道を話し合っています。",
    optionA: { text: "通院や介護にかかる家庭の費用の負担を軽くする", valueAxisId: "STABILITY" },
    optionB: { text: "身近な診療所や介護の施設など、地域の医療の拠点を整える", valueAxisId: "INFRASTRUCTURE" },
    isDemo: true,
  },
  {
    // 3×4の試作の「防災の学び」（個人の可能性／公平性）を、医療と介護の担い手の場面に書き直した
    questionId: "draft-v2-healthcare-workers",
    themeId: "HEALTHCARE_WELFARE",
    themeLabel: "医療・福祉",
    situation: "地域で、医療や介護を担う人を確保する取り組みを話し合っています。",
    optionA: { text: "医療や介護の仕事を目指す人が、働きながら資格を取れる道を広げる", valueAxisId: "OPPORTUNITY" },
    optionB: { text: "どの地区でも同じように医療や介護を受けられるよう、担い手を配置する", valueAxisId: "FAIRNESS" },
    isDemo: true,
  },
];

/** 下書き12問の質問セット（DRAFT）。公開の画面では使えない（questionSets.ts の publicationIssuesOf が断る） */
export const REGIONAL_DRAFT_QUESTION_SET: UiQuestionSet = {
  setId: "regional-draft-12",
  status: "DRAFT",
  label: "6テーマに2問ずつの12問。デモ用の下書きで、中立性は未確認・未承認",
  questions: DRAFT_REGIONAL_DILEMMAS,
  approvals: [],
};
