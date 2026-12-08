import type { DatasetRecord, RealFact, RealSource, ThemeId } from "@ehime-vote-navigator/contracts";

import { DraftRequestSchema } from "../draft/request.js";
import { fail, succeed } from "../draft/types.js";
import type { Outcome } from "../draft/types.js";
import { readDatasetRecords } from "./datasetLedger.js";
import { listFactStatuses } from "./factStatus.js";
import { readRealFacts } from "./factValue.js";
import type { SentenceLists } from "./factValue.js";
import { readRealSources, revisionNumber } from "./sourceRecords.js";
import type { ReadFailure } from "./sourceRecords.js";
import type { IntakeStore } from "./storeLayout.js";

/**
 * The request of `draft run` for an issue candidate of real data, made from the records (the fact items, the source records and the
 * data sets of the ledger), so that a person does not write it by hand. It decides nothing and calls nothing: it reads the records,
 * and it tells what the gate of the draft process would refuse (a fact item that is not verified, a source whose terms of use are not
 * confirmed or whose sending to an external AI is not allowed). The gate of `draft run` stays the one that decides.
 */

/** The most fact items of one request (`DraftRequestSchema`). */
export const MAX_DRAFT_INPUT_FACTS = 20;

/** Why the material of a theme cannot be sent yet, one item at a time. */
export type DraftInputGap =
  | Readonly<{ kind: "FACT_NOT_VERIFIED"; factId: string }>
  | Readonly<{ kind: "SOURCE_MISSING"; factId: string }>
  | Readonly<{ kind: "USAGE_NOT_CONFIRMED"; sourceId: string }>
  | Readonly<{ kind: "TRANSMISSION_NOT_ALLOWED"; sourceId: string }>;

export type IssueDraftRequest = Readonly<{
  task: "ISSUE_CANDIDATE";
  dataKind: "REAL_AI";
  topic?: string;
  facts: readonly RealFact[];
  factRegistry: readonly RealFact[];
  evidence: readonly [];
  sources: readonly RealSource[];
}>;

export type IssueDraftInput = Readonly<{ request: IssueDraftRequest; gaps: readonly DraftInputGap[] }>;

export type IssueDraftInputQuery = Readonly<{
  /** The theme whose fact items are used: those of the data sets of the ledger that name the theme. */
  themeId: ThemeId;
  /** The fact items to use, by ID, instead of every fact item of the theme. */
  factIds?: readonly string[];
  /** What the issue is about, in a few words (it goes to the material of the request). */
  topic?: string;
}>;

export type IssueDraftInputRefusal =
  | ReadFailure
  | Readonly<{ code: "FACT_NOT_FOUND"; factIds: readonly string[] }>
  | Readonly<{ code: "NO_FACTS_FOR_THEME" }>
  | Readonly<{ code: "TOO_MANY_FACTS"; count: number }>
  | Readonly<{ code: "REQUEST_INVALID" }>;

/** The latest revision of each source ID among the records. */
function latestSources(sources: readonly RealSource[]): readonly RealSource[] {
  const latest = new Map<string, RealSource>();
  for (const source of sources) {
    const current = latest.get(source.sourceId);
    if (current === undefined || (revisionNumber(source.revision) ?? 0) > (revisionNumber(current.revision) ?? 0)) {
      latest.set(source.sourceId, source);
    }
  }
  return [...latest.values()];
}

/** The themes of a source: those of the data sets of the ledger that list it. */
export function themesOfSource(datasets: readonly DatasetRecord[], sourceId: string): readonly ThemeId[] {
  return [...new Set(datasets.filter((dataset) => dataset.sourceIds.includes(sourceId)).flatMap((dataset) => dataset.themeIds))];
}

/**
 * The source of a fact item: the latest revision whose file is the file that the fact was computed from (the SHA-256 of a file is of one
 * source). Only the latest revision is given, because the gate of the draft wants exactly one source for the SHA-256 of a fact.
 */
export function sourceOfFact(sources: readonly RealSource[], fact: RealFact): RealSource | undefined {
  return latestSources(sources).find((source) => source.sha256 === fact.sha256);
}

export async function buildIssueDraftInput(
  store: IntakeStore,
  query: IssueDraftInputQuery,
  lists: SentenceLists = {},
): Promise<Outcome<IssueDraftInput, IssueDraftInputRefusal>> {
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

  let chosen: readonly RealFact[];
  if (query.factIds !== undefined) {
    const missing = query.factIds.filter((factId) => !facts.value.some((fact) => fact.factId === factId));
    if (missing.length > 0) {
      return fail({ code: "FACT_NOT_FOUND", factIds: missing });
    }
    chosen = facts.value.filter((fact) => query.factIds?.includes(fact.factId));
  } else {
    chosen = facts.value.filter((fact) => {
      const source = sourceOfFact(sources.value, fact);
      return source !== undefined && themesOfSource(datasets.value, source.sourceId).includes(query.themeId);
    });
  }
  if (chosen.length === 0) {
    return fail({ code: "NO_FACTS_FOR_THEME" });
  }
  if (chosen.length > MAX_DRAFT_INPUT_FACTS) {
    return fail({ code: "TOO_MANY_FACTS", count: chosen.length });
  }

  // A derived fact rests on its two operands (an operand is never derived itself): they go to the registry, so that the derived fact can
  // be verified, and their sources go to the list, as the gate of the draft reads them.
  const byId = new Map(facts.value.map((fact) => [fact.factId, fact] as const));
  const restsOn = (fact: RealFact): readonly RealFact[] => [
    fact,
    ...(fact.method.kind === "DERIVED" ? fact.method.operandFactIds.flatMap((factId) => byId.get(factId) ?? []) : []),
  ];
  const registry = new Map<string, RealFact>();
  for (const fact of chosen.flatMap(restsOn)) {
    registry.set(fact.factId, fact);
  }

  const gaps: DraftInputGap[] = [];
  const used = new Map<string, RealSource>();
  for (const fact of chosen) {
    if (statuses.value.find((status) => status.factId === fact.factId)?.effective !== "VERIFIED") {
      gaps.push({ kind: "FACT_NOT_VERIFIED", factId: fact.factId });
    }
  }
  for (const fact of registry.values()) {
    const source = sourceOfFact(sources.value, fact);
    if (source === undefined) {
      gaps.push({ kind: "SOURCE_MISSING", factId: fact.factId });
    } else {
      used.set(`${source.sourceId}\u0000${source.revision}`, source);
    }
  }
  for (const source of used.values()) {
    if (source.usage.status !== "CONFIRMED") {
      gaps.push({ kind: "USAGE_NOT_CONFIRMED", sourceId: source.sourceId });
    }
    if (source.transmission.status !== "ALLOWED") {
      gaps.push({ kind: "TRANSMISSION_NOT_ALLOWED", sourceId: source.sourceId });
    }
  }

  const request: IssueDraftRequest = {
    task: "ISSUE_CANDIDATE",
    dataKind: "REAL_AI",
    ...(query.topic === undefined ? {} : { topic: query.topic }),
    facts: chosen,
    factRegistry: [...registry.values()],
    evidence: [],
    sources: [...used.values()],
  };
  // What is written is what `draft run` reads: a request that its schema would not take is not written.
  if (!DraftRequestSchema.safeParse(request).success) {
    return fail({ code: "REQUEST_INVALID" });
  }
  return succeed({ request, gaps });
}
