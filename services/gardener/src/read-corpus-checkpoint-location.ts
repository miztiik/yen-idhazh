/** Where does the configured corpus keep its history checkpoint, and is that file a plain file no link leads to? */
import { lstat, readFile } from "node:fs/promises";
import type { Stats } from "node:fs";
import { dirname, join } from "node:path";
import { CorpusCheckpointRefusal } from "./declare-corpus-checkpoint-refusal";

// Where the harvester's settings sit, the one key this reads from them, and the checkpoint's own name. The
// committed layout and not knobs: the harvester's contract holds `dataset_root` to the same pattern, and a
// test holds the two to the same key.
export const HARVEST_SETTINGS_FILE = "config/corpus-harvester/harvest-corpus.json";
export const DATASET_ROOT_KEY = "dataset_root";
export const CHECKPOINT_NAME = "corpus-squash.meta.json";
// One lowercase folder directly under `corpus/`.
export const DATASET_ROOT_PATTERN = /^corpus\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * Read one key of the harvester's settings and nothing else, so a setting this program does not use can
 * change without stopping it.
 */
export async function readCorpusDatasetRoot(repo: string): Promise<string> {
  let settings: unknown;
  try {
    settings = JSON.parse(STRICT_UTF8.decode(await readFile(join(repo, HARVEST_SETTINGS_FILE))));
  } catch {
    throw new CorpusCheckpointRefusal("the corpus settings file is missing or is not valid JSON");
  }
  const root = typeof settings === "object" && settings !== null && !Array.isArray(settings)
    ? (settings as Record<string, unknown>)[DATASET_ROOT_KEY]
    : undefined;
  if (typeof root !== "string" || !DATASET_ROOT_PATTERN.test(root)) {
    throw new CorpusCheckpointRefusal(`${DATASET_ROOT_KEY} must name one lowercase folder directly under corpus/`);
  }
  return root;
}

async function inspect(path: string): Promise<Stats | null> {
  try {
    return await lstat(path);
  } catch {
    return null;
  }
}

/** The checkpoint's path under `repo`, once the folder above it, its own folder and the file are all known not to be links. */
export async function requireCorpusCheckpoint(repo: string, datasetRoot: string): Promise<string> {
  const root = join(repo, datasetRoot);
  const checkpoint = join(root, CHECKPOINT_NAME);
  for (const path of [dirname(root), root, checkpoint]) {
    if ((await inspect(path))?.isSymbolicLink()) {
      throw new CorpusCheckpointRefusal("corpus history checkpoint cannot be reached through a link");
    }
  }
  if (!(await inspect(checkpoint))?.isFile()) {
    throw new CorpusCheckpointRefusal("corpus history checkpoint is missing or is not a plain file");
  }
  return checkpoint;
}
