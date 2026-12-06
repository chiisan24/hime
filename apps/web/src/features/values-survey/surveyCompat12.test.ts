import { describe, expect, it } from "vitest";
import { REGIONAL_DRAFT_QUESTION_SET } from "../values-v2/drafts/regionalDilemmas.draft.js";
import { DEMO_QUESTION_SET, DEMO_QUESTION_SET_12, PUBLIC_QUESTION_SET } from "../values-v2/questionSets.js";
import type { UiQuestionSet } from "../values-v2/questionSets.js";
import type { DilemmaAnswers } from "../values-v2/uiTypes.js";
import { aggregateSurvey } from "./aggregate.js";
import { fictionalSurveyRecords } from "./fictionalResponses.js";
import {
  buildSurveyRecord,
  SURVEY_AGE_BANDS,
  SURVEY_COLLECTION_APPROVED,
  SURVEY_GENDERS,
  surveyRecordProblemsOf,
  surveySendBlockersOf,
} from "./surveyContract.js";

/*
 * 12問版の質問セットと、地域の傾向調査の試作（values-survey。年代・性別。送信しない）との互換性の確認。
 * 試作のコードは変えない。質問セットを引数で受け取り、質問IDを基準に記録するため、質問の数（6問、12問）には依存しないことを確かめる。
 * ここで作る記録は架空の回答で、どこにも送らない。
 */

const SETS: readonly (readonly [string, UiQuestionSet, number])[] = [
  ["公開用の12問（DEMO）", DEMO_QUESTION_SET_12, 12],
  ["6問版（DEMO）", DEMO_QUESTION_SET, 6],
  ["下書きの12問（DRAFT）", REGIONAL_DRAFT_QUESTION_SET, 12],
];

describe("地域の傾向調査の試作と、12問版の質問セットの互換性", () => {
  it.each(SETS)("%s: 記録は質問IDごとの回答を、質問の数だけ持ち、決めた形の検査に通る", (_name, questionSet, count) => {
    const answers: DilemmaAnswers = Object.fromEntries(
      questionSet.questions.map((question, index) => [question.questionId, index % 2 === 0 ? "A_LEAN" : "SKIPPED"] as const),
    );
    const record = buildSurveyRecord({ questionSet, answers, ageBand: "AGE_30S", gender: "NO_ANSWER" });
    expect(Object.keys(record.answers)).toEqual(questionSet.questions.map((question) => question.questionId));
    expect(Object.keys(record.answers)).toHaveLength(count);
    expect(record.questionSetId).toBe(questionSet.setId);
    expect(surveyRecordProblemsOf(record, questionSet)).toEqual([]);
    // 持つ項目は決まった6つだけ（テーマ、軸、分析結果、端末の情報などを持たない）
    expect(Object.keys(record).sort()).toEqual(["ageBand", "answers", "consentVersion", "gender", "questionSetId", "schemaVersion"]);
  });

  it("質問セットの質問IDは、セットの中で重ならず、公開用12問と下書き12問のIDも重ならない（記録を取り違えない）", () => {
    const ids = (set: UiQuestionSet) => set.questions.map((question) => question.questionId);
    expect(new Set(ids(DEMO_QUESTION_SET_12)).size).toBe(12);
    expect(new Set(ids(REGIONAL_DRAFT_QUESTION_SET)).size).toBe(12);
    const demo = new Set(ids(DEMO_QUESTION_SET_12));
    expect(ids(REGIONAL_DRAFT_QUESTION_SET).filter((id) => demo.has(id))).toEqual([]);
    expect(DEMO_QUESTION_SET_12.setId).not.toBe(REGIONAL_DRAFT_QUESTION_SET.setId);
    // 6問版のIDは、12問版の各テーマの1問目と同じ（6問版への回答を、12問版の1問目の回答として読める）
    const sixIds = new Set(ids(DEMO_QUESTION_SET));
    expect(ids(DEMO_QUESTION_SET_12).filter((id) => sixIds.has(id))).toHaveLength(6);
  });

  it("別の質問セットの記録は、検査で断る（6問版の記録を12問版として受け取らない）", () => {
    const six = buildSurveyRecord({ questionSet: DEMO_QUESTION_SET, answers: {}, ageBand: "AGE_40S", gender: "MALE" });
    const problems = surveyRecordProblemsOf(six, DEMO_QUESTION_SET_12);
    expect(problems).toContain("QUESTION_SET");
    expect(problems.filter((problem) => problem.startsWith("MISSING_QUESTION:"))).toHaveLength(6);
  });

  it("集計は、記録の質問セットのIDと質問IDで絞り、12問ぶんの表を作る（人数が少ないときは何も出さない）", () => {
    const options = {
      questionSetId: DEMO_QUESTION_SET_12.setId,
      questionIds: DEMO_QUESTION_SET_12.questions.map((question) => question.questionId),
    };
    const records = fictionalSurveyRecords(200, DEMO_QUESTION_SET_12);
    const report = aggregateSurvey(records, options);
    expect(report.status).toBe("PUBLISHED");
    if (report.status !== "PUBLISHED") {
      throw new Error("expected a published report");
    }
    expect(report.questionIds).toEqual(options.questionIds);
    expect(Object.keys(report.overall)).toEqual(options.questionIds);
    expect(aggregateSurvey(records.slice(0, 9), options).status).toBe("TOO_FEW");
    // 下書き12問の記録は、公開用12問の集計に混ざらない（質問セットのIDで分ける）
    const mixed = [...records, ...fictionalSurveyRecords(50, REGIONAL_DRAFT_QUESTION_SET)];
    const mixedReport = aggregateSurvey(mixed, options);
    expect(mixedReport.status === "PUBLISHED" ? mixedReport.n : -1).toBe(200);
  });

  it("年代・性別の回答形式は、質問セットに依存しない（年代は7区分、性別は4区分。どちらも「回答しない」がある）", () => {
    expect(SURVEY_AGE_BANDS.map((band) => band.code)).toContain("NO_ANSWER");
    expect(SURVEY_AGE_BANDS).toHaveLength(7);
    expect(SURVEY_GENDERS.map((gender) => gender.code)).toContain("NO_ANSWER");
    expect(SURVEY_GENDERS).toHaveLength(4);
  });

  it("架空のデモや下書きへの回答は、送れない。受付の承認もないため、いつも送れない（実際の回答は、どこにも送らない）", () => {
    expect(SURVEY_COLLECTION_APPROVED).toBe(false);
    for (const [, questionSet] of SETS) {
      const blockers = surveySendBlockersOf(questionSet);
      expect(blockers).toContain("QUESTION_SET_NOT_APPROVED");
      expect(blockers).toContain("COLLECTION_NOT_APPROVED");
    }
    // 公開の画面の質問は、12問のDEMOのまま
    expect(PUBLIC_QUESTION_SET.setId).toBe(DEMO_QUESTION_SET_12.setId);
  });
});
