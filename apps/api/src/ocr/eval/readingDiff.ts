import { normaliseForScoring } from "../cer.js";

/**
 * Says what is wrong with one reading, character by character, in the order of reading: what was left out,
 * what was read as another character, and what was added that the original does not have. The scores of a
 * comparison say how much is wrong; this says what, so that a person can look at each case.
 *
 * Both texts are normalised as the scorer does (NFKC, no whitespace). The alignment is a shortest edit script,
 * so a reading in another order shows up as many omissions and additions, which is what it is for a reader.
 */

export type DiffSegmentKind = "ADDED" | "MISREAD" | "OMITTED";

export type DiffSegment = Readonly<{
  /** What the engine wrote here. Empty for an omission. */
  actual: string;
  /** What the original has here. Empty for an addition. */
  expected: string;
  kind: DiffSegmentKind;
}>;

export type ReadingDiff = Readonly<{
  /** Characters that the original does not have. */
  added: number;
  /** Characters read as another character. */
  misread: number;
  /** Characters of the original that the reading lacks. */
  omitted: number;
  segments: readonly DiffSegment[];
  /** `■` in the reading: places where the engine said that it could not read. */
  unreadableMarks: number;
}>;

/** Largest table of the alignment (reference length x reading length). A longer pair is not diffed. */
const MAX_TABLE_CELLS = 1_000_000;

const UNREADABLE = "■";

type Operation = Readonly<{ actual?: string; expected?: string; kind: "DELETE" | "INSERT" | "MATCH" | "SUBSTITUTE" }>;

function align(expected: readonly string[], actual: readonly string[]): Operation[] {
  const rows = expected.length + 1;
  const columns = actual.length + 1;
  const distance = new Uint32Array(rows * columns);
  const at = (row: number, column: number): number => row * columns + column;
  for (let row = 0; row < rows; row += 1) {
    distance[at(row, 0)] = row;
  }
  for (let column = 0; column < columns; column += 1) {
    distance[at(0, column)] = column;
  }
  for (let row = 1; row < rows; row += 1) {
    for (let column = 1; column < columns; column += 1) {
      const cost = expected[row - 1] === actual[column - 1] ? 0 : 1;
      distance[at(row, column)] = Math.min(
        (distance[at(row - 1, column - 1)] ?? 0) + cost,
        (distance[at(row - 1, column)] ?? 0) + 1,
        (distance[at(row, column - 1)] ?? 0) + 1,
      );
    }
  }

  const reversed: Operation[] = [];
  let row = expected.length;
  let column = actual.length;
  while (row > 0 || column > 0) {
    const here = distance[at(row, column)] ?? 0;
    if (row > 0 && column > 0) {
      const same = expected[row - 1] === actual[column - 1];
      if (here === (distance[at(row - 1, column - 1)] ?? 0) + (same ? 0 : 1)) {
        reversed.push(
          same
            ? { kind: "MATCH" }
            : { actual: actual[column - 1] ?? "", expected: expected[row - 1] ?? "", kind: "SUBSTITUTE" },
        );
        row -= 1;
        column -= 1;
        continue;
      }
    }
    if (row > 0 && here === (distance[at(row - 1, column)] ?? 0) + 1) {
      reversed.push({ expected: expected[row - 1] ?? "", kind: "DELETE" });
      row -= 1;
    } else {
      reversed.push({ actual: actual[column - 1] ?? "", kind: "INSERT" });
      column -= 1;
    }
  }
  return reversed.reverse();
}

/** `undefined` when the two texts are too long to be aligned. */
export function diffReadings(reference: string, reading: string): ReadingDiff | undefined {
  const expected = normaliseForScoring(reference);
  const actual = normaliseForScoring(reading);
  if ((expected.length + 1) * (actual.length + 1) > MAX_TABLE_CELLS) {
    return undefined;
  }

  const operations = align(expected, actual);
  const segments: DiffSegment[] = [];
  let expectedRun = "";
  let actualRun = "";
  const flush = (): void => {
    if (expectedRun !== "" || actualRun !== "") {
      segments.push({
        actual: actualRun,
        expected: expectedRun,
        kind: expectedRun === "" ? "ADDED" : actualRun === "" ? "OMITTED" : "MISREAD",
      });
    }
    expectedRun = "";
    actualRun = "";
  };
  let added = 0;
  let misread = 0;
  let omitted = 0;
  for (const operation of operations) {
    if (operation.kind === "MATCH") {
      flush();
      continue;
    }
    expectedRun += operation.expected ?? "";
    actualRun += operation.actual ?? "";
    if (operation.kind === "INSERT") {
      added += 1;
    } else if (operation.kind === "DELETE") {
      omitted += 1;
    } else {
      misread += 1;
    }
  }
  flush();

  return {
    added,
    misread,
    omitted,
    segments,
    unreadableMarks: actual.filter((character) => character === UNREADABLE).length,
  };
}
