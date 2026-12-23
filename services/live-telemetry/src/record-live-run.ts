/** How does one Live telemetry run record reach the live-telemetry-runs ledger on main? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { LiveTelemetryRunRowContract } from "@idhazh/common-contracts";
import { landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { buildLiveRunRow } from "./build-live-run-row";
import { SELF_TELEMETRY_LEDGER } from "./build-live-snapshot";
import { LIVE_CONTRACT_VERSION } from "./declare-live-contracts";
import type { RecordLiveRunRequest, RecordLiveRunResult } from "./declare-live-contracts";
import { readLiveSettings } from "./read-live-settings";
import { gitText } from "./run-git";
import type { GitRun } from "./run-git";

// Part of every record's unit id, so a protocol constant rather than a location in this code.
export const LIVE_RECORD_PRODUCER = "live-telemetry.record";
const WRITER = { job: null, pipeline_name: "live-telemetry", task_name: "record", shard: 0 } as const;
const TASK_KEY = `${WRITER.pipeline_name}-${WRITER.task_name}`;

export type LiveRecordTarget = Readonly<{
  root: string;
  /** The ledger root under the checkout; delivery only accepts `state`. */
  stateRoot: string;
  deliver: boolean;
  git: GitRun;
}>;

async function landWithoutLazyFetch(...args: Parameters<typeof landCompletedMainBatch>) {
  const previous = process.env.GIT_NO_LAZY_FETCH;
  process.env.GIT_NO_LAZY_FETCH = "1";
  try {
    return await landCompletedMainBatch(...args);
  } finally {
    if (previous === undefined) delete process.env.GIT_NO_LAZY_FETCH;
    else process.env.GIT_NO_LAZY_FETCH = previous;
  }
}

export async function recordLiveRun(
  target: LiveRecordTarget, request: RecordLiveRunRequest, now: Date,
): Promise<RecordLiveRunResult> {
  const head = (await gitText(target.git, ["rev-parse", "HEAD"])).trim();
  const row = buildLiveRunRow(request, { now, checkout: head });
  const settings = await readLiveSettings(target.root);
  const ledger = settings.ledgers.find(each => each.registration.name === SELF_TELEMETRY_LEDGER);
  if (ledger === undefined) throw new Error("live-telemetry-runs is not a published raw-and-compact ledger");
  const written = await persistLedger({
    ledger: SELF_TELEMETRY_LEDGER, rowContract: LiveTelemetryRunRowContract,
    outputRoot: resolve(target.root, target.stateRoot), registryEntry: ledger.registration, ledgerSettings: settings.writer,
    writerContext: {
      ...WRITER, run_id: `${row.date}-${row.workflow_run_id}`, attempt: row.workflow_run_attempt,
      producer: LIVE_RECORD_PRODUCER, git_sha: head,
    },
    period: { tier: "raw", covers: row.date }, rows: [row],
  });
  if (written.files.length !== 1) throw new Error("one run record must write exactly one file");
  const file = `${target.stateRoot}/${written.files[0]!.path}`;
  const result: RecordLiveRunResult = {
    version: LIVE_CONTRACT_VERSION, date: row.date, status: row.status, file, delivery: null,
  };
  if (!target.deliver) return result;

  const readConfig = (name: string): Promise<unknown> => Bun.file(join(target.root, "config", name)).json();
  const landed = await landWithoutLazyFetch({
    authority: {
      write_permissions: [`state/raw/${ledger.registration.prefix.join("/")}`], delete_permissions: [],
      committer: SafePersistDataCommitterSchema.parse(await readConfig("data-delivery.json")),
      retry: PushRetrySchema.parse(await readConfig("push-retry.json")), task_key: TASK_KEY,
    },
    request: {
      source_tip: head,
      writes: [{
        path: file, sha256: createHash("sha256").update(await readFile(join(target.root, file))).digest("hex"),
        immutable: true, baseline: null,
      }],
      deletions: [],
      message: `live-telemetry: record ${row.date} run ${row.workflow_run_id} (${row.status}, ${row.ledgers_packed} ledgers)`,
    },
  }, { repository: target.root, sourceRoot: target.root });
  return {
    ...result,
    delivery: {
      status: landed.status, base: landed.base, commit: landed.candidate, push_count: landed.push_count,
      refusal_paths: landed.refusal_paths, detail: landed.detail,
    },
  };
}
