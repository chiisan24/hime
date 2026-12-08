import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { RegionalValuesCliIo } from "./cli.js";
import { parseArgs } from "./draftCli.js";
import { planReview, registerReview, ReviewRequestSchema, reviewStatus, reviewTemplate } from "./intake/reviewRegistration.js";
import type { ReviewPlan, ReviewPlanRefusal, ReviewRequest } from "./intake/reviewRegistration.js";
import type { IntakeStore } from "./intake/storeLayout.js";
import { realDataPath } from "./preprocessCli.js";

/**
 * `real review template|check|record|status`: the registration of what a person decided about a data set, in three steps that are kept
 * apart (`reviewRegistration.ts`):
 *
 *   real review template --dataset <datasetKey> --out <data/real/...json>   the request to fill in (no decision in it)
 *   real review check --request <request.json>                              what would be written, and its planSha256 (writes nothing)
 *   real review record --request <request.json> --plan-sha256 <hex> --registrar <id>
 *                                                                           writes that plan, after the person has said yes
 *   real review status [--dataset <datasetKey>]                             the decisions, and whether the sources agree with the ledger
 *
 * The decisions are never arguments of the command: they are in the file that the person wrote, and `record` writes only the plan that
 * `check` showed (the same planSha256), after asking. Without a way to ask, the answer is no and nothing is written.
 */

export type ReviewCommandOptions = Readonly<{ io: RegionalValuesCliIo; workspaceRoot: string; store: IntakeStore; now: () => Date }>;

export const REVIEW_USAGE_LINES: readonly string[] = [
  "       npm run regional-values -- real review template --dataset <datasetKey> --out <data/real/...json>",
  "       npm run regional-values -- real review check --request <request.json>",
  "       npm run regional-values -- real review record --request <request.json> --plan-sha256 <hex> --registrar <id>",
  "       npm run regional-values -- real review status [--dataset <datasetKey>]",
  "  review registers what a person decided (terms of use, note, sending to an external AI, adoption): check shows the plan, record asks and writes it",
];

const MAX_REQUEST_BYTES = 1024 * 1024;
const SHA256_HEX = /^[0-9a-f]{64}$/u;
const PERSON_ID = /^(?=.*\S).{1,64}$/u;

function refused(io: RegionalValuesCliIo, error: ReviewPlanRefusal): number {
  const parts = [`code=REVIEW_FAILED reason=${error.code}`];
  if (error.fields !== undefined && error.fields.length > 0) {
    parts.push(`fields=${[...new Set(error.fields)].join(",")}`);
  }
  if (error.targets !== undefined && error.targets.length > 0) {
    parts.push(`targets=${error.targets.join(",")}`);
  }
  if (error.reason !== undefined) {
    parts.push(`cause=${error.reason}`);
  }
  io.write(parts.join(" "));
  return 1;
}

async function readRequest(options: ReviewCommandOptions, path: string): Promise<ReviewRequest | number> {
  const { io } = options;
  let raw: unknown = null;
  try {
    const absolute = resolve(options.workspaceRoot, path);
    const info = await stat(absolute);
    if (info.isFile() && info.size <= MAX_REQUEST_BYTES) {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await readFile(absolute))) as unknown;
    }
  } catch {
    raw = null;
  }
  if (raw === null) {
    io.write("code=REQUEST_UNREADABLE");
    return 1;
  }
  const parsed = ReviewRequestSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.slice(0, 2).map(String).join(".") || "request"))];
    io.write(`code=REQUEST_INVALID fields=${fields.join(",")}`);
    return 1;
  }
  return parsed.data;
}

/** The lines that show a plan: who and when, each record and what changes in it, and each decision as it will be written. */
function planLines(plan: ReviewPlan): readonly string[] {
  const { request } = plan;
  const lines = [`review datasetKey=${request.datasetKey} sources=${String(request.sources.length)} reviewer=${JSON.stringify(request.reviewer)} reviewedAt=${request.reviewedAt}`];
  for (const target of plan.targets) {
    lines.push(
      `target kind=${target.kind} id=${target.id} before=${target.beforeSha256} after=${target.afterSha256} changes=${target.changed.length === 0 ? "none" : target.changed.join(",")}`,
    );
  }
  const { usage, datasetNote, transmission, adoption } = request.decisions;
  if (usage !== undefined) {
    lines.push(
      `decision item=usage status=${usage.status} checkedAt=${request.reviewedAt.slice(0, 10)} checkedTarget=${JSON.stringify(usage.checkedTarget)} evidence=${JSON.stringify(usage.evidence)}`,
    );
  }
  if (datasetNote !== undefined) {
    lines.push(
      `decision item=datasetNote hasSpecificNote=${String(datasetNote.hasSpecificNote)}${datasetNote.noteSummary === undefined ? "" : ` noteSummary=${JSON.stringify(datasetNote.noteSummary)}`} basis=${JSON.stringify(datasetNote.basis)}`,
    );
  }
  if (transmission !== undefined) {
    lines.push(`decision item=transmission status=${transmission.status} evidence=${JSON.stringify(transmission.evidence)}`);
  }
  if (adoption !== undefined) {
    lines.push(`decision item=adoption status=${adoption.status} reason=${JSON.stringify(adoption.reason)}`);
  }
  return lines;
}

async function checkCommand(args: readonly string[], options: ReviewCommandOptions): Promise<number> {
  const { io } = options;
  const parsed = parseArgs(args, ["--request"], []);
  const path = parsed?.values.get("--request");
  if (parsed === null || parsed.positionals.length > 0 || path === undefined) {
    io.write("code=ARGUMENT_INVALID");
    return 1;
  }
  const request = await readRequest(options, path);
  if (typeof request === "number") {
    return request;
  }
  const plan = await planReview(options.store, request, options.now());
  if (!plan.ok) {
    return refused(io, plan.error);
  }
  for (const line of planLines(plan.value)) {
    io.write(line);
  }
  io.write(
    `code=REVIEW_PLAN_OK planSha256=${plan.value.planSha256} targets=${String(plan.value.targets.length)}${plan.value.permissive.length === 0 ? "" : ` permissive=${plan.value.permissive.join(",")}`}`,
  );
  return 0;
}

/** The questions of the registration. Every one has to be answered yes; the second is asked only when a decision makes the data usable. */
export const REVIEW_QUESTIONS = {
  matches: "上の内容は、確認者が公式資料を確認して判断したとおりですか? [y/N] ",
  permissive: (items: readonly string[]): string => `${items.join("、")}を使える側（CONFIRMED・ALLOWED・ADOPTED）にする判断は、確認者本人のものですか? [y/N] `,
  write: "出典の記録とデータセット台帳の両方に、この内容を登録します。よろしいですか? [y/N] ",
} as const;

async function recordCommand(args: readonly string[], options: ReviewCommandOptions): Promise<number> {
  const { io } = options;
  const parsed = parseArgs(args, ["--request", "--plan-sha256", "--registrar"], []);
  const path = parsed?.values.get("--request");
  const planSha256 = parsed?.values.get("--plan-sha256");
  const registrar = parsed?.values.get("--registrar");
  if (
    parsed === null ||
    parsed.positionals.length > 0 ||
    path === undefined ||
    planSha256 === undefined ||
    !SHA256_HEX.test(planSha256) ||
    registrar === undefined ||
    !PERSON_ID.test(registrar)
  ) {
    io.write("code=ARGUMENT_INVALID");
    return 1;
  }
  const request = await readRequest(options, path);
  if (typeof request === "number") {
    return request;
  }
  const plan = await planReview(options.store, request, options.now());
  if (!plan.ok) {
    return refused(io, plan.error);
  }
  if (plan.value.planSha256 !== planSha256) {
    // The request or a record changed after the check: what the person saw is not what would be written.
    io.write(`code=REVIEW_FAILED reason=PLAN_CHANGED planSha256=${plan.value.planSha256}`);
    return 1;
  }
  for (const line of planLines(plan.value)) {
    io.write(line);
  }

  const questions = [REVIEW_QUESTIONS.matches, ...(plan.value.permissive.length === 0 ? [] : [REVIEW_QUESTIONS.permissive(plan.value.permissive)]), REVIEW_QUESTIONS.write];
  for (const question of questions) {
    let answer = false;
    try {
      answer = io.confirm === undefined ? false : (await io.confirm(question)) === true;
    } catch {
      answer = false;
    }
    if (!answer) {
      io.write("code=REVIEW_CANCELLED");
      return 1;
    }
  }

  const registered = await registerReview(options.store, plan.value, { registrar, now: options.now(), confirmations: questions });
  if (!registered.ok) {
    return refused(io, registered.error);
  }
  io.write(
    `code=REVIEW_RECORDED registrationId=${registered.value.registrationId} datasetKey=${request.datasetKey} targets=${String(registered.value.targets.length)} logSha256=${registered.value.logSha256}`,
  );
  return 0;
}

async function statusCommand(args: readonly string[], options: ReviewCommandOptions): Promise<number> {
  const { io } = options;
  const parsed = parseArgs(args, ["--dataset"], []);
  if (parsed === null || parsed.positionals.length > 0) {
    io.write("code=ARGUMENT_INVALID");
    return 1;
  }
  const states = await reviewStatus(options.store, parsed.values.get("--dataset"));
  if (!states.ok) {
    return refused(io, states.error);
  }
  for (const state of states.value) {
    io.write(
      `dataset datasetKey=${state.datasetKey} adoption=${state.adoption} usage=${state.usage} note=${state.datasetNote} transmission=${state.transmission} consistent=${String(state.consistent)} registrations=${String(state.registrations)}${state.lastRegistration === null ? "" : ` last=${state.lastRegistration.registrationId} registrar=${JSON.stringify(state.lastRegistration.registrar)}`}${state.invalidLogFiles === 0 ? "" : ` invalidLogFiles=${String(state.invalidLogFiles)}`}`,
    );
    for (const source of state.sources) {
      io.write(
        source.items === null
          ? `source sourceId=${source.sourceId} state=MISSING`
          : `source sourceId=${source.sourceId} revision=${source.revision ?? "-"} usage=${source.items.usage} note=${source.items.datasetNote} transmission=${source.items.transmission}`,
      );
    }
  }
  const mismatched = states.value.filter((state) => !state.consistent || state.invalidLogFiles > 0).length;
  io.write(mismatched === 0 ? `code=REVIEW_STATUS_OK datasets=${String(states.value.length)}` : `code=REVIEW_STATUS_MISMATCH datasets=${String(states.value.length)} mismatched=${String(mismatched)}`);
  return mismatched === 0 ? 0 : 1;
}

async function templateCommand(args: readonly string[], options: ReviewCommandOptions): Promise<number> {
  const { io } = options;
  const parsed = parseArgs(args, ["--dataset", "--out"], []);
  const datasetKey = parsed?.values.get("--dataset");
  const out = parsed?.values.get("--out");
  if (parsed === null || parsed.positionals.length > 0 || datasetKey === undefined || out === undefined) {
    io.write("code=ARGUMENT_INVALID");
    return 1;
  }
  const target = realDataPath(options.workspaceRoot, out);
  if (target === null || !target.endsWith(".json")) {
    io.write("code=REQUEST_INVALID fields=out cause=PATH_NOT_UNDER_DATA_REAL");
    return 1;
  }
  const template = await reviewTemplate(options.store, datasetKey);
  if (!template.ok) {
    return refused(io, template.error);
  }
  try {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(template.value, null, 2)}\n`, { flag: "wx" });
  } catch {
    // Never written over: the person moves the old request away, or names another file.
    io.write("code=OUTPUT_EXISTS");
    return 1;
  }
  io.write(`code=REVIEW_TEMPLATE_WRITTEN datasetKey=${datasetKey} sources=${String((template.value.sources as readonly unknown[]).length)}`);
  return 0;
}

/** Runs `real review <action>`. */
export async function runReviewCommand(action: string | undefined, args: readonly string[], options: ReviewCommandOptions): Promise<number> {
  switch (action) {
    case "template":
      return templateCommand(args, options);
    case "check":
      return checkCommand(args, options);
    case "record":
      return recordCommand(args, options);
    case "status":
      return statusCommand(args, options);
    default:
      options.io.write("code=ARGUMENT_INVALID");
      return 1;
  }
}
