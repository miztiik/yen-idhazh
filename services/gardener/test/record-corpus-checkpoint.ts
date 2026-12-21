/** What does a real recorder write into the corpus checkpoint, byte for byte the way the Python task wrote it? */
import { readFile, rename, writeFile } from "node:fs/promises";
import { CORPUS_SQUASH_CHECKPOINT_VERSION, CorpusSquashCheckpointSchema } from "@idhazh/common-contracts";
import { CHECKPOINT_NAME, readCorpusDatasetRoot, requireCorpusCheckpoint } from "../src/read-corpus-checkpoint-location";
import type { RecordRunContext, WrittenPaths } from "../src/rewrite-corpus-history";

/**
 * Read the checkpoint inside the checkout as it is now, set `last_run` to the wake's day through the contract,
 * and write it with sorted keys and a two-space indent, then rename it into place. A pass after a refused push
 * reads the new tip's copy, so a change another run made to the file is kept. The job's real recorder arrives
 * with the row that wires it; this one writes the same bytes.
 */
export async function recordCorpusCheckpoint(context: RecordRunContext): Promise<WrittenPaths> {
  const datasetRoot = await readCorpusDatasetRoot(context.repo);
  const path = await requireCorpusCheckpoint(context.repo, datasetRoot);
  const previous = CorpusSquashCheckpointSchema.parse(JSON.parse(await readFile(path, "utf8")));
  const recorded = CorpusSquashCheckpointSchema.parse({ ...previous, version: CORPUS_SQUASH_CHECKPOINT_VERSION, last_run: context.today });
  const text = `{\n  "last_run": ${JSON.stringify(recorded.last_run)},\n  "version": ${JSON.stringify(recorded.version)}\n}\n`;
  await writeFile(`${path}.writing`, text, "utf8");
  await rename(`${path}.writing`, path);
  return [`${datasetRoot}/${CHECKPOINT_NAME}`];
}
