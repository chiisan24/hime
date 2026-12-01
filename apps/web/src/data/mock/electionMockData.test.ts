import { THEME_IDS } from "@ehime-vote-navigator/contracts";
import { describe, expect, it } from "vitest";

import { DEMO_DILEMMAS } from "../../features/values-v2/demoDilemmas.js";
import { POLICY_THEME_IDS, POLICY_THEME_LABELS } from "../policyThemes.js";
import { ELECTION_MOCK_DATA } from "./electionMockData.js";
import type { MockComparisonEntry } from "./types.js";

/*
 * 出荷時のデモデータ（架空の愛媛県知事選挙）の契約の確認。
 * 画面の表示は app/electionDemoData.test.tsx で確かめる。ここでは、データそのものが次を満たすことを確かめる。
 * - 実在の選挙・人物・資料と誤認されない（すべて架空と明記し、出典のURLを持たない）。
 * - 参照が壊れていない（候補者、テーマ、出典）。
 * - 候補者に同じ形で、偏りなく書かれている（人数は固定しない）。
 * - 推薦、ランキング、一致率、優劣を表す言葉を含まない。
 */

const data = ELECTION_MOCK_DATA;
const candidates = data.candidates ?? [];
const themes = data.comparison?.themes ?? [];
const entries = data.comparison?.entries ?? [];
const sources = data.sources ?? [];

/** データのすべての文字列（検査用） */
function allStrings(value: unknown): string[] {
  if (typeof value === "string") {
    return [value];
  }
  if (Array.isArray(value)) {
    return value.flatMap(allStrings);
  }
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(allStrings);
  }
  return [];
}

const TEXTS = allStrings(data);

describe("デモデータの種類と選挙の識別", () => {
  it("架空のデモ用データとして宣言し、選挙ID・自治体ID・選挙種別を持つ", () => {
    expect(data.dataKind).toBe("FICTIONAL_DEMO");
    expect(data.schedule?.election).toMatchObject({
      electionId: "demo-governor-ehime",
      municipalityId: "ehime-pref",
      electionKind: "GOVERNOR",
    });
  });

  it("選挙の名前に「架空」と書き、投票日は実在の選挙日と重ならない遠い日付にする", () => {
    expect(data.schedule?.election.name).toContain("架空");
    const year = Number((data.schedule?.election.electionDate ?? "").slice(0, 4));
    expect(year).toBeGreaterThanOrEqual(2099);
    expect(data.schedule?.note).toContain("架空");
  });
});

describe("候補者", () => {
  it("2名以上で、人数を固定せず、IDは重複せず、氏名には「架空」と書く", () => {
    expect(candidates.length).toBeGreaterThanOrEqual(2);
    expect(new Set(candidates.map((candidate) => candidate.candidateId)).size).toBe(candidates.length);
    for (const candidate of candidates) {
      expect(candidate.candidateId).toMatch(/^[a-z][a-z0-9-]*$/u);
      expect(candidate.name, candidate.candidateId).toContain("架空");
      expect(candidate.profile ?? "", candidate.candidateId).toContain("架空");
    }
  });

  it("どの候補者も、同じ項目（氏名・党派・経歴）を持つ", () => {
    for (const candidate of candidates) {
      expect(candidate.party, candidate.candidateId).toBeDefined();
      expect(candidate.profile, candidate.candidateId).toBeDefined();
    }
  });
});

describe("政策比較のテーマ", () => {
  it("診断の6テーマと同じ値・同じ並びで、画面のテーマ名も診断の結果画面と同じ", () => {
    expect([...POLICY_THEME_IDS]).toEqual([...THEME_IDS]);
    expect(themes).toEqual(POLICY_THEME_IDS.map((themeId) => POLICY_THEME_LABELS[themeId]));
    // 診断の質問に付いたテーマ名と、政策比較のテーマ名が、同じである（食い違うと、診断からの移動先がずれる）
    for (const question of DEMO_DILEMMAS) {
      expect(POLICY_THEME_LABELS[question.themeId], question.questionId).toBe(question.themeLabel);
    }
  });
});

describe("政策比較の記載と出典", () => {
  it("記載は、実在する候補者とテーマだけを指し、同じ候補者・テーマの組が重複しない", () => {
    const keys = entries.map((entry) => `${entry.candidateId}/${entry.theme}`);
    expect(new Set(keys).size).toBe(keys.length);
    for (const entry of entries) {
      expect(candidates.map((candidate) => candidate.candidateId), entry.candidateId).toContain(entry.candidateId);
      expect(themes, entry.theme).toContain(entry.theme);
    }
  });

  it("どの候補者にも、6つすべてのテーマの記載があり、同じ項目を持つ（記載の有無で偏らない）", () => {
    for (const candidate of candidates) {
      const own = entries.filter((entry) => entry.candidateId === candidate.candidateId);
      expect(own.map((entry) => entry.theme), candidate.candidateId).toEqual([...themes]);
    }
    const required: readonly (keyof NonNullable<MockComparisonEntry["fields"]>)[] = ["対象", "内容", "実施段階", "期限"];
    for (const entry of entries) {
      expect(entry.fields, `${entry.candidateId}/${entry.theme}`).toBeDefined();
      for (const field of required) {
        expect(entry.fields?.[field], `${entry.candidateId}/${entry.theme}/${field}`).toBeTruthy();
      }
    }
  });

  it("要約の長さが、候補者のあいだで極端に偏らない（最長が最短の2倍以内）", () => {
    for (const theme of themes) {
      const lengths = entries.filter((entry) => entry.theme === theme).map((entry) => entry.summary.length);
      expect(Math.max(...lengths) / Math.min(...lengths), theme).toBeLessThanOrEqual(2);
    }
  });

  it("出典は、すべて架空の資料で、題名に「架空」と書き、URLを持たず、持ち主の候補者がいる", () => {
    expect(sources.length).toBeGreaterThan(0);
    expect(new Set(sources.map((source) => source.sourceId)).size).toBe(sources.length);
    for (const source of sources) {
      expect(source.kind).toBe("FICTIONAL_DEMO");
      expect(source.title, source.sourceId).toContain("架空");
      expect(candidates.map((candidate) => candidate.candidateId), source.sourceId).toContain(source.candidateId);
    }
    expect(TEXTS.filter((text) => /https?:\/\/|www\.|\.(go|lg)\.jp/iu.test(text))).toEqual([]);
  });

  it("記載が指す出典は存在し、その候補者自身の資料である", () => {
    for (const entry of entries) {
      const source = sources.find((candidateSource) => candidateSource.sourceId === entry.sourceId);
      expect(source, `${entry.candidateId}/${entry.theme}`).toBeDefined();
      expect(source?.candidateId).toBe(entry.candidateId);
    }
  });
});

describe("中立性と、実在との切り分け", () => {
  it("推薦、ランキング、一致率、優劣を表す言葉を含まない", () => {
    const forbidden = /一致率|ランキング|おすすめ|オススメ|推薦|推奨|第[0-9０-９]+位|[0-9０-９]+位|最も優れ|一番|ベスト|優位|劣る|劣勢|有力|本命|当選確実/u;
    expect(TEXTS.filter((text) => forbidden.test(text))).toEqual([]);
  });

  it("過去の選挙（2022年）の候補者・語を含まない", () => {
    const past = /2022|令和4年|第20回|中村|林紀子|nakamura|hayashi|過去選挙|実資料/iu;
    expect(TEXTS.filter((text) => past.test(text))).toEqual([]);
  });

  it("党派（政治団体や無所属）の表示にも「架空」と書き、実在の団体と誤認されない", () => {
    for (const candidate of candidates) {
      expect(candidate.party ?? "", candidate.candidateId).toContain("架空");
    }
  });
});
