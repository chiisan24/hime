/*
 * 「ファイルから一括登録する」の記入例（テンプレート）と、項目の説明。
 * 選挙・候補者・資料はすべて架空。テンプレートは、そのまま取り込める（importFile.test.ts と
 * tests/election-admin-template.test.ts で、取り込みとAPIの検査に通ることを確かめる）。
 */

export const IMPORT_TEMPLATE_FILE_NAME = "election-import-template.json";

export const IMPORT_TEMPLATE = {
  schemaVersion: 1,
  elections: [
    {
      name: "架空市長選挙（記入例）",
      electionDate: "2026-04-26",
      status: "PAST",
      candidates: [
        {
          name: "見本 一郎",
          nameForms: ["見本 一郎", "見本一郎"],
          votes: { value: 30000, sourceId: "result" },
        },
        {
          name: "例示 花子",
          nameForms: ["例示 花子"],
          votes: { value: 23500, sourceId: "result" },
        },
      ],
      schedule: {
        electionDateSourceId: "schedule",
        announcementDate: { value: "2026-04-19", sourceId: "schedule" },
        termEndDate: { value: "2026-05-10", sourceId: "schedule" },
      },
      voting: {
        electorate: { value: 100000, sourceId: "turnout" },
        voters: { value: 55000, sourceId: "turnout" },
        abstentions: { value: 45000, sourceId: "turnout" },
        turnoutPercent: { value: 55, sourceId: "turnout" },
        previousTurnoutPercent: { value: 50.12, sourceId: "turnout" },
        earlyVotersTotal: { value: 20000, sourceId: "turnout" },
        earlyVotersPercent: { value: 20, sourceId: "turnout" },
        validVotes: { value: 53500, sourceId: "result" },
        invalidVotes: { value: 1500, sourceId: "result" },
        totalBallots: { value: 55000, sourceId: "result" },
        countSheetVoters: { value: 55000, sourceId: "result" },
      },
      sources: [
        {
          sourceId: "schedule",
          title: "架空市 選挙の日程（記入例）",
          issuer: "架空市選挙管理委員会",
          officialUrl: "https://example.jp/election/schedule",
          sourceType: "official-order",
          role: "SCHEDULE",
          publishedAt: "2026-03-01",
        },
        {
          sourceId: "result",
          title: "架空市長選挙 開票結果（記入例）",
          issuer: "架空市選挙管理委員会",
          officialUrl: "https://example.jp/election/result",
          sourceType: "official-result",
          role: "COUNT",
          publishedAt: "2026-04-27",
        },
        {
          sourceId: "turnout",
          title: "架空市長選挙 投票率（記入例）",
          issuer: "架空市選挙管理委員会",
          officialUrl: "https://example.jp/election/turnout",
          sourceType: "official-result",
          role: "TURNOUT",
          publishedAt: "2026-04-27",
        },
      ],
    },
  ],
} as const;

export function importTemplateText(): string {
  return `${JSON.stringify(IMPORT_TEMPLATE, null, 2)}\n`;
}

export type FormatRow = Readonly<{ key: string; label: string; need: "必須" | "任意" | "保存に必要"; how: string }>;

/** 画面の「ファイルの書き方」に出す一覧。need の「保存に必要」は、ファイルになければ画面で入力できる */
export const IMPORT_FORMAT_ROWS: readonly FormatRow[] = [
  { key: "schemaVersion", label: "形式の版", need: "必須", how: "1" },
  { key: "elections", label: "選挙の一覧", need: "必須", how: "[ { … } ]（1〜50件）" },
  { key: "electionId", label: "選挙ID", need: "任意", how: "省略すると自動で付けます。登録済みの選挙のIDを書くと、その選挙を更新します" },
  { key: "name", label: "選挙名", need: "必須", how: '"架空市長選挙"（100文字以内）' },
  { key: "electionDate", label: "投票日", need: "必須", how: '"2026-04-26"（年-月-日）' },
  { key: "status", label: "選挙の状態", need: "必須", how: '"PAST"（過去の選挙）か "PLANNED"（予定の選挙）' },
  { key: "candidates", label: "候補者の一覧", need: "必須", how: "[ { … } ]（1〜20人）" },
  { key: "candidates[].name", label: "候補者の氏名", need: "必須", how: '"見本 一郎"（50文字以内）' },
  { key: "candidates[].nameForms", label: "資料上の氏名の書き方", need: "任意", how: '["見本 一郎", "見本一郎"]。省略すると氏名を使います' },
  { key: "candidates[].candidateId", label: "候補者ID", need: "任意", how: "省略すると自動で付けます（更新では、同じ氏名の候補者のIDを引き継ぎます）" },
  { key: "candidates[].votes", label: "得票数", need: "任意", how: '12345 か { "value": 12345, "sourceId": "result" }' },
  { key: "schedule.announcementDate", label: "告示日", need: "任意", how: '"2026-04-19" か { "value": "2026-04-19", "sourceId": "schedule" }' },
  { key: "schedule.termEndDate", label: "任期満了日", need: "任意", how: "告示日と同じ書き方" },
  { key: "schedule.electionDateSourceId", label: "投票日の出典", need: "任意", how: '"schedule"（sources の sourceId）' },
  { key: "voting.electorate など", label: "投票情報", need: "任意", how: "electorate, voters, abstentions, turnoutPercent, previousTurnoutPercent, earlyVotersTotal, earlyVotersPercent, validVotes, invalidVotes, totalBallots, countSheetVoters。得票数と同じ書き方" },
  { key: "sources", label: "出典の一覧", need: "保存に必要", how: "値を登録するときは1件以上。足りない項目は画面で入力できます" },
  { key: "sources[].sourceId", label: "出典の名前", need: "任意", how: '"result"。値の sourceId で指定します。値で省略すると1件目の出典を使います' },
  { key: "sources[].title / issuer", label: "資料名 / 発行元", need: "保存に必要", how: '"開票結果" / "架空市選挙管理委員会"' },
  { key: "sources[].officialUrl", label: "出典のURL", need: "保存に必要", how: '"https://…"（https:// で始まるもの）' },
  { key: "sources[].sourceType", label: "資料種別", need: "保存に必要", how: "official-result, official-order, election-bulletin, candidate-policy, party-policy" },
  { key: "sources[].role", label: "資料の内容", need: "保存に必要", how: "SCHEDULE, COUNT, TURNOUT, EARLY_VOTING" },
  { key: "sources[].publishedAt", label: "公表日", need: "保存に必要", how: '"2026-04-27"' },
];
