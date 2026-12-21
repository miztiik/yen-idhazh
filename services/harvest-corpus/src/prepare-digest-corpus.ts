/** Prepare one digest corpus update from isolated, operator-verified inputs. */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { CorpusSealSchema, CorpusStartupSchema } from "./declare-corpus-contracts";
import type { CorpusSeal, CorpusStartup } from "./declare-corpus-contracts";
import { readBoundedFile } from "./read-corpus-snapshot";
import { runCorpusTask } from "./run-corpus-task";

export async function prepareDigestCorpus(input: {
  root: string;
  run: ServerRun;
  harvest: CorpusStartup["harvest"];
  maxSealBytes: number;
  signal: AbortSignal;
  measurePrepare?: (execute: () => Promise<CorpusSeal>) => Promise<CorpusSeal>;
}) {
  const startup = CorpusStartupSchema.parse({
    group: "corpus", nonce: randomUUID(), server: await loadHonoSettings(input.root, "corpus"),
    directory: `${input.harvest.scratch_root}-host`,
    run: { ...input.run, run_id: input.harvest.run_id },
    harvest: input.harvest,
  });
  const seal = await runCorpusTask({
    root: input.root, startup, signal: input.signal,
    ...(input.measurePrepare === undefined ? {} : { measurePrepare: input.measurePrepare }),
  });
  const bytes = await readBoundedFile(join(input.root, startup.harvest.scratch_root, "seal.json"),
    input.maxSealBytes, input.signal, "snapshot_limit");
  const saved = CorpusSealSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  if (!isDeepStrictEqual(seal, saved)) throw new Error("Corpus seal differs from the owned terminal result");
  return { seal, bytes };
}
