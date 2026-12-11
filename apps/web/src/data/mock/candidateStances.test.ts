import { describe, expect, it } from "vitest";

import { compareWithCandidate, isNearRelation } from "../../features/candidate-difference/difference.js";
import type { TradeoffCode } from "../../features/values/contractTypes.js";
import { PUBLIC_QUESTION_SET } from "../../features/values-v2/questionSets.js";
import type { DilemmaAnswers } from "../../features/values-v2/uiTypes.js";
import { candidateStancesOf, DEMO_CANDIDATE_STANCES, type CandidateStanceCode } from "./candidateStances.js";
import { ELECTION_MOCK_DATA } from "./electionMockData.js";

/*
 * 候補者の立場（架空）のデータの確認。架空の選挙の架空の候補者だけが持ち、仕組みの上で有利な候補者を作らないこと。
 * 割合の期待値は手で計算した固定値（records/candidate-difference-design.md の4）。
 */

const QUESTION_IDS = PUBLIC_QUESTION_SET.questions.map((question) => question.questionId);
const CANDIDATE_IDS = (ELECTION_MOCK_DATA.candidates ?? []).map((candidate) => candidate.candidateId);

function sameAnswerEverywhere(code: TradeoffCode): DilemmaAnswers {
  return Object.fromEntries(QUESTION_IDS.map((questionId) => [questionId, code]));
}

function strengthOf(code: CandidateStanceCode): "STRONG" | "LEAN" | "BALANCED" | "NOT_STATED" {
  if (code === "NOT_STATED" || code === "BALANCED") {
    return code;
  }
  return code.endsWith("STRONG") ? "STRONG" : "LEAN";
}

function resultsFor(code: TradeoffCode) {
  return Object.fromEntries(
    CANDIDATE_IDS.map((candidateId) => {
      const result = compareWithCandidate(PUBLIC_QUESTION_SET.questions, sameAnswerEverywhere(code), DEMO_CANDIDATE_STANCES.stances[candidateId] ?? {});
      return [candidateId, { percent: result.similarityPercent, near: result.items.filter((item) => isNearRelation(item.relation)).length }];
    }),
  );
}

describe("候補者の立場（架空）のデータ", () => {
  it("架空の選挙の架空の候補者3名に、公開の12問すべての立場がある（候補者の並びはデモ用データと同じ）", () => {
    expect(DEMO_CANDIDATE_STANCES.dataKind).toBe("FICTIONAL_DEMO");
    expect(ELECTION_MOCK_DATA.dataKind).toBe("FICTIONAL_DEMO");
    expect(DEMO_CANDIDATE_STANCES.electionId).toBe(ELECTION_MOCK_DATA.schedule?.election.electionId);
    expect(DEMO_CANDIDATE_STANCES.questionSetId).toBe(PUBLIC_QUESTION_SET.setId);
    expect(CANDIDATE_IDS).toHaveLength(3);
    expect(Object.keys(DEMO_CANDIDATE_STANCES.stances)).toEqual(CANDIDATE_IDS);
    for (const candidateId of CANDIDATE_IDS) {
      expect(Object.keys(DEMO_CANDIDATE_STANCES.stances[candidateId] ?? {}).sort()).toEqual([...QUESTION_IDS].sort());
    }
  });

  it("ほかの選挙（実在の選挙や、テスト用の差し替えデータ）には、立場を返さない", () => {
    expect(candidateStancesOf("demo-governor-ehime")).toBe(DEMO_CANDIDATE_STANCES);
    for (const other of [undefined, "", "ehime-governor-2022", "test-election"]) {
      expect(candidateStancesOf(other)).toBeNull();
    }
  });

  it("どの候補者も、強く3・やや4・同程度3・記載なし2の同じ数にしている", () => {
    const counts = CANDIDATE_IDS.map((candidateId) => {
      const count = { STRONG: 0, LEAN: 0, BALANCED: 0, NOT_STATED: 0 };
      for (const code of Object.values(DEMO_CANDIDATE_STANCES.stances[candidateId] ?? {})) {
        count[strengthOf(code)] += 1;
      }
      return count;
    });
    expect(counts).toEqual(CANDIDATE_IDS.map(() => ({ STRONG: 3, LEAN: 4, BALANCED: 3, NOT_STATED: 2 })));
  });

  it("すべての場面で「同程度」と答えた人には、3名とも同じ 75%（10場面の近さの合計 30 ÷ 40。近かった場面は 3）", () => {
    const results = resultsFor("BALANCED");
    expect(Object.values(results)).toEqual([
      { percent: 75, near: 3 },
      { percent: 75, near: 3 },
      { percent: 75, near: 3 },
    ]);
  });

  it("すべて「Aを強く重視」なら 55%・50%・40%、すべて「Bを強く重視」なら 45%・50%・60%（近かった場面は 4・3・2 と 3・4・5）", () => {
    expect(resultsFor("A_STRONG")).toEqual({
      "seto-kaito": { percent: 55, near: 4 },
      "ishizuchi-sakura": { percent: 50, near: 3 },
      "dogo-kenichi": { percent: 40, near: 2 },
    });
    expect(resultsFor("B_STRONG")).toEqual({
      "seto-kaito": { percent: 45, near: 3 },
      "ishizuchi-sakura": { percent: 50, near: 4 },
      "dogo-kenichi": { percent: 60, near: 5 },
    });
  });
});
