import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import {
  SourceManifestRecordSchema,
  isValidIngestSourceId,
  type SourceManifestRecord,
} from "@ehime-vote-navigator/contracts";
import { encodeCanonicalJson } from "@ehime-vote-navigator/domain";

import { atomicReplaceFile } from "../../store/atomicReplaceFile.js";

/**
 * Source Manifest records below `data/real/manifests/<sourceId>/<revision>.json`.
 * A record is replaced as a whole (a usage review changes while the document does not),
 * and every read validates the record again.
 */

const FILE_PATTERN = /^r([1-9][0-9]*)\.json$/u;

function isMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

export type ManifestStore = Readonly<{
  /** Every record of one source, oldest revision first. */
  list: (sourceId: string) => Promise<readonly SourceManifestRecord[]>;
  /** The newest record of every source that has one. */
  listLatest: () => Promise<readonly SourceManifestRecord[]>;
  save: (record: SourceManifestRecord) => Promise<void>;
}>;

export function createManifestStore(realDataRoot: string): ManifestStore {
  const root = join(realDataRoot, "manifests");

  async function list(sourceId: string): Promise<readonly SourceManifestRecord[]> {
    if (!isValidIngestSourceId(sourceId)) {
      throw new Error("invalid source id");
    }
    let names: string[];
    try {
      names = await readdir(join(root, sourceId));
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }
    const numbers = names
      .map((name) => FILE_PATTERN.exec(name))
      .filter((match): match is RegExpExecArray => match !== null)
      .map((match) => Number(match[1]))
      .sort((left, right) => left - right);

    const records: SourceManifestRecord[] = [];
    for (const number of numbers) {
      const text = await readFile(join(root, sourceId, `r${number}.json`), "utf8");
      const parsed = SourceManifestRecordSchema.parse(JSON.parse(text));
      if (parsed.sourceId !== sourceId || parsed.revision !== `r${number}`) {
        throw new Error("manifest record does not match its path");
      }
      records.push(parsed);
    }
    return records;
  }

  return {
    list,
    async listLatest() {
      let entries;
      try {
        entries = await readdir(root, { withFileTypes: true });
      } catch (error) {
        if (isMissing(error)) {
          return [];
        }
        throw error;
      }
      const latest: SourceManifestRecord[] = [];
      for (const entry of entries) {
        if (!entry.isDirectory() || !isValidIngestSourceId(entry.name)) {
          continue;
        }
        const record = (await list(entry.name)).at(-1);
        if (record !== undefined) {
          latest.push(record);
        }
      }
      return latest.sort((left, right) => left.sourceId.localeCompare(right.sourceId));
    },
    async save(record) {
      const valid = SourceManifestRecordSchema.parse(record);
      await mkdir(realDataRoot, { recursive: true });
      await atomicReplaceFile({
        allowedRoot: realDataRoot,
        bytes: encodeCanonicalJson(valid),
        relativePath: `manifests/${valid.sourceId}/${valid.revision}.json`,
      });
    },
  };
}
