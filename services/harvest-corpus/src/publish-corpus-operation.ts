/** Land one optional harvest and its receipt without touching digest output. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { CommitShaSchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import {
  commitPreparedBatch, PreparedBatchDeliveryError, PushRetrySchema, SafePersistDataCommitterSchema,
} from "@idhazh/data-delivery";
import { PublisherBaseSnapshot } from "@idhazh/data-delivery/publication-base";
import { PublisherBaseGit, checkControl } from "@idhazh/data-delivery/publication-base-git";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { CORPUS_JOB, CORPUS_PUSH_RETRY_PATH, CorpusFault, CorpusSealSchema } from "./declare-corpus-contracts";
import type { CorpusSeal } from "./declare-corpus-contracts";
import { describeCorpusSnapshot } from "./describe-corpus-snapshot";
import { hasCorpusAttemptReceipt, readCorpusReceiptConfig } from "./read-corpus-receipts";
import { runCorpusOperation } from "./run-corpus-operation";
import { readCorpusBase } from "./read-corpus-base";
import { stageCorpusDelivery } from "./stage-corpus-delivery";
import { resolveCorpusPaths } from "./write-corpus-parts";

export const CORPUS_PUBLICATION_EVIDENCE = "publication.json";
const COMMITTER_PATH = "config/data-delivery.json";
const json = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

export async function publishCorpusOperation(input: Parameters<typeof runCorpusOperation>[0]) {
  const { root, startup, settings } = input;
  if (startup.publication === undefined) throw new CorpusFault("invalid_input");
  const paths = await resolveCorpusPaths(root, startup.harvest, startup.directory);
  const limits = {
    maxFiles: settings.capacity_rows + settings.max_items_per_run + settings.rotation.part_slots,
    maxFileBytes: Math.max(settings.max_part_bytes, settings.max_input_bytes),
    maxTotalBytes: settings.max_snapshot_bytes,
  };
  const opening = { signal: input.signal, deadline: performance.now() + settings.operation_timeout_ms };
  const checkout = await PublisherBaseGit.fromCheckedOutCommit(root, CommitShaSchema.parse(startup.harvest.git_sha), opening, limits);
  const configEntries = await checkout.entries([CORPUS_PUSH_RETRY_PATH, COMMITTER_PATH]);
  const pushEntry = configEntries.get(CORPUS_PUSH_RETRY_PATH);
  const committerEntry = configEntries.get(COMMITTER_PATH);
  if (!pushEntry || !committerEntry) throw new CorpusFault("invalid_input");
  const [push, committer, receipt] = await Promise.all([
    checkout.read(pushEntry).then(bytes => PushRetrySchema.parse(json(bytes))),
    checkout.read(committerEntry).then(bytes => SafePersistDataCommitterSchema.parse(json(bytes))),
    readCorpusReceiptConfig(checkout),
  ]);
  if (receipt.settings.format !== "parquet") throw new CorpusFault("write_failed");
  const seconds = push.deadline_seconds[CORPUS_JOB] ?? push.deadline_seconds.default!;
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(seconds * 1000)]);
  const control = { signal, deadline: performance.now() + seconds * 1000 };
  const scratchParent = join(root, "backend", "var");
  await mkdir(scratchParent, { recursive: true, mode: 0o700 });
  const snapshot = await PublisherBaseSnapshot.create({ repository: root, scratchParent, control, limits });
  try {
    if (startup.import_file !== undefined) await snapshot.git.requireAncestor(startup.harvest.git_sha);
    const baseline = await readCorpusBase({ git: snapshot.git, settings, signal });
    const prepared = await runCorpusOperation({ ...input, signal, baseline });
    const writer = WriterIdentitySchema.parse({
      run_id: startup.harvest.run_id, attempt: startup.harvest.attempt, git_sha: startup.harvest.git_sha,
      job: CORPUS_JOB, pipeline_name: "digest", task_name: CORPUS_JOB, shard: 0, producer: "services.harvest_corpus",
    });
    const day = prepared.observation.observed_at_utc.slice(0, 10);
    const existing = await hasCorpusAttemptReceipt({
      snapshot, registration: receipt.registration, day, writer, signal,
    });
    let result: CorpusSeal;
    const noWrite = (status: "unchanged" | "corpus_changed") => CorpusSealSchema.parse({
      ...prepared, update: null,
      observation: { ...prepared.observation, ...describeCorpusSnapshot(null, prepared.observation.observed_at_utc), status },
    });
    if (existing) result = noWrite("unchanged");
    else {
      const delivery = await stageCorpusDelivery({ snapshot, datasetRoot: settings.dataset_root,
        scratch: paths.scratch, seal: prepared, writer, receipt, signal });
      const expected = baseline.readPaths.map(path => `${settings.dataset_root}/${path}`);
      const held = await snapshot.git.entries(expected);
      let git = snapshot.git;
      for (;;) {
        try {
          await commitPreparedBatch({
            sourceRoot: snapshot.outputRoot, repository: root, permittedPaths: delivery.paths, committer,
            message: `corpus: harvest ${startup.harvest.digest_date}`, remainingDeadlineSeconds: checkControl(control) / 1000,
            batch: { ...delivery.batch, base_commit: git.commit },
          }, { signal });
          result = prepared.update === null ? prepared : CorpusSealSchema.parse({
            ...prepared, update: null, observation: { ...prepared.observation, status: "applied" },
          });
          break;
        } catch (error) {
          if (!(error instanceof PreparedBatchDeliveryError) || error.code !== "base_moved") throw error;
          const refreshed = await PublisherBaseSnapshot.create({ repository: root, scratchParent, control, limits });
          try {
            git = refreshed.git;
            if (await hasCorpusAttemptReceipt({ snapshot: refreshed, registration: receipt.registration, day, writer, signal })) {
              result = noWrite("unchanged");
              break;
            }
            const current = await git.entries(expected);
            if (expected.some(path => current.get(path)?.oid !== held.get(path)?.oid)) {
              result = noWrite("corpus_changed");
              break;
            }
          } finally {
            await refreshed.dispose();
          }
        }
      }
    }
    await writeAtomically(join(paths.scratch, CORPUS_PUBLICATION_EVIDENCE), Buffer.from(`${JSON.stringify(result)}\n`));
    return result;
  } finally {
    await snapshot.dispose();
  }
}
