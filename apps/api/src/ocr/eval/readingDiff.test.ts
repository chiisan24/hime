import { describe, expect, it } from "vitest";

import { diffReadings } from "./readingDiff.js";

describe("diffReadings", () => {
  it("finds nothing wrong in a reading that is the original, whatever the spacing and the width of the characters", () => {
    expect(diffReadings("産業の振興\n道路", "産業の振興 道路")).toEqual({
      added: 0,
      misread: 0,
      omitted: 0,
      segments: [],
      unreadableMarks: 0,
    });
    expect(diffReadings("ABC 12", "ＡＢＣ１２")?.segments).toEqual([]);
  });

  it("says which characters were left out", () => {
    const diff = diffReadings("道路や橋の点検", "道路や橋の");
    expect(diff).toMatchObject({ added: 0, misread: 0, omitted: 2 });
    expect(diff?.segments).toEqual([{ actual: "", expected: "点検", kind: "OMITTED" }]);
  });

  it("says which characters were read as other characters", () => {
    const diff = diffReadings("道路や橋の点検", "道路や稿の点検");
    expect(diff).toMatchObject({ added: 0, misread: 1, omitted: 0 });
    expect(diff?.segments).toEqual([{ actual: "稿", expected: "橋", kind: "MISREAD" }]);
  });

  it("says which characters were added that the original does not have", () => {
    const diff = diffReadings("産業の振興", "産業の振興を進めます");
    expect(diff).toMatchObject({ added: 5, misread: 0, omitted: 0 });
    expect(diff?.segments).toEqual([{ actual: "を進めます", expected: "", kind: "ADDED" }]);
  });

  it("tells an addition in the middle from a misreading, and reports each place apart", () => {
    const diff = diffReadings("県の人口は約125万人", "県の人口は約125万人です、約");
    expect(diff?.segments).toEqual([{ actual: "です、約", expected: "", kind: "ADDED" }]);

    const two = diffReadings("あいうえおかきくけこ", "あいXうえおかきくYYこ");
    expect(two?.segments).toEqual([
      { actual: "X", expected: "", kind: "ADDED" },
      { actual: "YY", expected: "け", kind: "MISREAD" },
    ]);
    expect(two).toMatchObject({ added: 2, misread: 1, omitted: 0 });
  });

  it("counts the places where the engine said it could not read, and treats each as a misreading of the character", () => {
    const diff = diffReadings("海野まもる", "海■まもる");
    expect(diff).toMatchObject({ misread: 1, unreadableMarks: 1 });
    expect(diff?.segments).toEqual([{ actual: "■", expected: "野", kind: "MISREAD" }]);
  });

  it("shows a reading in another order as omissions and additions", () => {
    const diff = diffReadings("上下", "下上");
    expect((diff?.omitted ?? 0) + (diff?.misread ?? 0)).toBeGreaterThan(0);
    expect(diff?.segments.length).toBeGreaterThan(0);
  });

  it("is empty for two empty texts, and all omitted or all added when one side is empty", () => {
    expect(diffReadings("", "")).toMatchObject({ added: 0, misread: 0, omitted: 0, segments: [] });
    expect(diffReadings("あい", "")).toMatchObject({ omitted: 2, segments: [{ actual: "", expected: "あい", kind: "OMITTED" }] });
    expect(diffReadings("", "あい")).toMatchObject({ added: 2, segments: [{ actual: "あい", expected: "", kind: "ADDED" }] });
  });

  it("does not align two texts whose table would be very large", () => {
    expect(diffReadings("あ".repeat(1500), "い".repeat(1500))).toBeUndefined();
  });
});
