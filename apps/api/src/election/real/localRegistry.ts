import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { loadRegistry, type Result, type ValidatedRegistry } from "@ehime-vote-navigator/domain";

import { createStoragePathConfig } from "../../config/paths.js";
import { readRegistryFile, serializeRegistry, type RegistryLoadError } from "../registryFile.js";

/**
 * The election registry for the real-data pipeline: the tracked registry (`config/election/elections.json`)
 * plus, when it exists, a local-only file with the elections of real documents (`data/real/election/elections-local.json`).
 *
 * The names of the real candidates belong to that local file, not to Git: `data/real` is not tracked and is never
 * put into a public build. The local file has the shape of the registry file and holds only elections that are not
 * `CURRENT` (the tracked registry names the current one). The two lists are validated together by `loadRegistry`, so a
 * duplicate id or a second current election is refused as it is in the tracked file.
 *
 * Fail closed: a local file that exists but cannot be read, parsed or validated stops the command. It is never skipped.
 */

/** Below `data/real`, with `/` as the separator. */
export const LOCAL_ELECTIONS_RELATIVE_PATH = "election/elections-local.json";

export type LocalRegistryError = Readonly<{
  code: "LOCAL_REGISTRY_JSON_INVALID" | "LOCAL_REGISTRY_SHAPE_INVALID" | "LOCAL_REGISTRY_UNREADABLE";
  safeMessage: string;
}>;

const MESSAGES: Readonly<Record<LocalRegistryError["code"], string>> = {
  LOCAL_REGISTRY_JSON_INVALID: "The local election file is not valid JSON.",
  LOCAL_REGISTRY_SHAPE_INVALID: "The local election file must be { schemaVersion: 1, elections: [...] }.",
  LOCAL_REGISTRY_UNREADABLE: "The local election file could not be read.",
};

function localError(code: LocalRegistryError["code"]): Result<never, LocalRegistryError> {
  return { ok: false, error: Object.freeze({ code, safeMessage: MESSAGES[code] }) };
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";
}

export async function readRegistryWithLocalElections(
  options: Readonly<{ workspaceRoot: string }>,
): Promise<Result<ValidatedRegistry, LocalRegistryError | RegistryLoadError>> {
  const tracked = await readRegistryFile({ workspaceRoot: options.workspaceRoot });
  if (!tracked.ok) {
    return tracked;
  }

  const { realDataRoot } = createStoragePathConfig(options.workspaceRoot);
  let text: string;
  try {
    text = await readFile(join(realDataRoot, ...LOCAL_ELECTIONS_RELATIVE_PATH.split("/")), "utf8");
  } catch (error) {
    // No local file: the tracked registry is the registry.
    return isMissing(error) ? tracked : localError("LOCAL_REGISTRY_UNREADABLE");
  }

  let local: unknown;
  try {
    local = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    return localError("LOCAL_REGISTRY_JSON_INVALID");
  }
  if (
    typeof local !== "object" ||
    local === null ||
    (local as { schemaVersion?: unknown }).schemaVersion !== 1 ||
    !Array.isArray((local as { elections?: unknown }).elections)
  ) {
    return localError("LOCAL_REGISTRY_SHAPE_INVALID");
  }

  const trackedData = JSON.parse(new TextDecoder().decode(serializeRegistry(tracked.value))) as {
    elections: readonly unknown[];
  };
  return loadRegistry({
    elections: [...trackedData.elections, ...(local as { elections: readonly unknown[] }).elections],
    schemaVersion: 1,
  });
}
