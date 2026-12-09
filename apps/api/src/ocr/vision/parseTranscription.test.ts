import { describe, expect, it } from "vitest";

import {
  MAX_LINE_CHARS,
  MAX_TRANSCRIBED_CHARS,
  MAX_TRANSCRIBED_LINES,
  countUnreadable,
  parseTranscription,
  transcriptionText,
} from "./parseTranscription.js";

const LINE = { direction: "vertical", role: "name", text: "海野" } as const;

function answer(lines: unknown): string {
  return JSON.stringify({ lines });
}

describe("an answer in the one accepted shape", () => {
  it("is read into lines in the order that the model gave them", () => {
    const parsed = parseTranscription(
      answer([
        { direction: "vertical", role: "ruby", text: "うみの" },
        LINE,
        { direction: "horizontal", role: "body", text: "道路や橋の点検を進めます。" },
      ]),
    );

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      return;
    }
    expect(parsed.value.lines.map((line) => [line.role, line.direction, line.text])).toEqual([
      ["ruby", "vertical", "うみの"],
      ["name", "vertical", "海野"],
      ["body", "horizontal", "道路や橋の点検を進めます。"],
    ]);
    expect(transcriptionText(parsed.value)).toBe("うみの\n海野\n道路や橋の点検を進めます。");
    expect(parsed.value.unreadableChars).toBe(0);
  });

  it("says how many characters the model marked as unreadable", () => {
    const parsed = parseTranscription(answer([{ direction: "vertical", role: "name", text: "和■つ■さ" }]));

    expect(parsed.ok && parsed.value.unreadableChars).toBe(2);
    expect(countUnreadable("■■a■")).toBe(3);
  });

  it("accepts an answer that is a JSON with no line (nothing could be read)", () => {
    expect(parseTranscription('{"lines":[]}')).toEqual({ ok: true, value: { lines: [], unreadableChars: 0 } });
  });

  it("tolerates a fence around the whole answer and nothing outside it", () => {
    const fenced = `\`\`\`json\n${answer([LINE])}\n\`\`\``;

    expect(parseTranscription(fenced).ok).toBe(true);
    expect(parseTranscription(`説明です。\n${fenced}`).ok).toBe(false);
    expect(parseTranscription(`${fenced}\n以上です。`).ok).toBe(false);
  });
});

describe("an answer that did more than copy is refused as a whole", () => {
  it.each([
    ["a sentence before the JSON", `読み取りました。${answer([LINE])}`],
    ["not JSON", "海野まもる"],
    ["an array", JSON.stringify([LINE])],
    ["an extra key beside lines (a summary)", JSON.stringify({ lines: [LINE], summary: "この候補者は…" })],
    ["no lines key", JSON.stringify({ text: "海野" })],
    ["an extra key in a line (a comment on the line)", answer([{ ...LINE, note: "ここは推測です" }])],
    ["a line without a role", answer([{ direction: "vertical", text: "海野" }])],
    ["a role that is not listed", answer([{ ...LINE, role: "summary" }])],
    ["a direction that is not listed", answer([{ ...LINE, direction: "diagonal" }])],
    ["a text that is not a string", answer([{ ...LINE, text: 5 }])],
    ["an empty text", answer([{ ...LINE, text: "  " }])],
    ["a line that is not an object", answer(["海野"])],
    ["a control character in a text", answer([{ ...LINE, text: "海\u0007野" }])],
    ["a line separator inside a text", answer([{ ...LINE, text: "海\u2028野" }])],
  ])("refuses %s", (_label, text) => {
    expect(parseTranscription(text)).toEqual({ ok: false, error: { code: "RESPONSE_INVALID" } });
  });

  it("refuses answers over the limits of lines and of characters", () => {
    const many = Array.from({ length: MAX_TRANSCRIBED_LINES + 1 }, () => LINE);
    expect(parseTranscription(answer(many)).ok).toBe(false);

    const long = { ...LINE, text: "あ".repeat(MAX_LINE_CHARS + 1) };
    expect(parseTranscription(answer([long])).ok).toBe(false);

    // Each line is within its limit, and together they are over the limit of the answer.
    const perLine = MAX_LINE_CHARS - 200;
    const count = Math.floor(MAX_TRANSCRIBED_CHARS / perLine) + 1;
    const lines = Array.from({ length: count }, () => ({ ...LINE, text: "あ".repeat(perLine) }));
    expect(count * perLine).toBeGreaterThan(MAX_TRANSCRIBED_CHARS);
    expect(parseTranscription(answer(lines)).ok).toBe(false);

    const atLimit = Array.from({ length: MAX_TRANSCRIBED_LINES }, () => LINE);
    expect(parseTranscription(answer(atLimit)).ok).toBe(true);
  });
});
