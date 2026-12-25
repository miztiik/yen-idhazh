/** What does the rewrite record in the corpus checkpoint, in the same bytes the Python task wrote? */
import { rename, writeFile } from "node:fs/promises";
import { CORPUS_SQUASH_CHECKPOINT_VERSION, CorpusSquashCheckpointSchema } from "@idhazh/common-contracts";
import { readLastRun } from "./get-corpus-squash-due";
import { nameCorpusCheckpointFile } from "./name-corpus-checkpoint";
import { readCommittedJson } from "./read-committed-json";
import { readCorpusDatasetRoot, requireCorpusCheckpoint } from "./read-corpus-checkpoint-location";
import type { RecordRunContext, WrittenPaths } from "./rewrite-corpus-history";

/**
 * Read the checkpoint inside the checkout as it is now, set `last_run` to the wake's day through the contract,
 * and write it with sorted keys and a two-space indent, then rename it into place. A pass after a refused push
 * reads the new tip's copy, so a change another run made to the file is kept. A checkpoint that holds no day is
 * refused by its file and rule, as the due check refuses it; any other breach of the contract is the recorder's.
 */
export async function recordCorpusCheckpoint(context: RecordRunContext): Promise<WrittenPaths> {
  const datasetRoot = await readCorpusDatasetRoot(context.repo);
  const path = await requireCorpusCheckpoint(context.repo, datasetRoot);
  const file = nameCorpusCheckpointFile(datasetRoot);
  const meta = await readCommittedJson(context.repo, file);
  readLastRun(meta, file);
  const previous = CorpusSquashCheckpointSchema.parse(meta);
  const recorded = CorpusSquashCheckpointSchema.parse({ ...previous, version: CORPUS_SQUASH_CHECKPOINT_VERSION, last_run: context.today });
  const text = `{\n  "last_run": ${JSON.stringify(recorded.last_run)},\n  "version": ${JSON.stringify(recorded.version)}\n}\n`;
  await writeFile(`${path}.writing`, text, "utf8");
  await rename(`${path}.writing`, path);
  return [file];
}
