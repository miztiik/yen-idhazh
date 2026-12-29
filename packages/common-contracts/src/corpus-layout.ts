/** Which names lay out the configured training corpus inside the repository? */

export const CORPUS_SETTINGS_PATH = "config/corpus-harvester/harvest-corpus.json";
export const CORPUS_DIRECTORY = "corpus";
// One lowercase folder directly under `corpus/`, as the harvester's contract holds `dataset_root`.
export const CORPUS_DATASET_ROOT_PATTERN = /^corpus\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const CORPUS_ACTIVE_DIRECTORY = "active";
export const CORPUS_MANIFEST_NAME = "corpus.meta.json";
export const SQUASH_CHECKPOINT_NAME = "squash-main-history.meta.json";
