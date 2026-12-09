import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { DEMO_DILEMMAS } from "./demoDilemmas.js";
import { DEMO_DILEMMAS_12 } from "./demoDilemmas12.js";
import { DRAFT_REGIONAL_DILEMMAS, REGIONAL_DRAFT_QUESTION_SET } from "./drafts/regionalDilemmas.draft.js";
import {
  axisSideCountOf,
  DEMO_QUESTION_SET,
  DEMO_QUESTION_SET_12,
  PUBLIC_QUESTION_SET,
  publicationIssuesOf,
  publicQuestionSetOf,
  QUESTION_SET_LABELS,
  REQUIRED_APPROVAL_GATES,
  themesOf,
} from "./questionSets.js";
import type { UiApprovalRecord, UiQuestionSet } from "./questionSets.js";

/*
 * 地域価値観診断の質問セット（DEMO・DRAFT・APPROVED）と、公開の画面で使うセットの決め方の確認。
 * - A5〜A7 の承認までは、公開の画面は DEMO だけを使う。
 * - DRAFT は公開の画面で使えない。APPROVED は、A5〜A7 の承認の記録がそろったときだけ使える。
 * - 未承認の下書き（drafts/）は、公開のビルド（利用者向け・分析者向け）の入口から読み込みをたどっても届かない。
 * ここで使う承認の記録は、テストのための架空の値で、実際の承認ではない。
 */

/** テストのための架空の承認の記録（実際の承認ではない） */
function fictionalApprovals(gates: readonly string[] = REQUIRED_APPROVAL_GATES): UiApprovalRecord[] {
  return gates.map((gate) => ({
    gate: gate as UiApprovalRecord["gate"],
    approvedBy: "テスト用の架空の承認者",
    approvedOn: "2026-12-01",
    record: "tests/fictional-approval-record.md",
  }));
}

/** 下書きの質問をもとにした、APPROVED の形の写し（表示や判定の確かめ用。公開しない） */
function approvedCopy(overrides: Partial<UiQuestionSet> = {}): UiQuestionSet {
  return {
    setId: "test-approved-copy",
    status: "APPROVED",
    label: "テスト用の写し",
    questions: DRAFT_REGIONAL_DILEMMAS.map((question) => ({ ...question, isDemo: false })),
    approvals: fictionalApprovals(),
    ...overrides,
  };
}

describe("公開の画面で使う質問セット", () => {
  it("A5〜A7 の承認までは、公開の画面（/values と /values/v2）は架空の DEMO（12問版）を使い、使えない理由はない", () => {
    expect(PUBLIC_QUESTION_SET).toBe(DEMO_QUESTION_SET_12);
    expect(PUBLIC_QUESTION_SET.status).toBe("DEMO");
    expect(PUBLIC_QUESTION_SET.questions).toBe(DEMO_DILEMMAS_12);
    expect(PUBLIC_QUESTION_SET.questions).toHaveLength(12);
    expect(PUBLIC_QUESTION_SET.questions.every((question) => question.isDemo)).toBe(true);
    expect(publicationIssuesOf(PUBLIC_QUESTION_SET)).toEqual([]);
  });

  it("下書き（DRAFT）は、構造が正しくても公開の画面で使えず、渡すと DEMO に戻る", () => {
    expect(REGIONAL_DRAFT_QUESTION_SET.status).toBe("DRAFT");
    expect(REGIONAL_DRAFT_QUESTION_SET.approvals).toEqual([]);
    expect(publicationIssuesOf(REGIONAL_DRAFT_QUESTION_SET)).toEqual(["DRAFT_IS_NOT_PUBLIC"]);
    expect(publicQuestionSetOf(REGIONAL_DRAFT_QUESTION_SET)).toBe(DEMO_QUESTION_SET_12);
  });

  it("APPROVED は、A5・A6・A7 の承認の記録がそろわないと使えない（記録がない、足りない、欠けた項目がある）", () => {
    expect(publicationIssuesOf(approvedCopy({ approvals: [] }))).toEqual([
      "MISSING_APPROVAL_A5",
      "MISSING_APPROVAL_A6",
      "MISSING_APPROVAL_A7",
    ]);
    expect(publicationIssuesOf(approvedCopy({ approvals: fictionalApprovals(["A5", "A6"]) }))).toEqual([
      "MISSING_APPROVAL_A7",
    ]);
    const [a5, a6, a7] = fictionalApprovals();
    if (a5 === undefined || a6 === undefined || a7 === undefined) {
      throw new Error("the fictional approvals are incomplete");
    }
    expect(
      publicationIssuesOf(
        approvedCopy({
          approvals: [
            { ...a5, approvedBy: " " },
            { ...a6, approvedOn: "2026-02-30" },
            { ...a7, record: "" },
          ],
        }),
      ),
    ).toEqual(["INCOMPLETE_APPROVAL_A5", "INCOMPLETE_APPROVAL_A6", "INCOMPLETE_APPROVAL_A7"]);
    // 下書きを、状態だけ APPROVED に書き換えても使えない（記録がなく、架空データの印も残る）
    expect(publicationIssuesOf({ ...REGIONAL_DRAFT_QUESTION_SET, status: "APPROVED" })).toEqual([
      "MISSING_APPROVAL_A5",
      "MISSING_APPROVAL_A6",
      "MISSING_APPROVAL_A7",
      "APPROVED_QUESTION_MARKED_AS_DEMO",
    ]);
    for (const set of [approvedCopy({ approvals: [] }), { ...REGIONAL_DRAFT_QUESTION_SET, status: "APPROVED" as const }]) {
      expect(publicQuestionSetOf(set)).toBe(DEMO_QUESTION_SET_12);
    }
  });

  it("承認の記録がそろった APPROVED のセットだけが、そのまま公開の画面のセットになる（架空の記録で確かめる）", () => {
    const approved = approvedCopy();
    expect(publicationIssuesOf(approved)).toEqual([]);
    expect(publicQuestionSetOf(approved)).toBe(approved);
  });

  it("結果画面の前提（どの軸も考え方A側とB側に同じ回数ずつ出て、その回数がすべての軸で同じ）が崩れたセットは、状態によらず使えない", () => {
    const [first, second, ...rest] = DEMO_DILEMMAS;
    if (first === undefined || second === undefined) {
      throw new Error("the demo questions are incomplete");
    }
    // 2問目の考え方Aを1問目と同じ軸にする（その軸がA側に2回、元の軸がA側に0回）
    const twice = [first, { ...second, optionA: { ...second.optionA, valueAxisId: first.optionA.valueAxisId } }, ...rest];
    expect(publicationIssuesOf({ ...DEMO_QUESTION_SET, questions: twice })).toContain("AXIS_SIDES_UNBALANCED");
    // 1問目の考え方AとBを同じ軸にする（計算が誤りとして断る）
    const same = [{ ...first, optionB: { ...first.optionB, valueAxisId: first.optionA.valueAxisId } }, second, ...rest];
    expect(publicationIssuesOf({ ...DEMO_QUESTION_SET, questions: same })).toEqual(
      expect.arrayContaining(["INVALID_QUESTIONS", "AXIS_SIDES_UNBALANCED"]),
    );
    // 仮データ（各軸1回ずつ）に下書きの3問を足すと、軸ごとの回数がそろわない
    expect(publicationIssuesOf({ ...DEMO_QUESTION_SET, questions: [...DEMO_DILEMMAS, ...DRAFT_REGIONAL_DILEMMAS.slice(0, 3)] })).toContain(
      "AXIS_SIDES_UNBALANCED",
    );
    // 公平性と暮らしの安定だけが、A側にもB側にも1回ずつ多く出る（A・Bは同じ回数だが、軸ごとの回数が違う）
    const uneven = [
      ...DEMO_DILEMMAS,
      { ...first, questionId: "test-extra-1", optionA: { ...first.optionA, valueAxisId: "FAIRNESS" as const }, optionB: { ...first.optionB, valueAxisId: "STABILITY" as const } },
      { ...first, questionId: "test-extra-2", optionA: { ...first.optionA, valueAxisId: "STABILITY" as const }, optionB: { ...first.optionB, valueAxisId: "FAIRNESS" as const } },
    ];
    expect(publicationIssuesOf({ ...DEMO_QUESTION_SET, questions: uneven })).toEqual(["AXIS_SIDES_UNBALANCED"]);
    expect(publicationIssuesOf({ ...DEMO_QUESTION_SET, questions: [] })).toEqual(["NO_QUESTIONS"]);
    // DEMO に架空データの印のない質問が混ざると使えない
    expect(
      publicationIssuesOf({ ...DEMO_QUESTION_SET, questions: [{ ...first, isDemo: false }, second, ...rest] }),
    ).toEqual(["DEMO_QUESTION_NOT_MARKED"]);
  });

  it("質問の数も、軸ごとの回数も固定しない（6問版は1回ずつ、12問版は2回ずつで、どちらも使える）", () => {
    expect(publicationIssuesOf(DEMO_QUESTION_SET)).toEqual([]);
    expect(publicationIssuesOf(DEMO_QUESTION_SET_12)).toEqual([]);
    expect(DEMO_QUESTION_SET.questions).toHaveLength(6);
    expect(DEMO_QUESTION_SET_12.questions).toHaveLength(12);
  });
});

describe("質問セットの状態ごとの表示と、テーマのまとめ方", () => {
  it("DEMO は架空データ、DRAFT は未承認の下書きであることを出し、APPROVED はどちらも出さない", () => {
    expect(QUESTION_SET_LABELS.DEMO).toMatchObject({ badge: "デモ版", banner: "デモ用の架空データです" });
    // 公式データの根拠がない質問は、仮想的な判断場面として出す（2026-12-09、コンテスト向けの公開）
    expect(QUESTION_SET_LABELS.DEMO.notice).toContain("公式データに基づく根拠はまだないため、どの質問も仮想的な判断場面です。");
    expect(QUESTION_SET_LABELS.DRAFT).toMatchObject({
      badge: "未承認の下書き",
      banner: "未承認の下書きの質問です（ローカルでの確認専用）",
    });
    expect(QUESTION_SET_LABELS.DRAFT.notice).not.toContain("ある町");
    expect(QUESTION_SET_LABELS.APPROVED).toEqual({ badge: null, banner: null, noticeTag: null, notice: null });
  });

  it("テーマは重ねずに最初に出てくる順で数える（6問版は6テーマに1問ずつ、12問版は6テーマに2問ずつ、DRAFT も6テーマに2問ずつ）", () => {
    expect(themesOf(DEMO_DILEMMAS_12).map((theme) => [theme.themeId, theme.firstIndex, theme.count])).toEqual(
      themesOf(DEMO_DILEMMAS).map((theme, index) => [theme.themeId, index * 2, 2]),
    );
    expect(themesOf(DEMO_DILEMMAS).map((theme) => [theme.themeId, theme.firstIndex, theme.count])).toEqual(
      DEMO_DILEMMAS.map((question, index) => [question.themeId, index, 1]),
    );
    expect(themesOf(DRAFT_REGIONAL_DILEMMAS).map((theme) => [theme.themeLabel, theme.firstIndex, theme.count])).toEqual([
      ["人口減少・地域活性化", 0, 2],
      ["防災", 2, 2],
      ["教育・子育て", 4, 2],
      ["地域交通", 6, 2],
      ["地域経済・雇用", 8, 2],
      ["医療・福祉", 10, 2],
    ]);
  });

  it("軸がA側とB側に出る回数は、DEMO が1回ずつ、DRAFT の12問が2回ずつ（前半の6問だけなら1回ずつ）。回数がそろわないときは null", () => {
    expect(axisSideCountOf(DEMO_DILEMMAS)).toBe(1);
    expect(axisSideCountOf(DRAFT_REGIONAL_DILEMMAS)).toBe(2);
    expect(axisSideCountOf(DRAFT_REGIONAL_DILEMMAS.slice(0, 6))).toBe(1);
    expect(axisSideCountOf(DRAFT_REGIONAL_DILEMMAS.slice(0, 3))).toBeNull();
    expect(axisSideCountOf([])).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// 公開のビルドに下書きが入らないこと
// ---------------------------------------------------------------------------

const WEB_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SOURCE_EXTENSIONS = [".ts", ".tsx"] as const;

/**
 * vite.config.ts の別名。ビルドの種類（利用者向け・分析者向け）で行き先が変わるので、両方をたどる。
 * 入口は index.html が読み込む src/main.tsx。
 */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  "#app-routes": ["src/app/visitor/routes.tsx", "src/app/analyst/routes.tsx"],
  "#past-election": ["src/app/public/pastElection.tsx", "src/app/public/pastElectionExcluded.ts"],
  "#local-election": ["src/app/public/localElection.tsx", "src/app/public/localElectionExcluded.ts"],
};

function isFile(candidate: string): boolean {
  return existsSync(candidate) && statSync(candidate).isFile();
}

function resolveSpecifier(fromFile: string, specifier: string): readonly string[] {
  const aliased = ALIASES[specifier];
  if (aliased !== undefined) {
    return aliased.map((relative) => path.join(WEB_ROOT, relative));
  }
  if (!specifier.startsWith(".")) {
    // パッケージ（react、@ehime-vote-navigator/* など）。apps/web の下書きは含まない
    return [];
  }
  const base = path.resolve(path.dirname(fromFile), specifier);
  const stem = base.replace(/\.(?:[cm]?js|jsx)$/u, "");
  const candidates = [
    ...SOURCE_EXTENSIONS.map((extension) => `${stem}${extension}`),
    base,
    ...SOURCE_EXTENSIONS.map((extension) => path.join(base, `index${extension}`)),
  ];
  const found = candidates.find(isFile);
  return found === undefined || !SOURCE_EXTENSIONS.some((extension) => found.endsWith(extension)) ? [] : [found];
}

/** 入口から、import・export from・動的な import をたどって届くソースのファイル（型だけの読み込みも含めて厳しめに見る） */
function reachableModules(entries: readonly string[]): ReadonlySet<string> {
  const seen = new Set<string>();
  const queue = entries.map((entry) => path.join(WEB_ROOT, entry));
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    const info = ts.preProcessFile(readFileSync(file, "utf8"), true, true);
    for (const imported of info.importedFiles) {
      queue.push(...resolveSpecifier(file, imported.fileName));
    }
  }
  return seen;
}

function relativeOf(file: string): string {
  return path.relative(WEB_ROOT, file).split(path.sep).join("/");
}

describe("未承認の質問（DRAFT）は公開のビルドに入らない", () => {
  const reachable = [...reachableModules(["src/main.tsx"])].map(relativeOf).sort();

  it("ビルドの入口（src/main.tsx）から読み込みをたどると、両方のルート、地域価値観診断の画面、質問セットに届く", () => {
    expect(reachable).toEqual(
      expect.arrayContaining([
        "src/App.tsx",
        "src/app/visitor/routes.tsx",
        "src/app/analyst/routes.tsx",
        "src/app/public/pages.tsx",
        "src/features/values-v2/ValuesDiagnosisV2.tsx",
        "src/features/values-v2/questionSets.ts",
        "src/features/values-v2/demoDilemmas.ts",
      ]),
    );
  });

  it("下書き（features/values-v2/drafts/）、地域の傾向調査の試作（features/values-survey/）、ローカル専用のプレビュー、テストのファイルには届かない", () => {
    expect(reachable.filter((file) => file.startsWith("src/features/values-v2/drafts/"))).toEqual([]);
    expect(reachable.filter((file) => file.startsWith("src/features/values-survey/"))).toEqual([]);
    expect(reachable.filter((file) => file.startsWith("src/features/values-v2/preview/"))).toEqual([]);
    expect(reachable.filter((file) => /\.test\.tsx?$/u.test(file))).toEqual([]);
  });

  it("実データの根拠を読む部品と、それを出す部品（ローカル専用のプレビューだけが使う）には届かない", () => {
    expect(reachable).not.toContain("src/features/values-v2/regionalEvidence.ts");
    expect(reachable).not.toContain("src/features/values-v2/components/RegionalEvidence.tsx");
  });

  it("届くファイルのどれにも、地域の傾向調査の試作の画面の文（お願い、同意のボタン、年代の区分）が書かれていない", () => {
    const texts = ["地域の傾向調査への協力のお願い", "同意して回答する", "18〜29歳", "地域の傾向調査の集計"];
    for (const file of reachable) {
      const source = readFileSync(path.join(WEB_ROOT, file), "utf8");
      for (const text of texts) {
        expect(source.includes(text), `${file}: ${text}`).toBe(false);
      }
    }
  });

  it("届くファイルのどれにも、下書きの状況文と考え方の文が書かれていない（写して公開していない）", () => {
    const texts = DRAFT_REGIONAL_DILEMMAS.flatMap((question) => [
      question.situation,
      question.optionA.text,
      question.optionB.text,
    ]);
    for (const file of reachable) {
      const source = readFileSync(path.join(WEB_ROOT, file), "utf8");
      for (const text of texts) {
        expect(source.includes(text), `${file}: ${text}`).toBe(false);
      }
    }
  });
});
