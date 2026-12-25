/** Which sealed trial shards of one dispatch may land on main, each under its test case's own folders? */
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { TRIAL_STATE_DIRNAME } from "@idhazh/common-contracts";
import { parseLedgerCatalog, type LedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { WORK_RECEIPTS_MANIFEST_FILE } from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import { PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import {
  isMissingLedgerPath, LEDGER_DECLARATIONS, readStoredLedgerFile, regularLedgerPath,
} from "@idhazh/ledger-file-writer";
import type { LedgerAdmission } from "@idhazh/ledger-file-writer";
import { admitWorkShard, type AdmittedWorkFile, type AdmittedWorkShard } from "./admit-work-receipts";
import { registration, TRACE_LEDGER, workShardWriter } from "./derive-work-receipt-scopes";
import { isDelivered, landAdmittedWorkShards } from "./land-admitted-work-shards";
import { stageOutput } from "./verify-work-receipts";

export type SealedTrialShard = { testCase: string; shard: number; directory: string };

async function readSealedMember(directory: string, member: string) {
  try {
    return await readFile(await regularLedgerPath(directory, member, "file",
      () => new Error("A sealed member is not a plain file")));
  } catch (error) {
    if (isMissingLedgerPath(error)) return undefined;
    throw error;
  }
}

/** A trial's files keep their production layout below its case's own folders, which no console page reads. */
function underTrialCase(sealed: AdmittedWorkShard, testCase: string): AdmittedWorkShard {
  const move = (path: string) => {
    const [state, tree, ...below] = path.split("/");
    if (state !== "state" || (tree !== "raw" && tree !== TRACE_LEDGER) || below.length === 0) {
      throw new Error("A trial shard names a path outside the ledger trees");
    }
    const trees = tree === TRACE_LEDGER ? ["raw", TRACE_LEDGER] : ["raw"];
    return ["state", ...trees, TRIAL_STATE_DIRNAME, testCase, ...below].join("/");
  };
  return {
    shard: sealed.shard,
    files: sealed.files.map(file => ({ ...file, path: move(file.path) })),
    scopes: sealed.scopes.map(scope => ({ ...scope, paths: scope.paths.map(move) })),
  };
}

/** Every row is read back before it is pushed, because the runner that produced it read the open web. */
async function checkTrialFile(
  root: string, file: AdmittedWorkFile, catalog: LedgerCatalog, testCase: string,
) {
  if (file.ledger === TRACE_LEDGER) {
    const spans = new TextDecoder("utf-8", { fatal: true }).decode(file.bytes).split("\n").filter(line => line.trim());
    if (!spans.every(line => Object.prototype.toString.call(JSON.parse(line)) === "[object Object]")) {
      throw new Error("A trial trace line is not a span object");
    }
    return;
  }
  const declaration = Object.hasOwn(LEDGER_DECLARATIONS, file.ledger)
    ? LEDGER_DECLARATIONS[file.ledger as keyof typeof LEDGER_DECLARATIONS] : undefined;
  if (declaration?.storage !== "door") throw new Error("A trial file names a ledger without a row contract");
  const entry = registration(catalog, file.ledger);
  await stageOutput(root, file.path, Buffer.from(file.bytes));
  const stored = await readStoredLedgerFile({
    root: join(root, "state"), path: file.path.slice("state/".length),
    registration: { ...entry, prefix: [TRIAL_STATE_DIRNAME, testCase, ...entry.prefix] },
    admission: declaration.admission as LedgerAdmission<object>,
  });
  if (!isDeepStrictEqual(stored.envelope.identity, file.writer)) {
    throw new Error("A trial file was written by another execution than the one that sealed it");
  }
}

/**
 * A shard is admitted, moved under its case and read back on its own, so a bad one is refused alone while the
 * others land as one add-only commit. A shard with no manifest sealed nothing and is skipped.
 */
export async function landDigestTrialShards(input: {
  repository: string;
  revision: string;
  run: { runId: string; attempt: number; date: string };
  sealed: readonly SealedTrialShard[];
  scratchParent: string;
}) {
  const config = async (name: string): Promise<unknown> => Bun.file(join(input.repository, "config", name)).json();
  const catalog = parseLedgerCatalog(await config("ledgers.json"));
  const committer = SafePersistDataCommitterSchema.parse(await config("data-delivery.json"));
  const retry = PushRetrySchema.parse(await config("push-retry.json"));
  const admitted: (AdmittedWorkShard & { name: string })[] = [];
  const refused: string[] = [];
  await mkdir(input.scratchParent, { recursive: true });
  const checks = await mkdtemp(join(input.scratchParent, "trial-check-"));
  try {
    for (const { testCase, shard, directory } of input.sealed) {
      const read = (member: string) => readSealedMember(directory, member);
      const name = `${testCase}/${shard}`;
      try {
        if (await read(WORK_RECEIPTS_MANIFEST_FILE) === undefined) continue;
        const writer = workShardWriter({ ...input.run, revision: input.revision, shard });
        const { shard: sealed } = await admitWorkShard({ shard, catalog, date: input.run.date, writer, read });
        const moved = underTrialCase(sealed, testCase);
        const root = await mkdtemp(join(checks, "shard-"));
        for (const file of moved.files) await checkTrialFile(root, file, catalog, testCase);
        admitted.push({ ...moved, name });
      } catch (error) {
        writeEventLine({ event: "digest_trial_shard_refused", shard: name,
          reason: error instanceof Error ? error.message : "unknown" });
        refused.push(name);
      }
    }
  } finally {
    await rm(checks, { recursive: true, force: true });
  }
  if (admitted.length === 0) return { status: "nothing-sealed" as const, ok: refused.length === 0, landed: [], refused };

  const delivery = await landAdmittedWorkShards({
    repository: input.repository, scratchParent: input.scratchParent, sourceRevision: input.revision,
    message: `pipeline tests: record trial results ${input.run.date}`, committer, retry, taskKey: "default",
    shards: admitted,
  });
  refused.push(...delivery.dropped.map(shard => shard.name));
  const delivered = isDelivered(delivery.result);
  return {
    status: delivery.result?.status, ok: delivered && refused.length === 0, refused,
    landed: delivered ? delivery.shards.flatMap(shard => shard.files.map(file => file.path)) : [],
  };
}
