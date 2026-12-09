import { loadRegistry, type RegisteredElection } from "@ehime-vote-navigator/domain";
import { describe, expect, it } from "vitest";

import {
  extractElectionFacts,
  quoteIsFound,
  type ExtractedFact,
  type FactSource,
} from "./facts.js";
import { htmlToTextLines } from "./officialText.js";

/*
 * Every document below is made up for the test. It copies only the layout of the official
 * sheets (row anchors, column order); the names and numbers are not real.
 */

function election(): RegisteredElection {
  const loaded = loadRegistry({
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
  });
  if (!loaded.ok) {
    throw new Error("test registry is invalid");
  }
  const found = loaded.value.elections[0];
  if (found === undefined) {
    throw new Error("test election is missing");
  }
  return found;
}

const CHECKSUM = "a".repeat(64);

function source(role: FactSource["role"], sourceId: string, content: Pick<FactSource, "lines" | "pages">): FactSource {
  return { ...content, revision: "r1", role, sourceChecksum: CHECKSUM, sourceId };
}

const COUNT_PAGE_1 = [
  "【様式第５号】",
  "開票率 100.00%",
  "松山市 100 200 300 600 確",
  "市 計 100 200 300 600",
  "県 計 1,100 2,200 3,300 6,600",
  "注 「備考」欄には、得票数に異動があった市は「△」と表示",
  "令和８年11月15日執行 愛媛県知事選挙 開票速報 【確定：1時00分現在】",
  "テスト 甲 テスト 乙 テスト 丙 計 備 考",
].join("\n");
const COUNT_PAGE_2 = [
  "県 計 6,600 0.000 0 6,600 400 7,000 5.71% 0 2 7,002",
  "令和８年11月15日執行 愛媛県知事選挙 開票結果",
].join("\n");
const TURNOUT_PAGE =
  "県 計 3,000 4,000 7,000 3,000 4,002 7,002 0 0 0 100.00% 100.05% 100.04% 30.00% 31.00% 30.50%\n令和８年11月15日執行 愛媛県知事選挙 有権者数及び投票率等に関する調";

/** Electors 10,000, voters 7,002, abstentions 2,998: turnout 70.02%. */
const TURNOUT_PAGE_CONSISTENT =
  "県 計 4,000 6,000 10,000 2,800 4,202 7,002 1,200 1,798 2,998 70.00% 70.03% 70.02% 30.00% 31.00% 30.50%\n令和８年11月15日執行 愛媛県知事選挙 有権者数及び投票率等に関する調";

const EARLY_PAGE = [
  "令和８年11月15日執行愛媛県知事選挙における期日前投票の状況",
  "1日目 1,000 10/30 (金) 10 10 1.0 2,000 11/4 (金) 5 5 0.3",
  "15日目 1,000 11/13 (金) 90 181 18.1 2,000 11/18 (水) 9 99 4.9",
  "16日目 1,000 11/14 (土) 50 231 23.1 2,000 11/19 (木) 9 108 5.4",
].join("\n");

const BULLETIN_PAGES = [
  [
    "令和８年11月15日執行",
    "愛媛県知事選挙 選挙公報 投票日11月15",
    "（この選挙公報は、候補者から提出された原稿をそのまま印刷したものです。なお、掲載順序は、くじで定めたものであり、立候補の届出順ではありません。）",
  ].join("\n"),
  "令和８年11月15日執行\n愛媛県知事選挙 選挙公報\n投票日の前に、期日前投票ができます！",
];

const SCHEDULE_LINES = htmlToTextLines(`
  <table>
    <tr><th>選挙の種類</th><th>任期満了日</th><th>告示日</th><th>選挙期日</th></tr>
    <tr><td>愛媛県知事選挙</td><td>令和8年11月30日</td><td>令和8年10月29日　　</td><td>令和8年11月15日　　</td></tr>
  </table>
  <table>
    <tr><td>松山市</td><td>令和8年11月27日</td><td>令和8年11月8日</td><td>令和8年11月15日</td></tr>
  </table>`);

function kinds(facts: readonly ExtractedFact[]): string[] {
  return facts.map((fact) => fact.kind);
}

describe("count sheet", () => {
  const sheet = source("COUNT", "count", { pages: [COUNT_PAGE_1, COUNT_PAGE_2] });

  it("reads each candidate's votes in the order of the names in the heading, and the totals", () => {
    const result = extractElectionFacts(election(), [sheet]);

    expect(result.findings).toEqual([]);
    const votes = result.facts.filter((fact) => fact.kind === "candidate-votes");
    expect(votes.map((fact) => [fact.candidateId, fact.valueNumber])).toEqual([
      ["test-a", 1100],
      ["test-b", 2200],
      ["test-c", 3300],
    ]);
    expect(votes[0]?.quote).toBe("県 計 1,100 2,200 3,300 6,600");
    expect(votes[0]?.locator).toEqual({ kind: "pdf-page", page: 1 });
    expect(votes[0]?.note).toContain("人が照合");
    expect(
      result.facts.filter((fact) => fact.kind !== "candidate-votes").map((fact) => [fact.kind, fact.valueNumber]),
    ).toEqual([
      ["valid-votes", 6600],
      ["invalid-votes", 400],
      ["total-ballots", 7000],
      ["count-sheet-voters", 7002],
    ]);
  });

  it("follows the order of the names in the heading, not the registry order", () => {
    const reversed = COUNT_PAGE_1.replace(
      "テスト 甲 テスト 乙 テスト 丙 計",
      "テスト 丙 テスト 甲 テスト 乙 計",
    );
    const result = extractElectionFacts(election(), [source("COUNT", "count", { pages: [reversed, COUNT_PAGE_2] })]);

    expect(
      result.facts.filter((fact) => fact.kind === "candidate-votes").map((fact) => [fact.candidateId, fact.valueNumber]),
    ).toEqual([
      ["test-c", 1100],
      ["test-a", 2200],
      ["test-b", 3300],
    ]);
  });

  it("withholds every fact when the candidates' votes do not add up", () => {
    const broken = COUNT_PAGE_1.replace("6,600", "6,601");
    const result = extractElectionFacts(election(), [source("COUNT", "count", { pages: [broken, COUNT_PAGE_2] })]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["COUNT_VOTES_SUM_MISMATCH"]);
  });

  it("keeps the candidates' votes but withholds the totals when the summary row is inconsistent", () => {
    const broken = COUNT_PAGE_2.replace("7,000", "7,001");
    const result = extractElectionFacts(election(), [source("COUNT", "count", { pages: [COUNT_PAGE_1, broken] })]);

    expect(kinds(result.facts)).toEqual(["candidate-votes", "candidate-votes", "candidate-votes"]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["COUNT_SUMMARY_INCONSISTENT"]);
  });

  it("reads nothing from a document of another election date", () => {
    const other = COUNT_PAGE_1.replace("令和８年11月15日", "令和４年11月20日");
    const result = extractElectionFacts(election(), [source("COUNT", "count", { pages: [other, COUNT_PAGE_2.replace("令和８年11月15日", "令和４年11月20日")] })]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["ELECTION_DATE_MISMATCH"]);
  });

  it("reads nothing when a registered candidate's name is not in the sheet", () => {
    const result = extractElectionFacts(election(), [
      source("COUNT", "count", { pages: [COUNT_PAGE_1.replace("テスト 丙 ", ""), COUNT_PAGE_2] }),
    ]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["COUNT_CANDIDATES_NOT_FOUND"]);
  });
});

describe("turnout sheet", () => {
  it("reads electors, voters, abstentions and the turnout of the prefecture total row", () => {
    const result = extractElectionFacts(election(), [
      source("TURNOUT", "turnout", { pages: [TURNOUT_PAGE_CONSISTENT] }),
    ]);

    expect(result.findings).toEqual([]);
    expect(result.facts.map((fact) => [fact.kind, fact.valueText, fact.valueNumber])).toEqual([
      ["electorate", "10,000", 10_000],
      ["voters", "7,002", 7002],
      ["abstentions", "2,998", 2998],
      ["turnout-percent", "70.02%", 70.02],
      ["previous-turnout-percent", "30.50%", 30.5],
    ]);
  });

  it("withholds the facts when electors minus voters is not the abstentions", () => {
    const result = extractElectionFacts(election(), [
      source("TURNOUT", "turnout", { pages: [TURNOUT_PAGE_CONSISTENT.replace("2,998", "2,999")] }),
    ]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["TURNOUT_INCONSISTENT"]);
  });

  it("withholds the facts when the turnout is not voters over electors", () => {
    const result = extractElectionFacts(election(), [
      source("TURNOUT", "turnout", { pages: [TURNOUT_PAGE_CONSISTENT.replace("70.02%", "71.02%")] }),
    ]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["TURNOUT_INCONSISTENT"]);
  });

  it("reports a row whose numbers contradict each other instead of guessing", () => {
    const result = extractElectionFacts(election(), [source("TURNOUT", "turnout", { pages: [TURNOUT_PAGE] })]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["TURNOUT_INCONSISTENT"]);
  });
});

describe("the number of voters written in two documents", () => {
  it("keeps both when they agree", () => {
    const result = extractElectionFacts(election(), [
      source("COUNT", "count", { pages: [COUNT_PAGE_1, COUNT_PAGE_2] }),
      source("TURNOUT", "turnout", { pages: [TURNOUT_PAGE_CONSISTENT] }),
    ]);

    expect(result.findings).toEqual([]);
    expect(kinds(result.facts)).toContain("voters");
    expect(kinds(result.facts)).toContain("count-sheet-voters");
  });

  it("withholds both when they differ", () => {
    const result = extractElectionFacts(election(), [
      source("COUNT", "count", { pages: [COUNT_PAGE_1, COUNT_PAGE_2.replace("7,002", "7,003").replace("2 7,003", "3 7,003")] }),
      source("TURNOUT", "turnout", { pages: [TURNOUT_PAGE_CONSISTENT] }),
    ]);

    expect(result.findings.map((finding) => finding.code)).toEqual(["VOTERS_DIFFER_BETWEEN_SOURCES"]);
    expect(kinds(result.facts)).not.toContain("count-sheet-voters");
    expect(kinds(result.facts)).not.toContain("voters");
    // The rest of the two sheets is kept.
    expect(kinds(result.facts)).toContain("electorate");
    expect(kinds(result.facts)).toContain("candidate-votes");
  });
});

describe("early voting sheet", () => {
  it("reads the cumulative count and rate of the latest day of the current election", () => {
    const result = extractElectionFacts(election(), [source("EARLY_VOTING", "early", { pages: [EARLY_PAGE] })]);

    expect(result.findings).toEqual([]);
    expect(result.facts.map((fact) => [fact.kind, fact.valueNumber])).toEqual([
      ["early-voters-total", 231],
      ["early-voters-percent", 23.1],
    ]);
    expect(result.facts[0]?.note).toContain("11/14（土）");
  });

  it("reports a sheet without daily rows", () => {
    const result = extractElectionFacts(election(), [
      source("EARLY_VOTING", "early", { pages: ["令和８年11月15日執行愛媛県知事選挙における期日前投票の状況"] }),
    ]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["EARLY_VOTING_ROW_NOT_FOUND"]);
  });
});

describe("schedule page", () => {
  it("reads the three dates of the governor election row, not the city rows", () => {
    const result = extractElectionFacts(election(), [source("SCHEDULE", "schedule", { lines: SCHEDULE_LINES })]);

    expect(result.findings).toEqual([]);
    expect(result.facts.map((fact) => [fact.kind, fact.valueDate])).toEqual([
      ["announcement-date", "2026-10-29"],
      ["election-date", "2026-11-15"],
      ["term-end-date", "2026-11-30"],
    ]);
    expect(result.facts[0]?.locator).toEqual({ endLine: 2, kind: "text-lines", startLine: 2 });
  });

  it("accepts a header whose cells are on separate lines, as on the published page", () => {
    const lines = htmlToTextLines(`
      <h2>令和8年中の県選挙日程</h2>
      <table>
        <tr><th>選挙の種類</th></tr><tr><th>任期満了日</th></tr><tr><th>告示日</th></tr><tr><th>選挙期日</th></tr>
        <tr><td>愛媛県知事選挙</td><td>令和8年11月30日</td><td>令和8年10月29日</td><td>令和8年11月15日</td></tr>
      </table>`);
    const result = extractElectionFacts(election(), [source("SCHEDULE", "schedule", { lines })]);

    expect(result.findings).toEqual([]);
    expect(result.facts.map((fact) => fact.valueDate)).toEqual(["2026-10-29", "2026-11-15", "2026-11-30"]);
  });

  it("withholds the dates when the election date differs from the registry", () => {
    const lines = SCHEDULE_LINES.map((line) => line.replace("令和8年11月15日", "令和8年11月22日"));
    const result = extractElectionFacts(election(), [source("SCHEDULE", "schedule", { lines })]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["SCHEDULE_DATES_INCONSISTENT"]);
  });

  it("withholds the dates when the header row is missing", () => {
    const lines = SCHEDULE_LINES.slice(1);
    const result = extractElectionFacts(election(), [source("SCHEDULE", "schedule", { lines })]);

    expect(result.facts).toEqual([]);
    expect(result.findings.map((finding) => finding.code)).toEqual(["SCHEDULE_ROW_NOT_FOUND"]);
  });
});

describe("bulletin", () => {
  it("records the printed notices and that the body is not in the text layer", () => {
    const result = extractElectionFacts(election(), [source("BULLETIN", "bulletin", { pages: BULLETIN_PAGES })]);

    expect(result.findings).toEqual([]);
    expect(result.bulletinBody).toBe("NOT_IN_TEXT_LAYER");
    expect(result.facts.map((fact) => fact.factId)).toEqual([
      "bulletin.bulletin-notice.as-submitted",
      "bulletin.bulletin-notice.order-by-lot",
    ]);
  });

  it("notices a candidate's name in the text layer", () => {
    const pages = [`${BULLETIN_PAGES[0] ?? ""}\nテスト 乙 の政策`, BULLETIN_PAGES[1] ?? ""];
    const result = extractElectionFacts(election(), [source("BULLETIN", "bulletin", { pages })]);

    expect(result.bulletinBody).toBe("IN_TEXT_LAYER");
  });
});

describe("quoteIsFound", () => {
  it("is false when the quote is not at the locator", () => {
    const sheet = source("COUNT", "count", { pages: [COUNT_PAGE_1, COUNT_PAGE_2] });
    const fact = extractElectionFacts(election(), [sheet]).facts[0];
    if (fact === undefined) {
      throw new Error("no fact");
    }

    expect(quoteIsFound(fact, sheet)).toBe(true);
    expect(quoteIsFound({ ...fact, locator: { kind: "pdf-page", page: 2 } }, sheet)).toBe(false);
    expect(quoteIsFound({ ...fact, quote: "県 計 9,999" }, sheet)).toBe(false);
    expect(quoteIsFound({ ...fact, quote: "  " }, sheet)).toBe(false);
  });
});
