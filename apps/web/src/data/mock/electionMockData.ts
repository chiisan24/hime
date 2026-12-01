import { POLICY_THEME_LABELS, type PolicyThemeId } from "../policyThemes.js";

import type {
  ComparisonContentField,
  ElectionMockData,
  MockComparisonEntry,
  MockSource,
} from "./types.js";

/*
 * 選挙関連ページのデモ用データ。【すべて架空】
 *
 * ここに出てくる選挙・日付・候補者・政党名・政策・資料は、このデモのために作った架空の内容で、
 * 実在の選挙、人物、団体、資料とは関係がない。実在の選挙と誤認されないよう、次のようにしている。
 * - 選挙の名前、候補者の氏名、政治団体の名前、資料の名前のどれにも「架空」と書く。
 * - 投票日は、実在の選挙日と重ならない遠い日付にする。
 * - 出典は、型（MockSource.kind）で架空の資料であることを示し、URLは持たない。
 * - 候補者の人数は固定しない。candidates の件数がそのまま人数になる（今は3名）。
 * - 6つのテーマは、地域価値観診断のテーマと同じ値・同じ並び（data/policyThemes.ts）。
 * - 候補者ごとの政策の傾き（維持を重んじる、集約する、新しく広げる、など）が偏らないよう、
 *   各テーマで3つの異なる取り組み方を、候補者ごとに入れ替えて割り当てている。優劣を表すものではない。
 * - 並び順は、このデータの並びのまま。画面は並べ替えない。
 *
 * このデータは人が書いた固定の内容で、AIによる抽出・分類の結果ではない。
 * AIによる整理（承認済みの結果だけを表示する流れ）を足すときは、このデータの形（entries と sources）に合わせて出力する。
 *
 * 実在の選挙のデータは、ここに書かない。過去の選挙（2022年）のデータは data/visitorDisplayData.ts にあり、
 * #past-election（vite.config.ts）からだけ読み込まれる。利用者向けの公開ビルドには含まれない。
 */

const SETO = "seto-kaito";
const ISHIZUCHI = "ishizuchi-sakura";
const DOGO = "dogo-kenichi";

const THEME = POLICY_THEME_LABELS;

/** 候補者ごとの、架空の政策パンフレット（デモ用） */
function sourceOf(candidateId: string, candidateName: string): MockSource {
  return {
    sourceId: `source-${candidateId}`,
    candidateId,
    title: `【架空】${candidateName}の政策パンフレット（デモ用）`,
    kind: "FICTIONAL_DEMO",
  };
}

/** 政策比較の1件。出典は、その候補者の架空のパンフレット */
function entry(
  candidateId: string,
  themeId: PolicyThemeId,
  summary: string,
  fields: Readonly<Partial<Record<ComparisonContentField, string>>>,
): MockComparisonEntry {
  return {
    candidateId,
    theme: THEME[themeId],
    summary,
    fields,
    sourceId: `source-${candidateId}`,
  };
}

const TERM = "任期中（4年間）";

export const ELECTION_MOCK_DATA: ElectionMockData = {
  dataKind: "FICTIONAL_DEMO",

  schedule: {
    election: {
      electionId: "demo-governor-ehime",
      municipalityId: "ehime-pref",
      electionKind: "GOVERNOR",
      name: "【架空】愛媛県知事選挙（デモ用）",
      electionDate: "2099-04-12",
    },
    votingHours: "7時から20時まで（架空の設定）",
    earlyVoting: "投票日の前の1週間（架空の設定）",
    note: "この選挙、日付、候補者、政策、資料は、すべてこのデモのために作った架空の内容です。実際の選挙の日程や投票の方法ではありません。",
  },

  candidates: [
    {
      candidateId: SETO,
      name: "瀬戸内 海斗さん（架空）",
      party: "無所属（架空）",
      profile: "【架空の人物】県内の企業の経営に長く関わってきた、という設定です。",
    },
    {
      candidateId: ISHIZUCHI,
      name: "石鎚 さくらさん（架空）",
      party: "架空の政治団体「みかん未来会」",
      profile: "【架空の人物】医療・福祉の現場で働いてきた、という設定です。",
    },
    {
      candidateId: DOGO,
      name: "道後 健一さん（架空）",
      party: "架空の政治団体「しまなみ協議会」",
      profile: "【架空の人物】自治体の職員として働いてきた、という設定です。",
    },
  ],

  comparison: {
    themes: [
      THEME.TRANSPORT,
      THEME.EDUCATION_CHILDCARE,
      THEME.ECONOMY_EMPLOYMENT,
      THEME.HEALTHCARE_WELFARE,
      THEME.DISASTER_PREVENTION,
      THEME.POPULATION_REVITALIZATION,
    ],
    entries: [
      // ---- 地域交通 ----
      entry(SETO, "TRANSPORT", "利用が少ない地域も含め、既存のバス路線を維持する。", {
        対象: "県内の路線バス（利用の少ない路線を含む）",
        内容: "既存の路線を維持し、運行を続けるための補助を行う",
        否定: "路線の廃止は行わない",
        実施段階: "計画",
        期限: TERM,
      }),
      entry(ISHIZUCHI, "TRANSPORT", "利用が少ない地域では、乗合タクシーなどの小型の移動手段に切り替える。", {
        対象: "利用の少ない地域",
        内容: "乗合タクシーなどを導入し、需要に合わせて運行する",
        条件: "地域ごとの利用状況を見て決める",
        実施段階: "検討",
        期限: "就任後2年以内に導入を始める",
      }),
      entry(DOGO, "TRANSPORT", "主要な幹線の本数を増やし、乗り継ぎをしやすくする。", {
        対象: "主要な幹線と乗り継ぎの拠点",
        内容: "便数を増やし、時刻表を合わせて乗り継ぎを整える",
        実施段階: "構想",
        期限: TERM,
      }),

      // ---- 教育・子育て ----
      entry(SETO, "EDUCATION_CHILDCARE", "学級の人数を減らし、教員を増やして、一人ひとりに目が届く学校にする。", {
        対象: "県内の公立学校",
        内容: "学級の少人数化と、教員の増員",
        実施段階: "検討",
        期限: TERM,
      }),
      entry(ISHIZUCHI, "EDUCATION_CHILDCARE", "オンラインと地域の学びの場を組み合わせ、通いにくい地域の学習機会を支える。", {
        対象: "通学や通塾が難しい地域の子ども",
        内容: "オンライン学習の環境の整備と、地域の学習拠点の運営の支援",
        実施段階: "構想",
        期限: "就任後2年以内に試行する",
      }),
      entry(DOGO, "EDUCATION_CHILDCARE", "保育や学童の受け入れ枠を広げ、預けやすい環境を整える。", {
        対象: "保育所・学童保育",
        内容: "施設の整備と職員の確保で、受け入れ枠を広げる",
        条件: "職員を確保できた施設から順に進める",
        実施段階: "計画",
        期限: "就任後3年以内",
      }),

      // ---- 地域経済・雇用 ----
      entry(SETO, "ECONOMY_EMPLOYMENT", "地元の企業が人を確保しやすくなるよう、働き方の見直しを支援する。", {
        対象: "県内の中小企業",
        内容: "賃上げや働き方の見直しに取り組む企業への支援",
        実施段階: "構想",
        期限: TERM,
      }),
      entry(ISHIZUCHI, "ECONOMY_EMPLOYMENT", "柑橘など地元の産品の販路を広げ、生産者の収入を支える。", {
        対象: "県内の農林水産業の生産者",
        内容: "販路の開拓と、加工・輸出への取り組みを支援する",
        実施段階: "計画",
        期限: TERM,
      }),
      entry(DOGO, "ECONOMY_EMPLOYMENT", "新しい企業の誘致と創業の支援で、働く場を増やす。", {
        対象: "県外の企業と、県内で創業を目指す人",
        内容: "立地の支援と、創業の相談窓口の設置",
        条件: "県内で雇用を生むことを条件とする",
        実施段階: "検討",
        期限: "就任後2年以内に制度を整える",
      }),

      // ---- 医療・福祉 ----
      entry(SETO, "HEALTHCARE_WELFARE", "身近な診療所と、訪問診療の体制を維持する。", {
        対象: "県内の診療所と訪問診療",
        内容: "診療所の運営の支援と、訪問診療の担い手の確保",
        実施段階: "計画",
        期限: TERM,
      }),
      entry(ISHIZUCHI, "HEALTHCARE_WELFARE", "中核の病院に専門の医療を集め、高度な医療を受けやすくする。", {
        対象: "県内の中核病院",
        内容: "専門医の確保と設備の整備を、中核病院に集める",
        条件: "地域の診療所との連携の仕組みを、同時に整える",
        実施段階: "検討",
        期限: "就任後3年以内に方針を決める",
      }),
      entry(DOGO, "HEALTHCARE_WELFARE", "介護予防と見守りを広げ、住み慣れた地域で暮らし続けられるようにする。", {
        対象: "高齢の住民と、その家族",
        内容: "介護予防の教室と、地域での見守りの拡充",
        実施段階: "計画",
        期限: TERM,
      }),

      // ---- 防災 ----
      entry(SETO, "DISASTER_PREVENTION", "住民が声をかけ合って避難できるよう、自主防災組織と訓練を支える。", {
        対象: "自主防災組織と、地域の住民",
        内容: "組織づくりと、避難訓練の費用の支援",
        実施段階: "検討",
        期限: "就任後2年以内に支援を始める",
      }),
      entry(ISHIZUCHI, "DISASTER_PREVENTION", "避難の情報が確実に届くよう、防災アプリと防災無線を整える。", {
        対象: "県内の住民と来訪者",
        内容: "防災アプリの整備と、防災無線の更新",
        実施段階: "構想",
        期限: TERM,
      }),
      entry(DOGO, "DISASTER_PREVENTION", "堤防や避難所などの施設を、前もって整える。", {
        対象: "浸水のおそれがある地域",
        内容: "堤防の補強と、避難所の整備",
        条件: "危険度の高い地域から順に進める",
        実施段階: "計画",
        期限: TERM,
      }),

      // ---- 人口減少・地域活性化 ----
      entry(SETO, "POPULATION_REVITALIZATION", "観光や二拠点での暮らしを通じて、地域に関わる人を増やす。", {
        対象: "県外から訪れる人や、二拠点で暮らす人",
        内容: "受け入れの窓口づくりと、地域の行事に参加する機会の提供",
        実施段階: "構想",
        期限: TERM,
      }),
      entry(ISHIZUCHI, "POPULATION_REVITALIZATION", "移住して暮らし始める人に、住まいと仕事の支援を行う。", {
        対象: "県外から移住する人",
        内容: "住まいの確保と、仕事探しの支援",
        条件: "県内に一定の期間住むことを条件とする",
        実施段階: "計画",
        期限: TERM,
      }),
      entry(DOGO, "POPULATION_REVITALIZATION", "若い世代が地元で働き続けられるよう、働く場づくりを進める。", {
        対象: "県内に住む若い世代",
        内容: "若い世代向けの働く場づくりと、奨学金の返済の支援",
        実施段階: "検討",
        期限: "就任後3年以内に制度を整える",
      }),
    ],
  },

  sources: [
    sourceOf(SETO, "瀬戸内 海斗さん（架空）"),
    sourceOf(ISHIZUCHI, "石鎚 さくらさん（架空）"),
    sourceOf(DOGO, "道後 健一さん（架空）"),
  ],

  venue: {
    sections: [
      {
        heading: "このデモについて",
        body: "えひめ投票ナビのデモです。ここに出てくる選挙、候補者、政策、資料は、すべてこのデモのために作った架空の内容で、実在の選挙、人物、団体、資料とは関係がありません。",
      },
      {
        heading: "政策比較の見方",
        body: "同じテーマについて、候補者の政策を同じ項目で並べています。並び順は、優劣を表すものではありません。資料に書かれていない項目は、推測で補わず「記載なし」と表示します。",
      },
    ],
  },
};
