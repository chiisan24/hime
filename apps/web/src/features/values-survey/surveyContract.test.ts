import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { DEMO_QUESTION_SET } from "../values-v2/questionSets.js";
import type { UiApprovalRecord, UiQuestionSet } from "../values-v2/questionSets.js";
import { REGIONAL_DRAFT_QUESTION_SET } from "../values-v2/drafts/regionalDilemmas.draft.js";
import type { DilemmaAnswer } from "../values-v2/uiTypes.js";
import {
  buildSurveyRecord,
  SURVEY_AGE_BANDS,
  SURVEY_ANSWER_VALUES,
  SURVEY_COLLECTION_APPROVED,
  SURVEY_CONSENT_VERSION,
  SURVEY_GENDERS,
  SURVEY_RECORD_KEYS,
  surveyRecordProblemsOf,
  surveySendBlockersOf,
} from "./surveyContract.js";

/*
 * 【試作】地域の傾向調査の1件の記録の形と、送ってよいかの判定の確認。
 * 記録は決めた6項目だけを持ち、年代・性別は決めた区分だけ、回答は質問セットの質問だけを持つ。
 * 承認と受付の仕組みがないあいだは、どの質問セットでも送れない。
 */

const SET = REGIONAL_DRAFT_QUESTION_SET;
const PARAMETERS = { seed: 20_261_204, numRuns: 200 };
const ANSWER_CODES: readonly DilemmaAnswer[] = ["A_STRONG", "A_LEAN", "BALANCED", "B_LEAN", "B_STRONG", "SKIPPED"];

const answersArbitrary = fc
  .tuple(...SET.questions.map(() => fc.option(fc.constantFrom(...ANSWER_CODES), { nil: undefined })))
  .map((values) => {
    const answers: Record<string, DilemmaAnswer> = {};
    SET.questions.forEach((question, index) => {
      const value = values[index];
      if (value !== undefined) {
        answers[question.questionId] = value;
      }
    });
    return answers;
  });
const ageArbitrary = fc.constantFrom(...SURVEY_AGE_BANDS.map((band) => band.code));
const genderArbitrary = fc.constantFrom(...SURVEY_GENDERS.map((gender) => gender.code));

/** テストのための架空の承認の記録（実際の承認ではない） */
const FICTIONAL_APPROVALS: UiApprovalRecord[] = (["A5", "A6", "A7"] as const).map((gate) => ({
  gate,
  approvedBy: "テスト用の架空の承認者",
  approvedOn: "2026-12-04",
  record: "tests/fictional-approval-record.md",
}));

const APPROVED_COPY: UiQuestionSet = {
  ...SET,
  setId: "test-approved-copy",
  status: "APPROVED",
  questions: SET.questions.map((question) => ({ ...question, isDemo: false })),
  approvals: FICTIONAL_APPROVALS,
};

describe("地域の傾向調査の記録（試作）", () => {
  it("どの回答と区分の選び方でも、記録は決めた6項目だけを持ち、回答は質問セットの12問だけを、決めた値で持つ（属性テスト）", () => {
    fc.assert(
      fc.property(answersArbitrary, ageArbitrary, genderArbitrary, (answers, ageBand, gender) => {
        const record = buildSurveyRecord({ questionSet: SET, answers, ageBand, gender });
        expect(Object.keys(record).sort()).toEqual([...SURVEY_RECORD_KEYS].sort());
        expect(record).toMatchObject({ schemaVersion: 1, consentVersion: SURVEY_CONSENT_VERSION, questionSetId: SET.setId, ageBand, gender });
        expect(Object.keys(record.answers)).toEqual(SET.questions.map((question) => question.questionId));
        for (const question of SET.questions) {
          expect(record.answers[question.questionId]).toBe(answers[question.questionId] ?? "UNANSWERED");
        }
        expect(surveyRecordProblemsOf(record, SET)).toEqual([]);
        // 文字の項目は、決めた値だけ（自由に書いた文がない）
        const values = [record.consentVersion, record.questionSetId, record.ageBand, record.gender, ...Object.values(record.answers)];
        for (const value of Object.values(record.answers)) {
          expect(SURVEY_ANSWER_VALUES).toContain(value);
        }
        expect(values.every((value) => typeof value === "string")).toBe(true);
      }),
      PARAMETERS,
    );
  });

  it("質問セットにない回答は、記録に入れない", () => {
    const record = buildSurveyRecord({
      questionSet: SET,
      answers: { "unknown-question": "A_STRONG", [SET.questions[0]?.questionId ?? ""]: "B_LEAN" },
      ageBand: "AGE_30S",
      gender: "NO_ANSWER",
    });
    expect(record.answers).not.toHaveProperty("unknown-question");
    expect(record.answers[SET.questions[0]?.questionId ?? ""]).toBe("B_LEAN");
  });

  it("受け取る側の検査は、決めた形以外の記録を断る（余分な項目、知らない区分や値、足りない質問、別の質問セット）", () => {
    const record = buildSurveyRecord({ questionSet: SET, answers: {}, ageBand: "AGE_70_PLUS", gender: "FEMALE" });
    const [first] = SET.questions;
    if (first === undefined) {
      throw new Error("the draft is empty");
    }
    expect(surveyRecordProblemsOf(null, SET)).toEqual(["NOT_AN_OBJECT"]);
    expect(surveyRecordProblemsOf({ ...record, municipality: "架空市" }, SET)).toEqual(["UNKNOWN_KEY:municipality"]);
    expect(surveyRecordProblemsOf({ ...record, ageBand: "AGE_35" }, SET)).toEqual(["AGE_BAND"]);
    expect(surveyRecordProblemsOf({ ...record, gender: "male" }, SET)).toEqual(["GENDER"]);
    expect(surveyRecordProblemsOf({ ...record, consentVersion: "old" }, SET)).toEqual(["CONSENT_VERSION"]);
    expect(surveyRecordProblemsOf(record, DEMO_QUESTION_SET)).toContain("QUESTION_SET");
    const fewer = Object.fromEntries(Object.entries(record.answers).filter(([questionId]) => questionId !== first.questionId));
    expect(surveyRecordProblemsOf({ ...record, answers: fewer }, SET)).toEqual([`MISSING_QUESTION:${first.questionId}`]);
    expect(surveyRecordProblemsOf({ ...record, answers: { ...record.answers, extra: "A_STRONG" } }, SET)).toEqual([
      "UNKNOWN_QUESTION:extra",
    ]);
    expect(surveyRecordProblemsOf({ ...record, answers: { ...record.answers, [first.questionId]: "自由な文" } }, SET)).toEqual([
      `ANSWER_VALUE:${first.questionId}`,
    ]);
    const withoutGender = Object.fromEntries(Object.entries(record).filter(([key]) => key !== "gender"));
    expect(surveyRecordProblemsOf(withoutGender, SET)).toEqual(["MISSING_KEY:gender", "GENDER"]);
  });

  it("承認と受付の仕組みがないあいだは、どの質問セットでも送れない。受付が承認されても、質問が承認済みでないと送れない", () => {
    expect(SURVEY_COLLECTION_APPROVED).toBe(false);
    expect(surveySendBlockersOf(SET)).toEqual(["QUESTION_SET_NOT_APPROVED", "COLLECTION_NOT_APPROVED"]);
    expect(surveySendBlockersOf(DEMO_QUESTION_SET)).toEqual(["QUESTION_SET_NOT_APPROVED", "COLLECTION_NOT_APPROVED"]);
    expect(surveySendBlockersOf(APPROVED_COPY)).toEqual(["COLLECTION_NOT_APPROVED"]);
    // 受付が承認されたと仮定した場合（テストのための仮定）
    expect(surveySendBlockersOf(SET, true)).toEqual(["QUESTION_SET_NOT_APPROVED"]);
    expect(surveySendBlockersOf({ ...APPROVED_COPY, approvals: [] }, true)).toEqual(["QUESTION_SET_NOT_PUBLISHABLE"]);
    expect(surveySendBlockersOf(APPROVED_COPY, true)).toEqual([]);
  });
});
