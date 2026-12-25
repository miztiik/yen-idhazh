/** Which file is the corpus checkpoint of a configured dataset root, and which paths name one? */
import { CORPUS_CHECKPOINT_NAME, CORPUS_DATASET_ROOT_PATTERN } from "@idhazh/common-contracts/corpus-layout";

export const CHECKPOINT_NAME = CORPUS_CHECKPOINT_NAME;
export const DATASET_ROOT_PATTERN = CORPUS_DATASET_ROOT_PATTERN;

export function nameCorpusCheckpointFile(datasetRoot: string): string {
  return `${datasetRoot}/${CHECKPOINT_NAME}`;
}

export function isCorpusCheckpointFile(file: string): boolean {
  const suffix = `/${CHECKPOINT_NAME}`;
  return file.endsWith(suffix) && DATASET_ROOT_PATTERN.test(file.slice(0, -suffix.length));
}
