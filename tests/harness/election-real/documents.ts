import { loadRegistry, type RegisteredElection } from "@ehime-vote-navigator/domain";

/*
 * Made-up documents for the tests of the election real-data pipeline. They copy only the
 * layout of the official sheets (row anchors, column order). The names and numbers are not real.
 */

export const TEST_ELECTION_DATA = {
  elections: [
    {
      candidates: [
        { candidateId: "test-a", name: "テスト 甲", nameForms: ["テスト 甲", "テスト甲"] },
        { candidateId: "test-b", name: "テスト 乙", nameForms: ["テスト 乙", "テスト乙"] },
        { candidateId: "test-c", name: "テスト 丙", nameForms: ["テスト 丙", "テスト丙"] },
      ],
      electionDate: "2026-11-15",
      electionId: "test-election-2026",
      name: "テスト用の知事選挙",
      status: "CURRENT",
    },
  ],
  schemaVersion: 1,
} as const;

export function testElection(): RegisteredElection {
  const loaded = loadRegistry(TEST_ELECTION_DATA);
  const found = loaded.ok ? loaded.value.elections[0] : undefined;
  if (found === undefined) {
    throw new Error("test registry is invalid");
  }
  return found;
}

export const COUNT_PAGE_1 = [
  "【様式第５号】",
  "開票率 100.00%",
  "松山市 100 200 300 600 確",
  "市 計 100 200 300 600",
  "県 計 1,100 2,200 3,300 6,600",
  "注 「備考」欄には、得票数に異動があった市は「△」と表示",
  "令和８年11月15日執行 愛媛県知事選挙 開票速報 【確定：1時00分現在】",
  "テスト 甲 テスト 乙 テスト 丙 計 備 考",
].join("\n");

export const COUNT_PAGE_2 = [
  "県 計 6,600 0.000 0 6,600 400 7,000 5.71% 0 2 7,002",
  "令和８年11月15日執行 愛媛県知事選挙 開票結果",
].join("\n");

/** Electors 10,000, voters 7,002, abstentions 2,998: turnout 70.02%. */
export const TURNOUT_PAGE =
  "県 計 4,000 6,000 10,000 2,800 4,202 7,002 1,200 1,798 2,998 70.00% 70.03% 70.02% 30.00% 31.00% 30.50%\n令和８年11月15日執行 愛媛県知事選挙 有権者数及び投票率等に関する調";

export const EARLY_PAGE = [
  "令和８年11月15日執行愛媛県知事選挙における期日前投票の状況",
  "1日目 1,000 10/30 (金) 10 10 1.0 2,000 11/4 (金) 5 5 0.3",
  "15日目 1,000 11/13 (金) 90 181 18.1 2,000 11/18 (水) 9 99 4.9",
  "16日目 1,000 11/14 (土) 50 231 23.1 2,000 11/19 (木) 9 108 5.4",
].join("\n");

export const BULLETIN_PAGES: readonly string[] = [
  [
    "令和８年11月15日執行",
    "愛媛県知事選挙 選挙公報 投票日11月15",
    "（この選挙公報は、候補者から提出された原稿をそのまま印刷したものです。なお、掲載順序は、くじで定めたものであり、立候補の届出順ではありません。）",
  ].join("\n"),
  "令和８年11月15日執行\n愛媛県知事選挙 選挙公報\n投票日の前に、期日前投票ができます！",
];

export const SCHEDULE_HTML = `<!doctype html><html><body>
  <table>
    <tr><th>選挙の種類</th><th>任期満了日</th><th>告示日</th><th>選挙期日</th></tr>
    <tr><td>愛媛県知事選挙</td><td>令和8年11月30日</td><td>令和8年10月29日　　</td><td>令和8年11月15日　　</td></tr>
  </table>
  <table>
    <tr><td>松山市</td><td>令和8年11月27日</td><td>令和8年11月8日</td><td>令和8年11月15日</td></tr>
  </table>
</body></html>`;
