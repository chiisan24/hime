import type { Locator } from "@ehime-vote-navigator/contracts";
import type { RegisteredElection } from "@ehime-vote-navigator/domain";

import { normalizeForMatch, parseCount, parsePercent, reiwaToIsoDate } from "./officialText.js";

/*
 * Reads election facts out of official documents with fixed rules (no AI, no guessing).
 * Every fact keeps the exact fragment it was read from (`quote`) and where it is
 * (`locator`). A fact is kept only when its checks pass and its quote can be found
 * again in the source text; anything else becomes a finding and no fact.
 */

export const FACT_SOURCE_ROLES = ["SCHEDULE", "COUNT", "TURNOUT", "EARLY_VOTING", "BULLETIN"] as const;
export type FactSourceRole = (typeof FACT_SOURCE_ROLES)[number];

export const ELECTION_FACT_KINDS = [
  "announcement-date",
  "election-date",
  "term-end-date",
  "candidate-votes",
  "valid-votes",
  "invalid-votes",
  "total-ballots",
  "count-sheet-voters",
  "electorate",
  "voters",
  "abstentions",
  "turnout-percent",
  "previous-turnout-percent",
  "early-voters-total",
  "early-voters-percent",
  "bulletin-notice",
] as const;
export type ElectionFactKind = (typeof ELECTION_FACT_KINDS)[number];

export type ExtractedFact = Readonly<{
  candidateId: string | null;
  /** Names the rules and checks that accepted the fact. */
  checks: readonly string[];
  factId: string;
  kind: ElectionFactKind;
  locator: Locator;
  note: string | null;
  /** The fragment of the source text the fact was read from (NFKC, whitespace squashed). */
  quote: string;
  revision: string;
  sourceChecksum: string;
  sourceId: string;
  valueDate: string | null;
  valueNumber: number | null;
  valueText: string;
}>;

export type FactFinding = Readonly<{
  code: string;
  message: string;
  sourceId: string;
}>;

/** The text of one source: PDF page texts, or the lines of an HTML page. */
export type FactSource = Readonly<{
  /** HTML sources only: the visible text lines (`htmlToTextLines`). */
  lines?: readonly string[];
  /** PDF sources only: the text layer of each page. */
  pages?: readonly string[];
  revision: string;
  role: FactSourceRole;
  sourceChecksum: string;
  sourceId: string;
}>;

export type BulletinBody = "IN_TEXT_LAYER" | "NOT_IN_TEXT_LAYER" | "UNKNOWN";

export type FactExtraction = Readonly<{
  bulletinBody: BulletinBody;
  facts: readonly ExtractedFact[];
  findings: readonly FactFinding[];
}>;

const COLUMN_ORDER_NOTE =
  "候補者の列順は、PDFのテキスト上の見出し（氏名の並び）に基づく。紙面の列との対応は人が照合する。";
const NUMBER = "(\\d{1,3}(?:,\\d{3})*|\\d+)";
const PERCENT = "(\\d{1,3}\\.\\d{2})%";

function group(match: RegExpExecArray, index: number): string {
  return match[index] ?? "";
}

function numberOf(text: string): number {
  return parseCount(text) ?? Number.NaN;
}

type Draft = Readonly<{
  candidateId?: string;
  checks: readonly string[];
  kind: ElectionFactKind;
  locator: Locator;
  note?: string;
  quote: string;
  slug?: string;
  valueDate?: string;
  valueNumber?: number;
  valueText: string;
}>;

function toFact(source: FactSource, draft: Draft): ExtractedFact {
  const suffix = [draft.candidateId, draft.slug].filter((part) => part !== undefined).join("-");
  return {
    candidateId: draft.candidateId ?? null,
    checks: draft.checks,
    factId: `${source.sourceId}.${draft.kind}${suffix === "" ? "" : `.${suffix}`}`,
    kind: draft.kind,
    locator: draft.locator,
    note: draft.note ?? null,
    quote: draft.quote,
    revision: source.revision,
    sourceChecksum: source.sourceChecksum,
    sourceId: source.sourceId,
    valueDate: draft.valueDate ?? null,
    valueNumber: draft.valueNumber ?? null,
    valueText: draft.valueText,
  };
}

function page(source: FactSource, number: number): string {
  return normalizeForMatch(source.pages?.[number - 1] ?? "");
}

function pdfPage(number: number): Locator {
  return { kind: "pdf-page", page: number };
}

function finding(source: FactSource, code: string, message: string): FactFinding {
  return { code, message, sourceId: source.sourceId };
}

const ELECTION_HEADING = /令和(\d+)年(\d+)月(\d+)日執行 ?愛媛県知事選挙/u;

/** The document names this election: the date in its heading must equal the registered date. */
function identityFinding(
  source: FactSource,
  election: RegisteredElection,
  text: string,
): FactFinding | undefined {
  const match = ELECTION_HEADING.exec(text);
  if (match === null) {
    return finding(source, "ELECTION_HEADING_NOT_FOUND", "The election heading was not found in the document.");
  }
  const date = reiwaToIsoDate(group(match, 1), group(match, 2), group(match, 3));
  return date === election.electionDate
    ? undefined
    : finding(source, "ELECTION_DATE_MISMATCH", "The election date in the document differs from the registered election.");
}

function candidateOrder(
  election: RegisteredElection,
  text: string,
): readonly RegisteredElection["candidates"][number][] | undefined {
  const positioned = election.candidates.map((candidate) => ({
    candidate,
    index: Math.min(
      ...candidate.nameForms
        .map((form) => text.indexOf(normalizeForMatch(form)))
        .filter((position) => position >= 0),
    ),
  }));
  if (positioned.some(({ index }) => !Number.isFinite(index))) {
    return undefined;
  }
  return positioned.sort((left, right) => left.index - right.index).map(({ candidate }) => candidate);
}

function extractCount(source: FactSource, election: RegisteredElection): FactExtraction {
  const findings: FactFinding[] = [];
  const facts: ExtractedFact[] = [];
  const first = page(source, 1);
  const second = page(source, 2);

  const identity = identityFinding(source, election, `${first} ${second}`);
  if (identity !== undefined) {
    return { bulletinBody: "UNKNOWN", facts, findings: [identity] };
  }
  const order = candidateOrder(election, first);
  if (order === undefined) {
    return {
      bulletinBody: "UNKNOWN",
      facts,
      findings: [finding(source, "COUNT_CANDIDATES_NOT_FOUND", "Not every registered candidate name is in the count sheet.")],
    };
  }

  const columns = Array.from({ length: order.length + 1 }, () => NUMBER).join(" ");
  const votesRow = new RegExp(`県 計 ${columns}(?= |$)`, "u").exec(first);
  if (votesRow === null) {
    return {
      bulletinBody: "UNKNOWN",
      facts,
      findings: [finding(source, "COUNT_VOTES_ROW_NOT_FOUND", "The prefecture total row of the candidates' votes was not found.")],
    };
  }
  const votes = order.map((_, index) => numberOf(group(votesRow, index + 1)));
  const total = numberOf(group(votesRow, order.length + 1));
  const sum = votes.reduce((left, right) => left + right, 0);
  if (votes.some(Number.isNaN) || sum !== total) {
    return {
      bulletinBody: "UNKNOWN",
      facts,
      findings: [finding(source, "COUNT_VOTES_SUM_MISMATCH", "The candidates' votes do not add up to the total on the same row.")],
    };
  }
  order.forEach((candidate, index) => {
    facts.push(
      toFact(source, {
        candidateId: candidate.candidateId,
        checks: ["row-anchor:県 計", "sum-of-candidates-equals-total"],
        kind: "candidate-votes",
        locator: pdfPage(1),
        note: COLUMN_ORDER_NOTE,
        quote: votesRow[0],
        valueNumber: votes[index] ?? 0,
        valueText: group(votesRow, index + 1),
      }),
    );
  });

  const summaryRow = new RegExp(
    `県 計 ${NUMBER} (\\d+\\.\\d{3}) ${NUMBER} ${NUMBER} ${NUMBER} ${NUMBER} (\\d{1,3}\\.\\d{2})% ${NUMBER} ${NUMBER} ${NUMBER}`,
    "u",
  ).exec(second);
  if (summaryRow === null) {
    findings.push(finding(source, "COUNT_SUMMARY_ROW_NOT_FOUND", "The prefecture total row of valid, invalid and total votes was not found."));
  } else {
    const candidatesTotal = numberOf(group(summaryRow, 1));
    const noCandidate = numberOf(group(summaryRow, 3));
    const valid = numberOf(group(summaryRow, 4));
    const invalid = numberOf(group(summaryRow, 5));
    const ballots = numberOf(group(summaryRow, 6));
    const rejected = numberOf(group(summaryRow, 8));
    const other = numberOf(group(summaryRow, 9));
    const voters = numberOf(group(summaryRow, 10));
    const sound =
      candidatesTotal === total &&
      valid === candidatesTotal + noCandidate &&
      valid + invalid === ballots &&
      ballots + rejected + other === voters;
    if (!sound) {
      findings.push(finding(source, "COUNT_SUMMARY_INCONSISTENT", "The valid, invalid and total votes are not consistent with each other or with the candidates' votes."));
    } else {
      const checks = ["row-anchor:県 計", "valid-plus-invalid-equals-total", "candidates-total-matches-page-1"];
      const draft = (kind: ElectionFactKind, text: string, value: number): Draft => ({
        checks,
        kind,
        locator: pdfPage(2),
        quote: summaryRow[0],
        valueNumber: value,
        valueText: text,
      });
      facts.push(
        toFact(source, draft("valid-votes", group(summaryRow, 4), valid)),
        toFact(source, draft("invalid-votes", group(summaryRow, 5), invalid)),
        toFact(source, draft("total-ballots", group(summaryRow, 6), ballots)),
        toFact(source, draft("count-sheet-voters", group(summaryRow, 10), voters)),
      );
    }
  }

  return { bulletinBody: "UNKNOWN", facts, findings };
}

function extractTurnout(source: FactSource, election: RegisteredElection): FactExtraction {
  const text = page(source, 1);
  const identity = identityFinding(source, election, text);
  if (identity !== undefined) {
    return { bulletinBody: "UNKNOWN", facts: [], findings: [identity] };
  }

  const numbers = Array.from({ length: 9 }, () => NUMBER).join(" ");
  const percents = Array.from({ length: 6 }, () => PERCENT).join(" ");
  const row = new RegExp(`県 計 ${numbers} ${percents}`, "u").exec(text);
  if (row === null) {
    return {
      bulletinBody: "UNKNOWN",
      facts: [],
      findings: [finding(source, "TURNOUT_ROW_NOT_FOUND", "The prefecture total row of electors and turnout was not found.")],
    };
  }
  const electorate = numberOf(group(row, 3));
  const voters = numberOf(group(row, 6));
  const abstentions = numberOf(group(row, 9));
  const turnout = parsePercent(group(row, 12));
  const previous = parsePercent(group(row, 15));
  const computed = Math.round((voters / electorate) * 10_000) / 100;
  if (
    [electorate, voters, abstentions].some(Number.isNaN) ||
    turnout === undefined ||
    previous === undefined ||
    electorate - voters !== abstentions ||
    Math.abs(computed - turnout) > 0.005
  ) {
    return {
      bulletinBody: "UNKNOWN",
      facts: [],
      findings: [finding(source, "TURNOUT_INCONSISTENT", "Electors, voters, abstentions and turnout on the total row are not consistent.")],
    };
  }

  const checks = ["row-anchor:県 計", "electorate-minus-voters-equals-abstentions", "turnout-matches-voters-over-electorate"];
  const draft = (kind: ElectionFactKind, valueText: string, valueNumber: number, note?: string): Draft => ({
    checks,
    kind,
    locator: pdfPage(1),
    ...(note === undefined ? {} : { note }),
    quote: row[0],
    valueNumber,
    valueText,
  });
  return {
    bulletinBody: "UNKNOWN",
    facts: [
      toFact(source, draft("electorate", group(row, 3), electorate)),
      toFact(source, draft("voters", group(row, 6), voters)),
      toFact(source, draft("abstentions", group(row, 9), abstentions)),
      toFact(source, draft("turnout-percent", `${group(row, 12)}%`, turnout)),
      toFact(source, draft("previous-turnout-percent", `${group(row, 15)}%`, previous, "前回（令和4年）の投票率として同じ書類に記載された値。")),
    ],
    findings: [],
  };
}

function extractEarlyVoting(source: FactSource, election: RegisteredElection): FactExtraction {
  const text = page(source, 1);
  const identity = identityFinding(source, election, text);
  if (identity !== undefined) {
    return { bulletinBody: "UNKNOWN", facts: [], findings: [identity] };
  }

  const rows = [
    ...text.matchAll(
      new RegExp(`(\\d{1,2})日目 ${NUMBER} (\\d{1,2}/\\d{1,2}) \\((.)\\) ${NUMBER} ${NUMBER} (\\d{1,2}\\.\\d)`, "gu"),
    ),
  ];
  const latest = rows.reduce<RegExpMatchArray | undefined>(
    (best, row) => (best === undefined || Number(row[1]) > Number(best[1]) ? row : best),
    undefined,
  );
  if (latest === undefined) {
    return {
      bulletinBody: "UNKNOWN",
      facts: [],
      findings: [finding(source, "EARLY_VOTING_ROW_NOT_FOUND", "The daily early-voting rows were not found.")],
    };
  }
  const daily = numberOf(latest[5] ?? "");
  const cumulative = numberOf(latest[6] ?? "");
  const percent = Number(latest[7]);
  if (Number.isNaN(daily) || Number.isNaN(cumulative) || cumulative < daily || !Number.isFinite(percent)) {
    return {
      bulletinBody: "UNKNOWN",
      facts: [],
      findings: [finding(source, "EARLY_VOTING_INCONSISTENT", "The latest early-voting row is not consistent.")],
    };
  }
  const checks = ["latest-day-row", "cumulative-not-less-than-daily"];
  const until = `${latest[3] ?? ""}（${latest[4] ?? ""}）`;
  return {
    bulletinBody: "UNKNOWN",
    facts: [
      toFact(source, {
        checks,
        kind: "early-voters-total",
        locator: pdfPage(1),
        note: `${until}までの累計。不在者投票は含まない。`,
        quote: latest[0],
        valueNumber: cumulative,
        valueText: latest[6] ?? "",
      }),
      toFact(source, {
        checks,
        kind: "early-voters-percent",
        locator: pdfPage(1),
        note: `${until}までの累計が選挙人名簿登録者数に占める割合。`,
        quote: latest[0],
        valueNumber: percent,
        valueText: `${latest[7] ?? ""}%`,
      }),
    ],
    findings: [],
  };
}

const BULLETIN_NOTICES: readonly Readonly<{ sentence: string; slug: string }>[] = [
  { sentence: "この選挙公報は、候補者から提出された原稿をそのまま印刷したものです", slug: "as-submitted" },
  { sentence: "掲載順序は、くじで定めたものであり、立候補の届出順ではありません", slug: "order-by-lot" },
];

function extractBulletin(source: FactSource, election: RegisteredElection): FactExtraction {
  const pages = source.pages ?? [];
  const first = page(source, 1);
  const identity = identityFinding(source, election, first);
  if (identity !== undefined) {
    return { bulletinBody: "UNKNOWN", facts: [], findings: [identity] };
  }

  const facts = BULLETIN_NOTICES.flatMap(({ sentence, slug }): ExtractedFact[] =>
    first.includes(sentence)
      ? [
          toFact(source, {
            checks: ["sentence-found-in-text-layer"],
            kind: "bulletin-notice",
            locator: pdfPage(1),
            quote: sentence,
            slug,
            valueText: sentence,
          }),
        ]
      : [],
  );
  const named = pages.some((text) =>
    election.candidates.some((candidate) =>
      candidate.nameForms.some((form) => normalizeForMatch(text).includes(normalizeForMatch(form))),
    ),
  );
  return {
    bulletinBody: named ? "IN_TEXT_LAYER" : "NOT_IN_TEXT_LAYER",
    facts,
    findings: [],
  };
}

const SCHEDULE_HEADER = "選挙の種類 任期満了日 告示日 選挙期日";
const SCHEDULE_HEADER_WINDOW = 5;
const SCHEDULE_ROW =
  /^愛媛県知事選挙 令和(\d+)年(\d+)月(\d+)日 令和(\d+)年(\d+)月(\d+)日 令和(\d+)年(\d+)月(\d+)日(?: |$)/u;

function extractSchedule(source: FactSource, election: RegisteredElection): FactExtraction {
  const lines = (source.lines ?? []).map(normalizeForMatch);
  const rowIndex = lines.findIndex((line) => SCHEDULE_ROW.test(line));
  const row = rowIndex < 0 ? null : SCHEDULE_ROW.exec(lines[rowIndex] ?? "");
  // The header cells may be one line each (as on the real page) or one line in total.
  const headerFound =
    rowIndex >= 0 &&
    lines
      .slice(Math.max(0, rowIndex - SCHEDULE_HEADER_WINDOW), rowIndex)
      .join(" ")
      .includes(SCHEDULE_HEADER);
  if (!headerFound || row === null) {
    return {
      bulletinBody: "UNKNOWN",
      facts: [],
      findings: [finding(source, "SCHEDULE_ROW_NOT_FOUND", "The governor election row of the schedule table was not found.")],
    };
  }

  const dates = [1, 4, 7].map((start) => reiwaToIsoDate(group(row, start), group(row, start + 1), group(row, start + 2)));
  const [termEnd, announcement, electionDay] = dates;
  if (termEnd === undefined || announcement === undefined || electionDay === undefined) {
    return {
      bulletinBody: "UNKNOWN",
      facts: [],
      findings: [finding(source, "SCHEDULE_DATE_INVALID", "A date in the schedule row does not exist.")],
    };
  }
  if (electionDay !== election.electionDate || !(announcement < electionDay && electionDay <= termEnd)) {
    return {
      bulletinBody: "UNKNOWN",
      facts: [],
      findings: [finding(source, "SCHEDULE_DATES_INCONSISTENT", "The schedule dates differ from the registered election or are out of order.")],
    };
  }

  const locator: Locator = { endLine: rowIndex + 1, kind: "text-lines", startLine: rowIndex + 1 };
  const checks = ["table-header-found", "election-date-matches-registry", "announcement-before-election-before-term-end"];
  const quote = lines[rowIndex] ?? "";
  const date = (kind: ElectionFactKind, value: string, label: string): Draft => ({
    checks,
    kind,
    locator,
    note: `${label}（表の見出しの列順に基づく）`,
    quote,
    valueDate: value,
    valueText: value,
  });
  return {
    bulletinBody: "UNKNOWN",
    facts: [
      toFact(source, date("announcement-date", announcement, "告示日")),
      toFact(source, date("election-date", electionDay, "選挙期日")),
      toFact(source, date("term-end-date", termEnd, "任期満了日")),
    ],
    findings: [],
  };
}

/** True when the fact's quote is found again at its locator in the source text. */
export function quoteIsFound(fact: ExtractedFact, source: FactSource): boolean {
  const quote = normalizeForMatch(fact.quote);
  if (quote === "") {
    return false;
  }
  if (fact.locator.kind === "pdf-page") {
    return page(source, fact.locator.page).includes(quote);
  }
  if (fact.locator.kind === "text-lines") {
    const { endLine, startLine } = fact.locator;
    const scope = (source.lines ?? []).slice(startLine - 1, endLine).map(normalizeForMatch).join(" ");
    return scope.includes(quote);
  }
  return false;
}

/**
 * Applies the fixed rules of each source's role. Facts whose quote cannot be found
 * again are dropped with a finding. The candidates are read only from the registry.
 */
export function extractElectionFacts(
  election: RegisteredElection,
  sources: readonly FactSource[],
): FactExtraction {
  const facts: ExtractedFact[] = [];
  const findings: FactFinding[] = [];
  let bulletinBody: BulletinBody = "UNKNOWN";

  for (const source of sources) {
    const extraction =
      source.role === "COUNT"
        ? extractCount(source, election)
        : source.role === "TURNOUT"
          ? extractTurnout(source, election)
          : source.role === "EARLY_VOTING"
            ? extractEarlyVoting(source, election)
            : source.role === "BULLETIN"
              ? extractBulletin(source, election)
              : extractSchedule(source, election);

    findings.push(...extraction.findings);
    if (source.role === "BULLETIN") {
      bulletinBody = extraction.bulletinBody;
    }
    for (const fact of extraction.facts) {
      if (quoteIsFound(fact, source)) {
        facts.push(fact);
      } else {
        findings.push(finding(source, "QUOTE_NOT_FOUND", `The quote of ${fact.factId} was not found again in the source text.`));
      }
    }
  }

  // The number of voters is written in two documents; they must agree.
  const turnoutVoters = facts.find((fact) => fact.kind === "voters");
  const sheetVoters = facts.find((fact) => fact.kind === "count-sheet-voters");
  if (turnoutVoters !== undefined && sheetVoters !== undefined && turnoutVoters.valueNumber !== sheetVoters.valueNumber) {
    findings.push({
      code: "VOTERS_DIFFER_BETWEEN_SOURCES",
      message: "The number of voters differs between the turnout sheet and the count sheet, so both facts are withheld.",
      sourceId: turnoutVoters.sourceId,
    });
    return {
      bulletinBody,
      facts: facts.filter((fact) => fact.kind !== "voters" && fact.kind !== "count-sheet-voters"),
      findings,
    };
  }

  return { bulletinBody, facts, findings };
}
