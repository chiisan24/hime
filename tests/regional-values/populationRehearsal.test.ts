import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { COMPUTED_AGGREGATIONS, DERIVED_OPERATIONS, FactMethodSchema } from "@ehime-vote-navigator/contracts";
import type { RealFact } from "@ehime-vote-navigator/contracts";
import { afterEach, describe, expect, it } from "vitest";

import { runRegionalValuesCli } from "../../apps/api/src/regional-values/cli.js";
import { readRealFacts } from "../../apps/api/src/regional-values/intake/factValue.js";
import { createBuildWorkspace } from "../harness/regional-values/buildWorkspace.js";
import type { BuildWorkspace } from "../harness/regional-values/buildWorkspace.js";
import { createClock } from "../harness/regional-values/draftSupport.js";
import { FAST_OPERATIONS, FICTIONAL_LICENSE, createIntakeWorld, expectedOf } from "../harness/regional-values/intakeSupport.js";
import type { IntakeWorld } from "../harness/regional-values/intakeSupport.js";
import { encodeUtf8 } from "../harness/regional-values/shiftJis.js";

/**
 * A rehearsal of the first fact items of the population theme (`records/population-verification-plan.md`), with two fictional files in
 * the shape of the municipal standard data set 地域・年齢別人口 (one row for an area, one column for a sex and a band of five years). No
 * real file is read and nothing reaches a network: the files are made in a temporary workspace, and the test is the person who answers the
 * questions of `verify-fact`.
 *
 * What it shows, with the commands that exist now (D43) and no change of code:
 *  - P1 (the population of an area) is a sum of one column over the rows of that area, and P4 (its change from one year to another) is a
 *    percent change of two verified P1 of the same area and the same definition. A ratio of two columns (people for a household) is also
 *    possible.
 *  - P2 (the population of 0 to 14, 15 to 64 and 65 and over) is a sum of several columns of one row: no method of a fact item says that
 *    (`SUM_COLUMN` adds one column, a derived fact item has two operands), so P2 and P3 (a share of P2) cannot be made from such a file
 *    without a change of the methods, which is a decision of a person.
 *  - The same request makes nothing new before the verification, a fact item is computed again from the original when it is verified,
 *    and a verified fact item is never made again (the request is refused, and the verification is kept).
 */

const FIXED_NOW = new Date("2026-11-30T01:00:00.000Z");

const AGE_BANDS = [
  "0-4歳",
  "5-9歳",
  "10-14歳",
  "15-19歳",
  "20-24歳",
  "25-29歳",
  "30-34歳",
  "35-39歳",
  "40-44歳",
  "45-49歳",
  "50-54歳",
  "55-59歳",
  "60-64歳",
  "65-69歳",
  "70-74歳",
  "75-79歳",
  "80-84歳",
  "85歳以上",
] as const;

/**
 * The columns, in the order that a page of a city that follows the standard format shows them. The columns of the file of the city that
 * the plan names are not known until a person opens it.
 */
const HEADER = [
  "全国地方公共団体コード",
  "地域コード",
  "地方公共団体名",
  "調査年月日",
  "地域名",
  "総人口",
  "男性",
  "女性",
  ...AGE_BANDS.flatMap((band) => [`${band}の男性`, `${band}の女性`]),
  "世帯数",
  "備考",
] as const;

type Area = Readonly<{ code: string; name: string; total: number; households: number }>;

/** Fictional areas of a fictional city, with numbers that make the derived values exact. */
const AREAS: Readonly<Record<2020 | 2026, readonly Area[]>> = {
  2020: [
    { code: "001", name: "あおば地区", total: 2000, households: 790 },
    { code: "002", name: "みなと地区", total: 1500, households: 660 },
    { code: "003", name: "やまて地区", total: 800, households: 430 },
  ],
  2026: [
    { code: "001", name: "あおば地区", total: 1950, households: 780 },
    { code: "002", name: "みなと地区", total: 1380, households: 640 },
    { code: "003", name: "やまて地区", total: 720, households: 410 },
  ],
};

/** Splits a count into the eighteen bands, the rest in the last band. */
function bandsOf(count: number): number[] {
  const base = Math.floor(count / AGE_BANDS.length);
  return AGE_BANDS.map((_, index) => (index === AGE_BANDS.length - 1 ? count - base * (AGE_BANDS.length - 1) : base));
}

function rowOf(area: Area, surveyDate: string): string[] {
  const male = Math.floor(area.total / 2);
  const female = area.total - male;
  const males = bandsOf(male);
  const females = bandsOf(female);
  return [
    "999999",
    area.code,
    "架空県架空市",
    surveyDate,
    area.name,
    String(area.total),
    String(male),
    String(female),
    ...males.flatMap((value, index) => [String(value), String(females[index] ?? 0)]),
    String(area.households),
    "",
  ];
}

/** With CRLF, as many files of the publishers are: the expansion `csv-lines-v1` makes the text LF. */
function populationCsv(year: 2020 | 2026): Uint8Array {
  const surveyDate = `${year}-04-01`;
  const lines = [HEADER.join(","), ...AREAS[year].map((area) => rowOf(area, surveyDate).join(","))];
  return encodeUtf8(`${lines.join("\r\n")}\r\n`);
}

function intakeRequestOf(year: 2020 | 2026, bytes: Uint8Array): Record<string, unknown> {
  const surveyDate = `${year}-04-01`;
  const url = `https://example.org/dataset/population-${year}`;
  return {
    sourceId: `fictional-population-${year}`,
    file: `inbox/population-${year}.csv`,
    reference: { kind: "url", url },
    publisher: "架空市",
    publishedOn: surveyDate,
    retrievedAt: "2026-11-30T00:00:00Z",
    license: FICTIONAL_LICENSE,
    catalog: { name: "架空県オープンデータカタログ", datasetId: `fictional-population-${year}` },
    // A CSV that is published as it is: the expected original is the CSV itself, and there is no conversion.
    expectedOriginal: expectedOf(bytes),
    dataset: {
      title: `架空市の地域・年齢別人口（${surveyDate}時点）`,
      sourceUrl: url,
      surveyDate,
      updatedOn: surveyDate,
      coverageArea: "架空市",
      themeIds: ["POPULATION_REVITALIZATION"],
    },
  };
}

function sumWhere(column: string, areaName: string): Record<string, unknown> {
  return { kind: "COMPUTED", aggregation: "SUM_COLUMN", column, whereColumn: "地域名", equals: areaName, description: `地域名が${areaName}の行の${column}` };
}

/** P1: the population of one area at one survey date. */
function populationOf(year: 2020 | 2026): Record<string, unknown> {
  return {
    kind: "COMPUTED",
    factId: `pop-aoba-${year}`,
    sourceId: `fictional-population-${year}`,
    method: sumWhere("総人口", "あおば地区"),
    surveyDate: `${year}-04-01`,
    area: "架空市あおば地区",
    subject: "総人口",
    unit: "人",
  };
}

const CITY_2026 = {
  kind: "COMPUTED",
  factId: "pop-city-2026",
  sourceId: "fictional-population-2026",
  method: { kind: "COMPUTED", aggregation: "SUM_COLUMN", column: "総人口", whereColumn: null, equals: null, description: "すべての地域の総人口の合計" },
  surveyDate: "2026-04-01",
  area: "架空市",
  subject: "総人口",
  unit: "人",
};

const HOUSEHOLDS_2026 = {
  kind: "COMPUTED",
  factId: "households-aoba-2026",
  sourceId: "fictional-population-2026",
  method: sumWhere("世帯数", "あおば地区"),
  surveyDate: "2026-04-01",
  area: "架空市あおば地区",
  subject: "世帯数",
  unit: "世帯",
};

/** P4: the change of P1 from the earlier survey to the later one (the later value first). */
const CHANGE = {
  kind: "DERIVED",
  factId: "pop-aoba-change",
  operation: "PERCENT_CHANGE",
  operandFactIds: ["pop-aoba-2026", "pop-aoba-2020"],
  subject: "総人口の変化率",
  description: "後の時点の値から前の時点の値を引き、前の時点の値で割る",
};

const PER_HOUSEHOLD = {
  kind: "DERIVED",
  factId: "people-per-household-aoba-2026",
  operation: "RATIO",
  operandFactIds: ["pop-aoba-2026", "households-aoba-2026"],
  unitPair: { numerator: "人", denominator: "世帯" },
  subject: "世帯あたりの人数",
  description: "総人口を世帯数で割る",
};

type Rehearsal = Readonly<{ workspace: BuildWorkspace; world: IntakeWorld }>;

let rehearsal: Rehearsal | undefined;

afterEach(async () => {
  await rehearsal?.world.remove();
  await rehearsal?.workspace.remove();
  rehearsal = undefined;
});

function ctx(): Rehearsal {
  if (rehearsal === undefined) {
    throw new Error("prepare the workspace first");
  }
  return rehearsal;
}

async function put(path: string, content: unknown): Promise<void> {
  const absolute = join(ctx().workspace.root, ...path.split("/"));
  await mkdir(dirname(absolute), { recursive: true });
  await writeFile(absolute, content instanceof Uint8Array || typeof content === "string" ? content : JSON.stringify(content));
}

async function prepare(): Promise<Rehearsal> {
  const workspace = await createBuildWorkspace();
  const world = await createIntakeWorld({ base: workspace.root });
  rehearsal = { workspace, world };
  return rehearsal;
}

type Run = Readonly<{ exitCode: number; lines: string[] }>;

/** One command. `answers` are the answers of the person to the questions of `verify-fact` (the answer is no after them). */
async function cli(argv: readonly string[], answers: readonly boolean[] = []): Promise<Run> {
  const lines: string[] = [];
  let asked = 0;
  const exitCode = await runRegionalValuesCli(argv, {
    workspaceRoot: ctx().workspace.root,
    io: {
      write: (line) => lines.push(line),
      confirm: () => {
        asked += 1;
        return Promise.resolve(answers[asked - 1] === true);
      },
    },
    now: createClock(FIXED_NOW.toISOString(), 1_000),
    logWriter: () => undefined,
    real: { operations: FAST_OPERATIONS },
    verifyFact: { operations: FAST_OPERATIONS },
  });
  return { exitCode, lines };
}

async function takeIn(year: 2020 | 2026): Promise<Run> {
  const bytes = populationCsv(year);
  await put(`inbox/population-${year}.csv`, bytes);
  await put(`inbox/intake-${year}.json`, intakeRequestOf(year, bytes));
  return cli(["real", "intake", "csv", "--request", `inbox/intake-${year}.json`]);
}

async function createFact(request: Readonly<Record<string, unknown>>): Promise<Run> {
  const name = String(request.factId);
  await put(`inbox/fact-${name}.json`, request);
  return cli(["real", "fact", "create", "--request", `inbox/fact-${name}.json`]);
}

async function factsById(): Promise<ReadonlyMap<string, RealFact>> {
  const facts = await readRealFacts(ctx().world.store);
  if (!facts.ok) {
    throw new Error("the fact items were expected to be readable");
  }
  return new Map(facts.value.map((fact) => [fact.factId, fact]));
}

/** The person compares what `verify-fact` shows with the original, and says yes twice. */
async function verify(factId: string): Promise<Run> {
  const run = await cli(["verify-fact", factId, "--verifier", "verifier-1"], [true, true]);
  expect(run.exitCode, run.lines.join(" | ")).toBe(0);
  expect(run.lines.at(-1)).toBe(`code=VERIFY_OK factId=${factId}`);
  return run;
}

describe("the first fact items of the population theme, with fictional files of the standard shape", () => {
  it("makes P1 and P4 (and a ratio of two columns) with the commands that exist, verified by a person, and never makes a fact item twice", async () => {
    await prepare();

    // 1. [command] The two files are taken in as they are published (CSV, UTF-8, CRLF): no conversion, one ledger for each.
    for (const year of [2026, 2020] as const) {
      const taken = await takeIn(year);
      expect(taken.exitCode, taken.lines.join(" | ")).toBe(0);
      expect(taken.lines[0]).toContain("code=INTAKE_OK status=CREATED");
      expect(taken.lines[0]).toContain("encoding=UTF-8");
      expect(taken.lines[0]).toContain(`rows=3 columns=${HEADER.length}`);
      // 備考 is blank in each row: a blank cell is a missing value, not a zero.
      expect(taken.lines[0]).toContain("blankCells=3");
      expect(taken.lines[0]).toContain("ledger=CREATED");
    }
    expect(HEADER).toHaveLength(46);

    // 2. [command] P1 of both years, the population of the city, and the households: PROVISIONAL, with the value of the original.
    const expected: Readonly<Record<string, Readonly<{ amount: number; unit: string }>>> = {
      "pop-aoba-2026": { amount: 1950, unit: "人" },
      "pop-aoba-2020": { amount: 2000, unit: "人" },
      "pop-city-2026": { amount: 1950 + 1380 + 720, unit: "人" },
      "households-aoba-2026": { amount: 780, unit: "世帯" },
    };
    for (const request of [populationOf(2026), populationOf(2020), CITY_2026, HOUSEHOLDS_2026]) {
      const made = await createFact(request);
      expect(made.exitCode, made.lines.join(" | ")).toBe(0);
      expect(made.lines[0]).toContain("status=CREATED");
      expect(made.lines[0]).toContain("verification=PROVISIONAL");
    }
    const provisional = await factsById();
    for (const [factId, value] of Object.entries(expected)) {
      expect(provisional.get(factId)?.value, factId).toEqual(value);
      expect(provisional.get(factId)?.verification.status, factId).toBe("PROVISIONAL");
    }
    expect((await cli(["real", "fact", "status"])).exitCode).toBe(1);
    // The same request again computes the same value from the same original, and writes nothing new.
    const again = await createFact(populationOf(2026));
    expect(again.exitCode, again.lines.join(" | ")).toBe(0);
    expect(again.lines[0]).toContain("status=UNCHANGED");

    // 3. [person] Each value is computed again from the original and shown next to the stored one; two yes verify it.
    const shown = await verify("pop-aoba-2026");
    expect(shown.lines).toContain("stored amount=1950 unit=人");
    expect(shown.lines).toContain("recomputed amount=1950 unit=人 missingCount=0 duplicatesRemoved=0");
    for (const factId of ["pop-aoba-2020", "pop-city-2026", "households-aoba-2026"]) {
      await verify(factId);
    }

    // 4. [command, then person] P4 and the ratio are derived from verified values, and are verified in their turn.
    for (const request of [CHANGE, PER_HOUSEHOLD]) {
      const made = await createFact(request);
      expect(made.exitCode, made.lines.join(" | ")).toBe(0);
    }
    const derived = await factsById();
    // (1950 − 2000) / 2000 × 100 = −2.5 and 1950 / 780 = 2.5: exact, so the rounding of the derived values does not matter here.
    expect(derived.get("pop-aoba-change")?.value).toEqual({ amount: -2.5, unit: "%" });
    expect(derived.get("people-per-household-aoba-2026")?.value).toEqual({ amount: 2.5, unit: "人/世帯" });
    // The sentence of a change over time names both survey years (FACT_COMPARISON_INVALID otherwise).
    const changeSentence = derived.get("pop-aoba-change")?.sentence ?? "";
    expect(changeSentence).toContain("架空市あおば地区");
    expect(changeSentence).toMatch(/2020|令和2/u);
    expect(changeSentence).toMatch(/2026|令和8/u);
    for (const factId of ["pop-aoba-change", "people-per-household-aoba-2026"]) {
      await verify(factId);
    }
    expect((await cli(["real", "fact", "status"])).lines.at(-1)).toBe("code=FACT_STATUS_OK count=6");

    // 5. A verified fact item is never made again: the same request is refused (a fact item is not overwritten), and it stays verified.
    const refused = await createFact(populationOf(2026));
    expect(refused.exitCode).toBe(1);
    expect(refused.lines[0]).toBe("code=FACT_CREATE_FAILED reason=FACT_EXISTS");
    expect((await factsById()).get("pop-aoba-2026")?.verification.status).toBe("VERIFIED");
  });

  it("has no method for P2 and P3: one column is summed at a time, and a derived value has two operands", async () => {
    await prepare();
    await takeIn(2026);

    // The kinds of computation and of derivation that a fact item can have.
    expect([...COMPUTED_AGGREGATIONS]).toEqual(["COUNT_ROWS", "COUNT_ROWS_WHERE", "SUM_COLUMN"]);
    expect([...DERIVED_OPERATIONS]).toEqual(["RATIO", "DIFFERENCE", "PERCENT_CHANGE"]);

    // 0 to 14 years old is six columns of one row (three bands, two sexes). A method takes one column, not a list of them.
    const children = { ...sumWhere("0-4歳の男性", "あおば地区"), column: ["0-4歳の男性", "0-4歳の女性", "5-9歳の男性", "5-9歳の女性", "10-14歳の男性", "10-14歳の女性"] };
    expect(FactMethodSchema.safeParse(children).success).toBe(false);

    // Nor can three or more fact items be added up: a derived fact item has exactly two operands.
    const added = await createFact({
      kind: "DERIVED",
      factId: "children-aoba-2026",
      operation: "DIFFERENCE",
      operandFactIds: ["a", "b", "c"],
      subject: "年少人口",
      description: "三つの値を足す",
    });
    expect(added.exitCode).toBe(1);
    expect(added.lines[0]).toMatch(/^code=REQUEST_INVALID/u);
    expect((await factsById()).size).toBe(0);
  });
});
