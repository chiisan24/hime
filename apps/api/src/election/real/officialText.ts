/*
 * Small, deterministic text helpers for official election documents.
 * Nothing here guesses: a value that cannot be read exactly is reported as undefined.
 */

/** Match form: NFKC (full-width digits and letters become ASCII) with whitespace squashed to single spaces. */
export function normalizeForMatch(text: string): string {
  return text.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

/** "1,234" -> 1234. Anything that is not digits with optional thousands commas is undefined. */
export function parseCount(text: string): number | undefined {
  if (!/^\d{1,3}(?:,\d{3})*$|^\d+$/u.test(text)) {
    return undefined;
  }
  return Number(text.replaceAll(",", ""));
}

/** "12.34" or "12.34%" -> 12.34. */
export function parsePercent(text: string): number | undefined {
  const match = /^(\d{1,3}(?:\.\d+)?)%?$/u.exec(text);
  return match?.[1] === undefined ? undefined : Number(match[1]);
}

function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/**
 * Reiwa year, month and day (digits of any width) to "YYYY-MM-DD".
 * Reiwa 1 is 2019. A date that does not exist is undefined.
 */
export function reiwaToIsoDate(year: string, month: string, day: string): string | undefined {
  const [y, m, d] = [year, month, day].map((value) => Number(value.normalize("NFKC")));
  if (y === undefined || m === undefined || d === undefined) {
    return undefined;
  }
  if (![y, m, d].every((value) => Number.isInteger(value)) || y < 1) {
    return undefined;
  }
  const gregorian = y + 2018;
  if (!isRealDate(gregorian, m, d)) {
    return undefined;
  }
  return `${String(gregorian).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isSafeInteger(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isSafeInteger(code) && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** Names the HTML-to-text derivation that line locators refer to. */
export const HTML_TEXT_DERIVATION_ID = "html-text-v1";

/**
 * HTML to lines of visible text. Scripts, styles and comments are dropped; one table
 * row or block element becomes one line, with its cells separated by a space.
 * Line numbers (1-based) are the locators of facts read from an HTML source.
 */
export function htmlToTextLines(html: string): string[] {
  const withoutHidden = html
    .replace(/<script[\s\S]*?<\/script>/giu, " ")
    .replace(/<style[\s\S]*?<\/style>/giu, " ")
    .replace(/<!--[\s\S]*?-->/gu, " ");
  const squashed = withoutHidden.replace(/\s+/gu, " ");
  const structured = squashed
    .replace(/<\/(?:td|th)\s*>/giu, "\u0001")
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<\/(?:p|div|tr|li|h[1-6]|table|ul|ol|section|caption|dd|dt|dl|header|footer|nav)\s*>/giu, "\n");
  const text = decodeEntities(structured.replace(/<[^>]+>/gu, ""));

  return text
    .split("\n")
    .map((line) => line.replace(/\u0001/gu, " ").replace(/\s+/gu, " ").trim())
    .filter((line) => line.length > 0);
}
