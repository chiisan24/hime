import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { createStoragePathConfig } from "../../config/paths.js";
import type { PdfTextExtractor } from "../../extract/pdfTextExtractor.js";
import { buildElectionRealExport } from "./buildExport.js";
import { readRegistryWithLocalElections } from "./localRegistry.js";
import { readManualEntries } from "./manualEntries.js";
import { MATERIAL_PLAN_RELATIVE_PATH, MaterialPlanSchema, type MaterialPlan } from "./plan.js";
import { registerMaterials } from "./register.js";

export type ElectionRealCliOptions = Readonly<{
  /** Test seam for the PDF text layer; pdfjs-dist is used by default. */
  extractor?: PdfTextExtractor;
  io: Readonly<{ write: (line: string) => void }>;
  now?: () => Date;
  workspaceRoot: string;
}>;

const USAGE_LINES: readonly string[] = [
  "Usage: npm run election-real -- <command>",
  "  register   Register the official documents of the plan (config/election/real-materials.json)",
  "             from data/real/raw: raw record, ingest record and Source Manifest record",
  "  build      Read facts from the registered documents and write the local-only export",
  "             (data/real/election/export/election-real.json). Nothing is sent anywhere.",
  "             Values entered on the local election admin screen (data/real/election/manual-entries.json)",
  "             are added as unapproved facts.",
  "  The elections are those of config/election/elections.json and, when it exists, of the local-only",
  "  data/real/election/elections-local.json (the real candidates; never tracked by Git).",
];

const UNKNOWN_ELECTION_HINT =
  "  hint: the election of the plan is not registered. The real candidates are kept in the local-only file data/real/election/elections-local.json (not tracked by Git).";

async function readPlan(workspaceRoot: string): Promise<MaterialPlan | undefined> {
  try {
    const text = await readFile(resolve(workspaceRoot, ...MATERIAL_PLAN_RELATIVE_PATH.split("/")), "utf8");
    const parsed = MaterialPlanSchema.safeParse(JSON.parse(text.replace(/^\uFEFF/u, "")));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `npm run election-real -- <command>`. It prints identifiers, counts and codes only (never
 * the text of a document), opens no port, and calls neither Bedrock nor any other network.
 * Returns 0 on success and 1 for a failure or a usage error.
 */
export async function runElectionRealCli(
  argv: readonly string[],
  options: ElectionRealCliOptions,
): Promise<number> {
  const { io } = options;
  const [command, ...rest] = argv;
  if ((command !== "register" && command !== "build") || rest.length > 0) {
    for (const line of USAGE_LINES) {
      io.write(line);
    }
    return 1;
  }

  const plan = await readPlan(options.workspaceRoot);
  if (plan === undefined) {
    io.write("Election real data: PLAN_INVALID (config/election/real-materials.json is missing or invalid)");
    return 1;
  }
  // The tracked registry, plus the local-only file with the real candidates (never tracked) when it exists.
  const registry = await readRegistryWithLocalElections({ workspaceRoot: options.workspaceRoot });
  if (!registry.ok) {
    io.write(`Election real data: REGISTRY_INVALID code=${registry.error.code}`);
    return 1;
  }
  const { realDataRoot } = createStoragePathConfig(options.workspaceRoot);

  if (command === "register") {
    const outcome = await registerMaterials({ plan, realDataRoot, registry: registry.value });
    if (!outcome.ok) {
      io.write(
        `Register failed: code=${outcome.error.code}${outcome.error.sourceId === undefined ? "" : ` source=${outcome.error.sourceId}`}${outcome.error.detail === undefined ? "" : ` detail=${outcome.error.detail}`}`,
      );
      if (outcome.error.code === "UNKNOWN_ELECTION") {
        io.write(UNKNOWN_ELECTION_HINT);
      }
      return 1;
    }
    for (const item of outcome.value) {
      io.write(`Registered: source=${item.sourceId} revision=${item.revision} ingest=${item.ingest} sha256=${item.sha256}`);
    }
    io.write(`Register COMPLETED: materials=${outcome.value.length} election=${plan.electionId}`);
    return 0;
  }

  // Values entered on the local election admin screen (never tracked); a broken file stops the build.
  const manual = await readManualEntries(realDataRoot);
  if (!manual.ok) {
    io.write(`Election real data: ${manual.error.code} (data/real/election/manual-entries.json could not be read or validated)`);
    return 1;
  }
  const built = await buildElectionRealExport({
    ...(options.extractor === undefined ? {} : { extractor: options.extractor }),
    manual: manual.value.elections.find((entry) => entry.electionId === plan.electionId),
    now: options.now ?? (() => new Date()),
    plan,
    realDataRoot,
    registry: registry.value,
  });
  if (!built.ok) {
    io.write(
      `Build failed: code=${built.error.code}${built.error.sourceId === undefined ? "" : ` source=${built.error.sourceId}`}`,
    );
    if (built.error.code === "UNKNOWN_ELECTION") {
      io.write(UNKNOWN_ELECTION_HINT);
    }
    return 1;
  }
  const { counts, findings, policy } = built.value.export;
  io.write(
    `Build COMPLETED: file=${join("data", "real", built.value.relativePath).replaceAll("\\", "/")} materials=${counts.materials} confirmedMaterials=${counts.confirmedMaterials} facts=${counts.facts} approvedFacts=${counts.approvedFacts} pendingFacts=${counts.pendingFacts} findings=${findings.length} policy=${policy.status}`,
  );
  for (const finding of findings) {
    io.write(`  finding: code=${finding.code} source=${finding.sourceId}`);
  }
  return 0;
}
