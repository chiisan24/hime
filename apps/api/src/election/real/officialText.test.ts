import { describe, expect, it } from "vitest";

import {
  htmlToTextLines,
  normalizeForMatch,
  parseCount,
  parsePercent,
  reiwaToIsoDate,
} from "./officialText.js";

describe("normalizeForMatch", () => {
  it("makes full-width digits and spaces plain and squashes whitespace", () => {
    expect(normalizeForMatch("令和８年11月15日執行\u3000 愛媛県知事選挙\n開票")).toBe(
      "令和8年11月15日執行 愛媛県知事選挙 開票",
    );
  });
});

describe("parseCount and parsePercent", () => {
  it.each([
    ["0", 0],
    ["234,567", 234_567],
    ["1,234,567", 1_234_567],
    ["345678", 345_678],
  ])("reads %s", (text, expected) => {
    expect(parseCount(text)).toBe(expected);
  });

  it.each(["", "1,23", "12,3456", "1.5", "-3", "１２", "1,000,"])("refuses %j", (text) => {
    expect(parseCount(text)).toBeUndefined();
  });

  it("reads percentages with or without the sign", () => {
    expect(parsePercent("12.34%")).toBe(12.34);
    expect(parsePercent("56.78")).toBe(56.78);
    expect(parsePercent("abc")).toBeUndefined();
  });
});

describe("reiwaToIsoDate", () => {
  it("converts Reiwa dates of any digit width", () => {
    expect(reiwaToIsoDate("8", "11", "15")).toBe("2026-11-15");
    expect(reiwaToIsoDate("８", "１０", "２９")).toBe("2026-10-29");
    expect(reiwaToIsoDate("1", "5", "1")).toBe("2019-05-01");
  });

  it("returns undefined for dates that do not exist or are not numbers", () => {
    expect(reiwaToIsoDate("8", "2", "30")).toBeUndefined();
    expect(reiwaToIsoDate("8", "13", "1")).toBeUndefined();
    expect(reiwaToIsoDate("0", "1", "1")).toBeUndefined();
    expect(reiwaToIsoDate("x", "1", "1")).toBeUndefined();
  });
});

describe("htmlToTextLines", () => {
  const html = `
    <html><head><style>td{color:red}</style><script>var secret = "hidden";</script></head>
    <body>
      <!-- comment -->
      <h1>日程</h1>
      <table>
        <tr><th>選挙の種類</th><th>選挙期日</th></tr>
        <tr><td>
            愛媛県知事選挙
          </td><td>令和8年11月15日&nbsp;&nbsp;</td></tr>
      </table>
      <p>A&amp;B&#12288;&#x3042;</p>
      <p>1行目<br>2行目</p>
    </body></html>`;

  it("keeps one line per table row and block, with the cells separated by a space", () => {
    expect(htmlToTextLines(html)).toEqual([
      "日程",
      "選挙の種類 選挙期日",
      "愛媛県知事選挙 令和8年11月15日",
      "A&B あ",
      "1行目",
      "2行目",
    ]);
  });

  it("drops scripts, styles and comments", () => {
    const text = htmlToTextLines(html).join("\n");
    expect(text).not.toContain("hidden");
    expect(text).not.toContain("color");
    expect(text).not.toContain("comment");
  });

  it("returns no lines for an empty page", () => {
    expect(htmlToTextLines("<html><body>   </body></html>")).toEqual([]);
  });
});
