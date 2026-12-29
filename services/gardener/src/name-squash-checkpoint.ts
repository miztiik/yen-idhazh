/** Which file is the squash checkpoint of a configured dataset root, and which paths name one? */
import { CORPUS_DATASET_ROOT_PATTERN, SQUASH_CHECKPOINT_NAME } from "@idhazh/common-contracts/corpus-layout";

export const CHECKPOINT_NAME = SQUASH_CHECKPOINT_NAME;
export const DATASET_ROOT_PATTERN = CORPUS_DATASET_ROOT_PATTERN;

export function nameSquashCheckpointFile(datasetRoot: string): string {
  return `${datasetRoot}/${CHECKPOINT_NAME}`;
}

export function isSquashCheckpointFile(file: string): boolean {
  const suffix = `/${CHECKPOINT_NAME}`;
  return file.endsWith(suffix) && DATASET_ROOT_PATTERN.test(file.slice(0, -suffix.length));
}
