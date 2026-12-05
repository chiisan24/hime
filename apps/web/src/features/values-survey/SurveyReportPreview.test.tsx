// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import "../../../../../tests/harness/react-renderer.js";
import { REGIONAL_DRAFT_QUESTION_SET } from "../values-v2/drafts/regionalDilemmas.draft.js";
import { SurveyReportPreview } from "./SurveyReportPreview.js";

/*
 * 【試作】地域の傾向調査の集計の見本（架空データ）の表示の確認。
 * 架空であることと参考の値であることを出し、人数の少ない区分は数を出さない。
 */

const SET = REGIONAL_DRAFT_QUESTION_SET;

function statuses(dimension: "AGE" | "GENDER"): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`[data-survey-table='${dimension}'] [data-survey-status]`)).map(
    (row) => row.dataset.surveyStatus ?? "",
  );
}

describe("地域の傾向調査の集計の見本（試作・架空データ）", () => {
  it("架空のデータであること、自分から回答した人だけの参考の値であることを出す", () => {
    render(<SurveyReportPreview questionSet={SET} />);
    expect(screen.getByRole("heading", { level: 1, name: "地域の傾向調査の集計（見本）" })).toBeInTheDocument();
    expect(screen.getByText(/架空のデータで作った見本です。実際の回答や、愛媛の実際の傾向ではありません。/u)).toBeInTheDocument();
    expect(screen.getByText(/住民全体の考え方を表すものではなく参考の値です/u)).toBeInTheDocument();
    expect(screen.getByText(/年代と性別の組み合わせの表は、まだ作りません/u)).toBeInTheDocument();
  });

  it("400人の見本では、全体・年代別・性別の表を出し、人数の少ない「その他」は数を出さず、表示しない区分の合計を書く", () => {
    render(<SurveyReportPreview questionSet={SET} />);
    expect(document.querySelector("[data-survey-report='published']")).not.toBeNull();
    expect(document.querySelector("[data-survey-table='OVERALL']")).toHaveTextContent("400人");
    expect(statuses("AGE").every((status) => status === "PUBLISHED")).toBe(true);
    const other = document.querySelector("[data-survey-table='GENDER'] [data-survey-group='OTHER']");
    expect(other).toHaveAttribute("data-survey-status", "SUPPRESSED");
    expect(other).toHaveTextContent("表示しません（10人未満の区分を守るため）");
    expect(statuses("GENDER").filter((status) => status === "SUPPRESSED").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/表示しない区分の合計: \d+人/u)).toBeInTheDocument();
  });

  it("8人の見本では何も出さず、40人の見本では、出さない区分は0か2つ以上になる", () => {
    render(<SurveyReportPreview questionSet={SET} />);
    fireEvent.click(screen.getByRole("radio", { name: "8人" }));
    expect(document.querySelector("[data-survey-report='too-few']")).toHaveTextContent("回答が10人に満たないため、集計を表示しません。");
    expect(document.querySelector("[data-survey-table]")).toBeNull();

    fireEvent.click(screen.getByRole("radio", { name: "40人" }));
    for (const dimension of ["AGE", "GENDER"] as const) {
      const suppressed = statuses(dimension).filter((status) => status === "SUPPRESSED").length;
      expect(suppressed === 0 || suppressed >= 2, dimension).toBe(true);
    }
  });

  it("質問を選ぶと、その質問の状況文と考え方A・Bを出す", () => {
    render(<SurveyReportPreview questionSet={SET} />);
    const last = SET.questions[SET.questions.length - 1];
    if (last === undefined) {
      throw new Error("the draft is empty");
    }
    fireEvent.change(screen.getByRole("combobox", { name: "質問" }), { target: { value: last.questionId } });
    expect(screen.getByText(last.situation)).toBeInTheDocument();
    expect(screen.getByText(last.optionA.text)).toBeInTheDocument();
    expect(screen.getByText(last.optionB.text)).toBeInTheDocument();
  });
});
