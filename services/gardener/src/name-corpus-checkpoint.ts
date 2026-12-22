/** Which file is the corpus checkpoint of a configured dataset root, and which paths name one? */

export const CHECKPOINT_NAME = "corpus-squash.meta.json";
// One lowercase folder directly under `corpus/`, as the harvester's contract holds `dataset_root`.
export const DATASET_ROOT_PATTERN = /^corpus\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

export function nameCorpusCheckpointFile(datasetRoot: string): string {
  return `${datasetRoot}/${CHECKPOINT_NAME}`;
}

export function isCorpusCheckpointFile(file: string): boolean {
  const suffix = `/${CHECKPOINT_NAME}`;
  return file.endsWith(suffix) && DATASET_ROOT_PATTERN.test(file.slice(0, -suffix.length));
}
