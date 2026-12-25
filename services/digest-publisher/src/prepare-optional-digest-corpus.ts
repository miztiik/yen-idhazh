/** Keep corpus preparation optional and defer its verified telemetry until after publication. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { CorpusObservation, CorpusSeal } from "@idhazh/harvest-corpus/contracts";
import type { ServerRun } from "@idhazh/serve-pipeline-apis/evidence";
import { appendPublisherPerformance } from "./append-publisher-performance";
import { readPublisherPerformanceTailMs, withPublisherPerformance } from "./record-publisher-performance";
import type { PublisherPerformanceFiles } from "./record-publisher-performance";

export async function prepareOptionalDigestCorpus(input: {
  root: string; directory: string; run: ServerRun; revision: string; signal: AbortSignal; allowWrites: boolean;
}, prepare: (input: {
  directory: string; measurePrepare: (execute: () => Promise<CorpusSeal>) => Promise<CorpusSeal>;
}) => Promise<CorpusObservation>) {
  const { root, directory, run, revision, signal } = input;
  const identity = { run_id: run.run_id, attempt: run.attempt };
  const evidenceDirectory = join(root, directory, "corpus-task");
  let retained: PublisherPerformanceFiles | undefined;
  try {
    await mkdir(evidenceDirectory, { mode: 0o700 });
    const observation = await withPublisherPerformance({
      root, directory: evidenceDirectory, run, revision, job: "assemble", signal,
      allowWrites: false, captureOpening: false, onRetained: evidence => { retained = evidence; },
    }, performance => prepare({
      directory: evidenceDirectory,
      measurePrepare: execute => performance.measure("prepare-digest-corpus", execute, ({ observation }) => {
        if (observation.status !== "failed") return "success";
        return observation.fault_reason === "timeout" || observation.fault_reason === "interrupted" ? "cancelled" : "error";
      }),
    }));
    writeEventLine({ event: "optional_digest_corpus_preparation", ...identity,
      status: observation.status, code: observation.fault_reason });
  } catch {
    writeEventLine({ event: "optional_digest_corpus_preparation", ...identity,
      status: signal.aborted ? "cancelled" : "refused" });
  }
  return async () => {
    if (retained === undefined) return;
    if (retained.files.length === 0 || signal.aborted || !input.allowWrites) return;
    try {
      const appendSignal = AbortSignal.any([signal, AbortSignal.timeout(await readPublisherPerformanceTailMs(root))]);
      await appendPublisherPerformance({ ...retained, root, directory: evidenceDirectory, revision, run, signal: appendSignal,
        allowWrites: true, captureOpening: false });
    } catch {
      writeEventLine({ event: "optional_digest_corpus_performance_unavailable", ...identity });
    }
  };
}
