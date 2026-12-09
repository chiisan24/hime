import { describe, expect, it } from "vitest";

import { syntheticElectionRealExport } from "../../../../../tests/harness/election-real/webExport.js";
import { parseElectionRealData } from "./electionRealParse.js";

type Json = Record<string, unknown>;

function errorsOf(raw: unknown): readonly string[] {
  const result = parseElectionRealData(raw);
  return result.ok ? [] : result.errors;
}

function mutated(change: (data: Json) => void): Json {
  const data = syntheticElectionRealExport();
  change(data);
  return data;
}

function factsOf(data: Json): Json[] {
  return data["facts"] as Json[];
}

describe("書き出しファイルの検査", () => {
  it("正しい書き出しは、そのまま画面で使う形になる", () => {
    const result = parseElectionRealData(syntheticElectionRealExport());

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.data.candidates.map((candidate) => candidate.candidateId)).toEqual(["test-a", "test-b", "test-c"]);
    expect(result.data.facts).toHaveLength(17);
    expect(result.data.counts).toMatchObject({ approvedFacts: 7, confirmedMaterials: 1, materials: 4 });
    expect(result.data.policy.status).toBe("NOT_READY");
  });

  it.each([
    ["オブジェクトでない値", null],
    ["配列", []],
    ["文字列", "election-real"],
  ])("%s は読み込まない", (_name, raw) => {
    expect(errorsOf(raw)).toEqual(["先頭: オブジェクトが必要です"]);
  });

  it.each([
    ["kind", { kind: "OTHER" }],
    ["schemaVersion", { schemaVersion: 2 }],
    ["publication（公開用のファイルは読み込まない）", { publication: "PUBLIC" }],
    ["dataKind", { dataKind: "FIXTURE" }],
  ])("%s が違う書き出しは読み込まない", (_name, patch) => {
    expect(errorsOf({ ...syntheticElectionRealExport(), ...patch })).not.toEqual([]);
  });

  it("選挙情報の更新画面で手入力した値と出典を読み込み、未承認のまま扱う", () => {
    const data = mutated((value) => {
      const materials = value["materials"] as Json[];
      const manual = { ...materials[0], sourceId: "manual-1", textLayer: "MANUAL" };
      value["materials"] = [...materials, manual];
      const facts = factsOf(value);
      value["facts"] = [
        { ...facts[0], factId: "manual-1.turnout-percent", locator: { kind: "manual-entry" }, review: { blockedBy: null, reviewedAt: null, reviewerId: null, status: "PENDING" }, sourceId: "manual-1" },
        ...facts,
      ];
      value["counts"] = { ...(value["counts"] as Json), facts: facts.length + 1, materials: materials.length + 1, pendingFacts: Number((value["counts"] as Json)["pendingFacts"]) + 1 };
    });

    const result = parseElectionRealData(data);

    expect(result.ok ? result.data.facts[0]?.locator : result.errors).toEqual({ kind: "manual-entry" });
    expect(result.ok && result.data.materials.at(-1)?.textLayer).toBe("MANUAL");
  });

  it("政策の状態が NOT_READY でない書き出しは読み込まない（政策は、このファイルから表示しない）", () => {
    const data = mutated((value) => {
      value["policy"] = { reasons: [], status: "READY" };
    });

    expect(errorsOf(data).join("\n")).toContain("policy.status");
  });

  it("利用条件が確認済みでない資料の事実が「承認済み」なら、ファイル全体を読み込まない", () => {
    const data = mutated((value) => {
      const turnout = factsOf(value).find((fact) => fact["factId"] === "test-turnout.voters");
      turnout!["review"] = { blockedBy: null, reviewedAt: "2099-04-13T00:00:00.000Z", reviewerId: "tester", status: "APPROVED" };
      (value["counts"] as Json)["approvedFacts"] = 8;
      (value["counts"] as Json)["pendingFacts"] = 9;
    });

    expect(errorsOf(data).join("\n")).toContain("利用条件が確認済みで採用の資料でない事実は、承認済みにできません");
  });

  it("採用外（EXCLUDED）の資料の事実が「承認済み」なら、読み込まない", () => {
    const data = mutated((value) => {
      const count = (value["materials"] as Json[]).find((entry) => entry["sourceId"] === "test-count");
      count!["adoptionDecision"] = "EXCLUDED";
    });

    expect(errorsOf(data).join("\n")).toContain("承認済みにできません");
  });

  it("書き出しに含まれない資料や候補者を指す事実は読み込まない", () => {
    expect(
      errorsOf(
        mutated((value) => {
          factsOf(value)[0]!["sourceId"] = "unknown-source";
        }),
      ).join("\n"),
    ).toContain("書き出しに含まれない資料");
    expect(
      errorsOf(
        mutated((value) => {
          factsOf(value)[3]!["candidateId"] = "unknown-candidate";
        }),
      ).join("\n"),
    ).toContain("書き出しに含まれない候補者");
  });

  it("得票数が候補者IDを持たない事実、候補者別でない事実が候補者IDを持つ事実は読み込まない", () => {
    expect(
      errorsOf(
        mutated((value) => {
          factsOf(value)[3]!["candidateId"] = null;
        }),
      ).join("\n"),
    ).toContain("候補者別の得票数だけが候補者IDを持つ");
    expect(
      errorsOf(
        mutated((value) => {
          factsOf(value)[0]!["candidateId"] = "test-a";
        }),
      ).join("\n"),
    ).toContain("候補者別の得票数だけが候補者IDを持つ");
  });

  it("事実の件数が合わない書き出しは読み込まない", () => {
    const data = mutated((value) => {
      (value["counts"] as Json)["facts"] = 99;
    });

    expect(errorsOf(data).join("\n")).toContain("counts");
  });

  it("同じ事実IDが重複する書き出しは読み込まない", () => {
    const data = mutated((value) => {
      factsOf(value)[1]!["factId"] = factsOf(value)[0]!["factId"];
    });

    expect(errorsOf(data).join("\n")).toContain("重複");
  });

  it("値のない事実（数値も日付もない）は読み込まない。選挙公報の注記だけが文の値を持てる", () => {
    const data = mutated((value) => {
      factsOf(value)[3]!["valueNumber"] = null;
    });

    expect(errorsOf(data).join("\n")).toContain("数値または日付の値が必要です");
  });

  it("形の合わない値は、場所を示して知らせる", () => {
    const data = mutated((value) => {
      factsOf(value)[0]!["valueDate"] = "2099/03/20";
      factsOf(value)[1]!["kind"] = "ranking";
      (factsOf(value)[2]!["locator"] as Json)["kind"] = "free-text";
    });

    const errors = errorsOf(data).join("\n");
    expect(errors).toContain("facts[0].valueDate");
    expect(errors).toContain("facts[1].kind");
    expect(errors).toContain("facts[2].locator.kind");
  });

  it("余分な項目を足しても、検査は通った項目だけを画面に渡す（未知の項目は持ち込まない）", () => {
    const data = mutated((value) => {
      value["ranking"] = [{ candidateId: "test-b", rank: 1 }];
      factsOf(value)[0]!["aiSummary"] = "AIによる要約";
    });
    const result = parseElectionRealData(data);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(JSON.stringify(result.data)).not.toContain("aiSummary");
      expect(JSON.stringify(result.data)).not.toContain("rank");
    }
  });
});
