// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";

import type { AdminDraft, AdminState, AdminSummary, ElectionAdminClient } from "./adminApi.js";
import { ElectionAdminView } from "./ElectionAdminPage.js";
import { importTemplateText } from "./importTemplate.js";

/*
 * 「選挙情報の更新」画面を、架空のデータと偽のAPIクライアントで確認する（通信しない）。
 */

const SOURCE = {
  issuer: "テスト用の選挙管理委員会",
  officialUrl: "https://example.go.jp/result",
  publishedAt: "2099-11-16",
  role: "TURNOUT",
  sourceId: "manual-1",
  sourceType: "official-result",
  title: "テスト用の投票結果",
};

const STATE: AdminState = {
  current: null,
  currentError: null,
  localElections: [
    {
      candidates: [{ candidateId: "test-a", name: "テスト 甲", nameForms: ["テスト 甲"] }],
      electionDate: "2099-11-15",
      electionId: "test-local-2026",
      name: "テスト用のローカル選挙",
      status: "PAST",
    },
  ],
  manual: [
    {
      electionId: "test-local-2026",
      enteredAt: "2026-12-09T03:00:00.000Z",
      entries: [{ candidateId: null, kind: "turnout-percent", note: null, sourceId: "manual-1", valueDate: null, valueNumber: 55.5 }],
      sources: [SOURCE],
    },
  ],
  plan: null,
  trackedElections: [{ electionId: "tracked-current", name: "テスト用の現在の選挙", status: "CURRENT" }],
};

const SUMMARY: AdminSummary = {
  candidates: [{ candidateId: "test-a", name: "テスト 甲" }],
  counts: { approvedFacts: 0, confirmedMaterials: 0, facts: 1, materials: 1, pendingFacts: 1 },
  displayed: [
    {
      adoptionDecision: "EXCLUDED",
      blockedBy: null,
      candidateId: null,
      kind: "turnout-percent",
      origin: "MANUAL",
      reviewStatus: "PENDING",
      sourceTitle: "テスト用の投票結果",
      usageStatus: "UNKNOWN",
      valueDate: null,
      valueText: "60.25%",
    },
  ],
  election: { electionDate: "2099-11-15", electionId: "test-local-2026", name: "テスト用のローカル選挙", status: "PAST" },
  findings: [],
  generatedAt: "2026-12-09T03:00:00.000Z",
  materials: [
    {
      adoptionDecision: "EXCLUDED",
      issuer: SOURCE.issuer,
      officialUrl: SOURCE.officialUrl,
      origin: "MANUAL",
      publishedAt: SOURCE.publishedAt,
      role: SOURCE.role,
      sourceId: SOURCE.sourceId,
      sourceType: SOURCE.sourceType,
      title: SOURCE.title,
      usageEvidence: "利用条件はまだ確認していません。",
      usageStatus: "UNKNOWN",
    },
  ],
};

const CHANGES = {
  exportElection: { from: null, to: "テスト用のローカル選挙" },
  localRegistry: "UNCHANGED",
  manualEntries: "UPDATED",
} as const;

type FakeClient = Readonly<{
  loadState: Mock<ElectionAdminClient["loadState"]>;
  preview: Mock<ElectionAdminClient["preview"]>;
  save: Mock<ElectionAdminClient["save"]>;
}>;

function fakeClient(overrides: Partial<FakeClient> = {}): FakeClient {
  return {
    loadState: overrides.loadState ?? vi.fn<ElectionAdminClient["loadState"]>(async () => ({ data: STATE, ok: true })),
    preview:
      overrides.preview ??
      vi.fn<ElectionAdminClient["preview"]>(async () => ({ data: { changes: CHANGES, summary: SUMMARY, valid: true }, ok: true })),
    save:
      overrides.save ??
      vi.fn<ElectionAdminClient["save"]>(async () => ({
        data: { backup: "data/real/election/history/20261209T030000000Z", changes: CHANGES, summary: SUMMARY },
        ok: true,
      })),
  };
}

function renderView(client: ElectionAdminClient, confirmDiscard: (message: string) => boolean = () => true) {
  return render(
    <MemoryRouter>
      <ElectionAdminView client={client} confirmDiscard={confirmDiscard} downloadTemplate={() => undefined} />
    </MemoryRouter>,
  );
}

function chooseFile(content: BlobPart) {
  const input = document.querySelector("input[type='file']") as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([content], "election.json", { type: "application/json" })] } });
}

afterEach(() => {
  cleanup();
});

describe("ElectionAdminView", () => {
  it("connects only when an entrance is chosen, and edits a registered election", async () => {
    const client = fakeClient();
    renderView(client);

    expect(screen.getByRole("heading", { level: 1, name: "選挙情報の更新" })).toBeDefined();
    expect(client.loadState).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /登録済みの選挙を編集する/u }));
    const name = (await screen.findByLabelText("選挙名（必須）")) as HTMLInputElement;
    expect(name.value).toBe("テスト用のローカル選挙");
    const turnout = screen.getByLabelText("投票率（%）") as HTMLInputElement;
    expect(turnout.value).toBe("55.5");
    // IDは入力欄に出さない（自動で付け、登録済みのIDは変えない）
    expect(screen.queryByLabelText(/選挙ID/u)).toBeNull();

    fireEvent.change(turnout, { target: { value: "60.25" } });
    fireEvent.click(screen.getByRole("button", { name: "入力内容を確かめる（まだ保存しません）" }));

    const preview = await screen.findByText("保存するとこうなります（まだ保存していません）");
    const area = preview.closest("[data-admin-preview]") as HTMLElement;
    expect(within(area).getByText("60.25%")).toBeDefined();
    expect(within(area).getAllByText("手入力").length).toBeGreaterThan(0);
    const sent = client.preview.mock.calls[0]?.[0] as AdminDraft;
    expect(sent.targetElectionId).toBe("test-local-2026");
    expect(sent.manual.find((block) => block.electionId === "test-local-2026")?.entries).toEqual([
      { candidateId: null, kind: "turnout-percent", note: null, sourceId: "manual-1", valueDate: null, valueNumber: 60.25 },
    ]);

    const save = screen.getByRole("button", { name: "保存する" }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);

    expect(await screen.findByText("保存しました")).toBeDefined();
    expect(client.save.mock.calls[0]?.[0]).toEqual(sent);
  });

  it("registers a new election with IDs made automatically", async () => {
    const client = fakeClient();
    renderView(client);

    fireEvent.click(screen.getByRole("button", { name: /新しい選挙を登録する/u }));
    fireEvent.change(await screen.findByLabelText("選挙名（必須）"), { target: { value: "架空町長選挙" } });
    fireEvent.change(screen.getByLabelText("投票日（必須）"), { target: { value: "2027-04-25" } });
    fireEvent.change(screen.getByLabelText("選挙の状態（必須）"), { target: { value: "PLANNED" } });
    fireEvent.change(screen.getByLabelText("候補者1の氏名（必須）"), { target: { value: "見本 一郎" } });
    fireEvent.click(screen.getByRole("button", { name: "入力内容を確かめる（まだ保存しません）" }));

    await waitFor(() => expect(client.preview).toHaveBeenCalledTimes(1));
    const sent = client.preview.mock.calls[0]?.[0] as AdminDraft;
    expect(sent.targetElectionId).toBe("election-2027-04-25");
    expect(sent.elections.at(-1)).toEqual({
      candidates: [{ candidateId: "candidate-1", name: "見本 一郎", nameForms: ["見本 一郎"] }],
      electionDate: "2027-04-25",
      electionId: "election-2027-04-25",
      name: "架空町長選挙",
      status: "PLANNED",
    });
    // 登録済みの選挙は、そのまま送る（IDを変えない）
    expect(sent.elections[0]?.electionId).toBe("test-local-2026");
  });

  it("rejects a broken file without touching the form, and says where and how to fix it", async () => {
    const client = fakeClient();
    renderView(client);
    fireEvent.click(screen.getByRole("button", { name: /ファイルから一括登録する/u }));
    await screen.findByText("ファイルを選ぶ");

    chooseFile(
      JSON.stringify({
        elections: [{ candidates: [{ name: "見本 一郎", nameForms: "見本 一郎" }], electionDate: "2027-04-25", name: "架空町長選挙", status: "CURRENT" }],
        schemaVersion: 1,
      }),
    );

    const issues = await screen.findByText(/ファイルを取り込めませんでした/u);
    const list = issues.closest("section") as HTMLElement;
    expect(within(list).getByText(/CURRENT（現在の選挙）は使えません/u)).toBeDefined();
    expect(within(list).getByText(/「nameForms」（資料上の氏名の書き方）が配列/u)).toBeDefined();
    expect(within(list).getAllByText(/直し方：/u).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByLabelText("選挙名（必須）")).toBeNull();
    expect(client.preview).not.toHaveBeenCalled();
  });

  it("refuses a file that is not UTF-8", async () => {
    const client = fakeClient();
    renderView(client);
    fireEvent.click(screen.getByRole("button", { name: /ファイルから一括登録する/u }));
    await screen.findByText("ファイルを選ぶ");

    chooseFile(new Uint8Array([0x7b, 0x22, 0x91, 0x49, 0x8b, 0x93, 0x22, 0x7d]));

    expect(await screen.findByText(/文字コードがUTF-8ではありません/u)).toBeDefined();
    expect(client.preview).not.toHaveBeenCalled();
  });

  it("imports the template into the form and checks it with the API right away", async () => {
    const client = fakeClient();
    renderView(client);
    fireEvent.click(screen.getByRole("button", { name: /ファイルから一括登録する/u }));
    await screen.findByText("ファイルを選ぶ");

    chooseFile(importTemplateText());

    const name = (await screen.findByLabelText("選挙名（必須）")) as HTMLInputElement;
    expect(name.value).toBe("架空市長選挙（記入例）");
    expect((screen.getByLabelText("投票率（%）") as HTMLInputElement).value).toBe("55");
    expect((screen.getByLabelText("候補者2の得票数（任意）（票）") as HTMLInputElement).value).toBe("23500");
    expect(await screen.findByText(/新しい選挙として登録します/u)).toBeDefined();
    await waitFor(() => expect(client.preview).toHaveBeenCalledTimes(1));
    const sent = client.preview.mock.calls[0]?.[0] as AdminDraft;
    expect(sent.targetElectionId).toBe("election-2026-04-26");
    expect(sent.manual.find((block) => block.electionId === "election-2026-04-26")?.sources).toHaveLength(3);
  });

  it("asks before unsaved input is thrown away, and keeps it when the answer is no", async () => {
    const client = fakeClient();
    const confirmDiscard = vi.fn(() => false);
    renderView(client, confirmDiscard);

    fireEvent.click(screen.getByRole("button", { name: /登録済みの選挙を編集する/u }));
    const name = (await screen.findByLabelText("選挙名（必須）")) as HTMLInputElement;
    fireEvent.change(name, { target: { value: "書きかけの選挙名" } });
    fireEvent.click(screen.getByRole("button", { name: /新しい選挙を登録する/u }));

    expect(confirmDiscard).toHaveBeenCalledWith("保存していない入力があります。入力を破棄して進みますか？");
    expect((screen.getByLabelText("選挙名（必須）") as HTMLInputElement).value).toBe("書きかけの選挙名");
    expect(client.loadState).toHaveBeenCalledTimes(1);
  });

  it("explains how to start the update function when it cannot connect", async () => {
    const client = fakeClient({
      loadState: vi.fn<ElectionAdminClient["loadState"]>(async () => ({
        detail: "別のターミナルで npm.cmd run election-admin を起動してください",
        issues: [],
        message: "更新用の機能に接続できません。更新用の機能を起動してから、もう一度お試しください。",
        ok: false,
        status: null,
      })),
    });
    renderView(client);

    fireEvent.click(screen.getByRole("button", { name: /登録済みの選挙を編集する/u }));

    expect(await screen.findByText(/更新用の機能に接続できません/u, { selector: "h2" })).toBeDefined();
    expect(screen.getByText(/npm.cmd run election-admin を起動してください/u)).toBeDefined();
    expect(screen.queryByLabelText("選挙名（必須）")).toBeNull();
  });
});
