import { IssueCandidateOutputSchema, IssueSourceRecordSchema, THEME_IDS } from "@ehime-vote-navigator/contracts";
import type { DatasetRecord, IssueSourceRecord, RealFact, RealSource, ThemeId } from "@ehime-vote-navigator/contracts";

import { deriveDisposition } from "../draft/disposition.js";
import type { DraftStore } from "../draft/draftStore.js";
import { readRecords } from "../draft/recordReader.js";
import { fail, succeed } from "../draft/types.js";
import type { Outcome } from "../draft/types.js";
import { readDatasetRecords } from "./datasetLedger.js";
import { sourceOfFact, themesOfSource } from "./draftInput.js";
import { listFactStatuses } from "./factStatus.js";
import { readRealFacts } from "./factValue.js";
import type { SentenceLists } from "./factValue.js";
import { readRealSources } from "./sourceRecords.js";
import type { ReadFailure } from "./sourceRecords.js";
import type { IntakeStore } from "./storeLayout.js";

/**
 * What the regional values diagnosis shows beside its questions, on a local screen: for each theme, the fact items of real data (with
 * whether a person has verified them) and the issue candidates that the AI drafted from them (with what a person decided). The diagnosis
 * puts a question of a theme without a fact item apart, as a fictional scene of judgement.
 *
 * It only reads the records, and it writes the facts as they are: a fact item that is not verified is shown as not verified, and a
 * candidate is a proposal of an AI, never a fact. A candidate that a person rejected is left out, and a candidate that a person adopted
 * is shown as it was adopted (the record of the issue, which holds what the person changed). The directions of a response are left out:
 * they are for reference only, and the screen shows no direction to choose. Whether any of it may be published is decided apart (A8).
 */

export const REGIONAL_EVIDENCE_SCHEMA_VERSION = 1;

export type RegionalEvidenceFact = Readonly<{
  factId: string;
  sentence: string;
  amount: number;
  unit: string;
  area: string;
  surveyDate: string | number;
  /** A person verified it, and nothing about it changed since (`real fact status` says VERIFIED). */
  verified: boolean;
  source: Readonly<{ title: string; publisher: string; url: string }>;
}>;

export type RegionalEvidenceIssue = Readonly<{
  draftId: string;
  /** PENDING: drafted by the AI, not reviewed yet. ADOPTED: a person adopted it (its publication is decided apart). */
  status: "PENDING" | "ADOPTED";
  /** A person changed the content when it was adopted. */
  humanEdited: boolean;
  title: string;
  /** One sentence of a hypothesis. */
  statement: string;
  factSummary: readonly string[];
  basisFactIds: readonly string[];
  notDeterminable: readonly string[];
  additionalChecks: readonly string[];
  decisionScenes: readonly string[];
  modelId: string;
  generatedAt: string;
}>;

export type RegionalEvidenceTheme = Readonly<{
  themeId: ThemeId;
  facts: readonly RegionalEvidenceFact[];
  issues: readonly RegionalEvidenceIssue[];
}>;

export type RegionalEvidence = Readonly<{
  schemaVersion: typeof REGIONAL_EVIDENCE_SCHEMA_VERSION;
  dataKind: "REAL_AI";
  generatedAt: string;
  themes: readonly RegionalEvidenceTheme[];
}>;

export type RegionalEvidenceRefusal = ReadFailure | Readonly<{ code: "DRAFTS_READ_FAILED" }>;

function sourceInfoOf(fact: RealFact, source: RealSource | undefined, datasets: readonly DatasetRecord[]): RegionalEvidenceFact["source"] {
  const dataset = source === undefined ? undefined : datasets.find((item) => item.sourceIds.includes(source.sourceId));
  return dataset === undefined
    ? { title: fact.publisher, publisher: fact.publisher, url: fact.datasetUrl }
    : { title: dataset.title, publisher: dataset.publisher, url: dataset.sourceUrl };
}

type IssueContent = Readonly<{
  themeId: ThemeId | "UNCLASSIFIED";
  title: string;
  statement: string;
  factSummary: readonly Readonly<{ text: string }>[];
  basisFactIds: readonly string[];
  notDeterminable: readonly string[];
  additionalChecks: readonly string[];
  decisionScenes: readonly string[];
}>;

/** The latest version of the record of the issue that a person made from a draft, if any. */
function adoptedRecordOf(records: readonly IssueSourceRecord[], draftId: string): IssueSourceRecord | undefined {
  return records
    .filter((record) => record.provenance.draftId === draftId)
    .reduce<IssueSourceRecord | undefined>((latest, record) => (latest === undefined || record.version > latest.version ? record : latest), undefined);
}

export async function buildRegionalEvidence(
  store: IntakeStore,
  drafts: DraftStore,
  generatedAt: string,
  lists: SentenceLists = {},
): Promise<Outcome<RegionalEvidence, RegionalEvidenceRefusal>> {
  const facts = await readRealFacts(store);
  if (!facts.ok) {
    return fail(facts.error);
  }
  const sources = await readRealSources(store);
  if (!sources.ok) {
    return fail(sources.error);
  }
  const datasets = await readDatasetRecords(store);
  if (!datasets.ok) {
    return fail(datasets.error);
  }
  const statuses = await listFactStatuses(store, lists);
  if (!statuses.ok) {
    return fail(statuses.error);
  }
  const saved = await drafts.loadDrafts("ISSUE_CANDIDATE");
  const events = await drafts.loadEvents();
  const issueRecords = await readRecords(drafts.root, "issues", IssueSourceRecordSchema, { recursive: true });
  if (!saved.ok || !events.ok || !issueRecords.ok) {
    return fail({ code: "DRAFTS_READ_FAILED" });
  }
  const adoptedRecords = issueRecords.value.map((stored) => stored.record);

  const factsByTheme = new Map<ThemeId, RegionalEvidenceFact[]>();
  for (const fact of facts.value) {
    const source = sourceOfFact(sources.value, fact);
    const item: RegionalEvidenceFact = {
      factId: fact.factId,
      sentence: fact.sentence,
      amount: fact.value.amount,
      unit: fact.value.unit,
      area: fact.area,
      surveyDate: fact.surveyDate,
      verified: statuses.value.find((status) => status.factId === fact.factId)?.effective === "VERIFIED",
      source: sourceInfoOf(fact, source, datasets.value),
    };
    for (const themeId of source === undefined ? [] : themesOfSource(datasets.value, source.sourceId)) {
      factsByTheme.set(themeId, [...(factsByTheme.get(themeId) ?? []), item]);
    }
  }

  const issuesByTheme = new Map<ThemeId, RegionalEvidenceIssue[]>();
  for (const draft of saved.value) {
    if (draft.dataKind !== "REAL_AI") {
      continue;
    }
    const status = deriveDisposition(draft.draftId, events.value);
    if (status === "REJECTED") {
      continue;
    }
    let content: IssueContent | undefined;
    let humanEdited = false;
    if (status === "ADOPTED") {
      const record = adoptedRecordOf(adoptedRecords, draft.draftId);
      content = record;
      humanEdited = record?.provenance.humanEdited ?? false;
    } else {
      const output = IssueCandidateOutputSchema.safeParse(draft.output);
      content = output.success ? output.data : undefined;
    }
    // A candidate without a theme waits for a person to decide one, and is not shown under any theme until then.
    if (content === undefined || content.themeId === "UNCLASSIFIED") {
      continue;
    }
    const themeId = content.themeId;
    issuesByTheme.set(themeId, [
      ...(issuesByTheme.get(themeId) ?? []),
      {
        draftId: draft.draftId,
        status,
        humanEdited,
        title: content.title,
        statement: content.statement,
        factSummary: content.factSummary.map((sentence) => sentence.text),
        basisFactIds: content.basisFactIds,
        notDeterminable: content.notDeterminable,
        additionalChecks: content.additionalChecks,
        decisionScenes: content.decisionScenes,
        modelId: draft.modelId,
        generatedAt: draft.generatedAt,
      },
    ]);
  }

  return succeed({
    schemaVersion: REGIONAL_EVIDENCE_SCHEMA_VERSION,
    dataKind: "REAL_AI",
    generatedAt,
    themes: THEME_IDS.map((themeId) => ({
      themeId,
      facts: factsByTheme.get(themeId) ?? [],
      issues: issuesByTheme.get(themeId) ?? [],
    })),
  });
}
