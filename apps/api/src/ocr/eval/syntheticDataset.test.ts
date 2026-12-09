import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { pngSizeOf } from "../../aws/bedrockConverse.js";
import { segmentBlocks } from "../vision/segmentation.js";
import { SAMPLE_KINDS, SAMPLE_ORIENTATIONS } from "./evaluationTypes.js";
import { SYNTHETIC_NAME, createSyntheticSamples } from "./syntheticDataset.js";

/*
 * The pictures are drawn with the fonts of the machine. A machine without a Japanese font cannot draw them: the
 * function says so (`FONT_UNAVAILABLE`) and the tests of the drawing are skipped there, so that no test depends on
 * what is installed. The comparison itself is tested with fake engines (runner.test.ts).
 */
const drawn = createSyntheticSamples();
const FONTS = drawn.ok;

type RegistryShape = Readonly<{
  elections?: ReadonlyArray<Readonly<{ candidates?: ReadonlyArray<Readonly<{ name?: string; nameForms?: readonly string[] }>> }>>;
}>;

/**
 * The names of the real candidates that the project knows: the tracked registry and, on a machine that has it, the
 * local-only file (`data/real/election/elections-local.json`). They are read at run time, so that no real name is
 * written into this test. Each name is checked whole, by its parts and by its first two characters (a surname).
 */
function realNameFragments(): readonly string[] {
  const fragments = new Set<string>();
  for (const relative of ["config/election/elections.json", "data/real/election/elections-local.json"]) {
    let registry: RegistryShape;
    try {
      registry = JSON.parse(readFileSync(new URL(`../../../../../${relative}`, import.meta.url), "utf8")) as RegistryShape;
    } catch {
      // The local-only file does not exist on every machine.
      continue;
    }
    for (const election of registry.elections ?? []) {
      for (const candidate of election.candidates ?? []) {
        for (const form of [candidate.name ?? "", ...(candidate.nameForms ?? [])]) {
          for (const part of [form, ...form.split(/\s+/u), form.slice(0, 2)]) {
            if (part.length >= 2) {
              fragments.add(part);
            }
          }
        }
      }
    }
  }
  return [...fragments];
}

describe.skipIf(!FONTS)("the pictures drawn by this repository", () => {
  const samples = drawn.ok ? drawn.value : [];

  it("are six pictures, each of one layout and one kind, with a true text that the picture was drawn from", () => {
    expect(samples.map((sample) => sample.id)).toEqual([
      "synthetic-vertical-name-ruby",
      "synthetic-ruby-vertical",
      "synthetic-vertical-body",
      "synthetic-horizontal-body",
      "synthetic-horizontal-body-small",
      "synthetic-horizontal-name",
    ]);
    expect(new Set(samples.map((sample) => sample.id)).size).toBe(samples.length);
    expect(samples.every((sample) => sample.origin === "SYNTHETIC" && sample.referenceVerified)).toBe(true);
    expect(samples.every((sample) => sample.documentSha256 === undefined)).toBe(true);
    // Every layout and every kind that failed before is in the set.
    expect(new Set(samples.map((sample) => sample.orientation))).toEqual(new Set(SAMPLE_ORIENTATIONS));
    expect(new Set(samples.map((sample) => sample.kind))).toEqual(new Set(SAMPLE_KINDS));
    expect(samples.filter((sample) => sample.orientation === "vertical")).toHaveLength(3);
    expect(samples.filter((sample) => sample.kind === "policy-body")).toHaveLength(3);
  });

  it("draw a large vertical name with its reading, and the reading by itself, as the trial of 2026-11-11 had", () => {
    const name = samples.find((sample) => sample.id === "synthetic-vertical-name-ruby");

    expect(name?.reference).toBe(`${SYNTHETIC_NAME.surnameReading}\n${SYNTHETIC_NAME.surname}\n${SYNTHETIC_NAME.given}`);
    // The same number of characters as the region that failed (8).
    expect([...(name?.reference.replaceAll("\n", "") ?? "")]).toHaveLength(8);
    expect(samples.find((sample) => sample.id === "synthetic-ruby-vertical")?.reference).toBe(SYNTHETIC_NAME.surnameReading);
  });

  it("are valid PNGs of the size that the sample says, with ink on them", async () => {
    for (const sample of samples) {
      expect(pngSizeOf(sample.image.png)).toEqual({ height: sample.image.height, width: sample.image.width });
      const blocks = await segmentBlocks(sample.image);
      expect(blocks.ok && blocks.value.length, sample.id).toBeGreaterThan(0);
    }
  });

  it("name nobody: no real person, party or place of the elections of the project is in the text", () => {
    const text = samples.map((sample) => sample.reference).join("\n");
    const names = realNameFragments();

    // The tracked registry always holds names, so the check cannot pass for want of names to look for.
    expect(names.length).toBeGreaterThan(0);
    for (const real of [...names, "愛媛", "選挙", "候補"]) {
      expect(text).not.toContain(real);
    }
  });
});

describe("a machine without a Japanese font", () => {
  it("is told so, and draws nothing", () => {
    // On a machine that has the fonts the result is a list; the shape of the failure is fixed either way.
    const result = createSyntheticSamples();

    expect(result.ok ? "ok" : result.error.code).toSatisfy((value: string) => value === "ok" || value === "FONT_UNAVAILABLE");
  });
});
