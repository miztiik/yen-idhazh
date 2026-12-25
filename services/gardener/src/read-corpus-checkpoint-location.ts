/** Where does the configured corpus keep its history checkpoint, and is that file a plain file no link leads to? */
import { lstat } from "node:fs/promises";
import type { Stats } from "node:fs";
import { dirname, join } from "node:path";
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import { CHECKPOINT_NAME, DATASET_ROOT_PATTERN, nameCorpusCheckpointFile } from "./name-corpus-checkpoint";
import { nameReadFailure } from "./name-read-failure";
import { readCommittedJson, requireJsonObject } from "./read-committed-json";

export { CHECKPOINT_NAME, DATASET_ROOT_PATTERN };

// Where the harvester's settings sit, and the one key this reads from them. The committed layout and not knobs:
// the harvester's contract holds `dataset_root` to the same pattern, and a test holds the two to the same key.
export const HARVEST_SETTINGS_FILE = "config/corpus-harvester/harvest-corpus.json";
export const DATASET_ROOT_KEY = "dataset_root";

/**
 * Read one key of the harvester's settings and nothing else, so a setting this program does not use can
 * change without stopping it.
 */
export async function readCorpusDatasetRoot(repo: string): Promise<string> {
  const settings = requireJsonObject(await readCommittedJson(repo, HARVEST_SETTINGS_FILE), HARVEST_SETTINGS_FILE);
  const root = settings[DATASET_ROOT_KEY];
  if (typeof root !== "string" || !DATASET_ROOT_PATTERN.test(root)) {
    throw new GardenerDeclarationRefusal(HARVEST_SETTINGS_FILE, "dataset-root-not-a-corpus-folder");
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
  const file = nameCorpusCheckpointFile(datasetRoot);
  const root = join(repo, datasetRoot);
  const checkpoint = join(root, CHECKPOINT_NAME);
  for (const path of [dirname(root), root, checkpoint]) {
    if ((await inspect(path))?.isSymbolicLink()) throw new GardenerDeclarationRefusal(file, "through-a-link");
  }
  const found = await lstat(checkpoint).catch((error: unknown) => {
    throw new GardenerDeclarationRefusal(file, nameReadFailure(error));
  });
  // A folder, or anything else that is no plain file, holds no stamp.
  if (!found.isFile()) throw new GardenerDeclarationRefusal(file, "missing");
  return checkpoint;
}
