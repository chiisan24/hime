import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createElectionAdminService } from "../apps/api/src/election/admin/adminService.js";
import { ElectionRealExportSchema } from "../apps/api/src/election/real/exportSchema.js";
import { buildDraft, formOf } from "../apps/web/src/app/analyst/electionAdmin/adminForm.js";
import { decodeImportBytes, parseImportText } from "../apps/web/src/app/analyst/electionAdmin/importFile.js";
import { importTemplateText } from "../apps/web/src/app/analyst/electionAdmin/importTemplate.js";

/*
 * 画面の「記入例のファイルをダウンロード」で配るテンプレートが、そのまま取り込めて、
 * 取り込んだ内容が既存のAPIの検査（プレビューと保存）に通ることを、通しで確かめる。
 * 架空の選挙だけを使い、一時フォルダの中だけで動かす（実データも通信も使わない）。
 */

const TRACKED = {
  elections: [
    {
      candidates: [{ candidateId: "tracked-a", name: "登録 甲", nameForms: ["登録 甲"] }],
      electionDate: "2022-11-20",
      electionId: "tracked-current",
      name: "テスト用の現在の選挙",
      status: "CURRENT",
    },
  ],
  schemaVersion: 1,
};

let workspace: string;

beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "election-admin-template-"));
  await mkdir(join(workspace, "config", "election"), { recursive: true });
  await writeFile(join(workspace, "config", "election", "elections.json"), JSON.stringify(TRACKED));
  await mkdir(join(workspace, "data", "real"), { recursive: true });
});

afterEach(async () => {
  await rm(workspace, { force: true, recursive: true });
});

describe("登録用テンプレート", () => {
  it("そのまま取り込めて、APIの検査と保存に通り、何も承認されない", async () => {
    const decoded = decodeImportBytes(new TextEncoder().encode(importTemplateText()));
    expect(decoded.ok).toBe(true);
    const parsed = parseImportText(decoded.ok ? decoded.text : "", {
      elections: [],
      manual: [],
      reservedElectionIds: new Set(["tracked-current"]),
    });
    expect(parsed.ok ? [] : parsed.issues).toEqual([]);
    if (!parsed.ok) {
      return;
    }
    const [imported] = parsed.elections;
    if (imported === undefined || imported.manual === null) {
      throw new Error("the template has no election");
    }
    const elections = [imported.election];
    const manual = [imported.manual];
    const draft = buildDraft(formOf(imported.election, imported.manual), elections, manual, new Set(["tracked-current"]));

    const service = createElectionAdminService({ now: () => new Date("2026-12-09T03:00:00.000Z"), workspaceRoot: workspace });
    const preview = await service.preview(draft);
    expect(preview.ok && !preview.value.valid ? preview.value.issues : []).toEqual([]);
    expect(preview.ok && preview.value.valid && preview.value.summary.displayed.every((value) => value.origin === "MANUAL")).toBe(true);

    const saved = await service.save(draft);
    expect(saved.ok).toBe(true);
    const file = ElectionRealExportSchema.parse(
      JSON.parse(await readFile(join(workspace, "data", "real", "election", "export", "election-real.json"), "utf8")),
    );
    expect(file.election).toMatchObject({ electionId: "election-2026-04-26", name: "架空市長選挙（記入例）" });
    expect(file.facts).toHaveLength(16);
    expect(file.counts.approvedFacts).toBe(0);
    expect(file.materials.every((material) => material.textLayer === "MANUAL" && material.usage.status === "UNKNOWN")).toBe(true);
  });
});
