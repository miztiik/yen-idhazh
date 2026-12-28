/** How do one topic run's host fingerprint, performance, metric, judge case and trial rows and its view reach main? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { TopicTreeCasesRowContract, TreeSettingTrialsRowContract } from "@idhazh/common-contracts";
import {
  landCompletedMainBatch, PushRetrySchema, SafePersistDataCommitterSchema, type PushRetry, type SafePersistDataCommitter,
} from "@idhazh/data-delivery";
import { loadHostFingerprintRegistration } from "@idhazh/host-probes/machine-telemetry";
import { loadTaskPerformanceRegistration } from "@idhazh/task-performance/api";
import { loadMetricsRegistration, persistMetricRows } from "./file-metric-rows";
import { loadRunLedger, persistRunRows } from "./file-run-rows";
import { readMetricRows } from "./hold-metric-rows";
import { readTreeRows } from "./hold-tree-rows";
import { landTopicView } from "./land-topic-view";
import { PIPELINE_NAME, readReceipts } from "./measure-topic-stage";

export async function recordTopicTelemetry(input: { root: string; directory: string; runId: string; attempt: number }) {
  const telemetryRoot = join(input.root, input.directory);
  const readConfig = async (name: string): Promise<unknown> =>
    JSON.parse(await readFile(join(input.root, "config", name), "utf8"));
  const delivery = {
    committer: SafePersistDataCommitterSchema.parse(await readConfig("data-delivery.json")),
    retry: PushRetrySchema.parse(await readConfig("push-retry.json")),
  };
  const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: input.root }).stdout.toString().trim();
  // Git may fetch the named ref, but must not lazily download unrelated blobs.
  process.env.GIT_NO_LAZY_FETCH = "1";
  const rows = await recordLedgerRows({ ...input, telemetryRoot, head, delivery });
  const view = await landTopicView({ root: input.root, telemetryRoot, runId: input.runId, head, ...delivery });
  return [rows, view].filter(result => result !== null);
}

async function recordLedgerRows(input: {
  root: string;
  runId: string;
  attempt: number;
  telemetryRoot: string;
  head: string;
  delivery: { committer: SafePersistDataCommitter; retry: PushRetry };
}) {
  const { telemetryRoot, head, delivery } = input;
  const [receipts, metrics, tree] = await Promise.all([
    readReceipts(join(telemetryRoot, "receipts.json")), readMetricRows(telemetryRoot), readTreeRows(telemetryRoot),
  ]);
  const rows = metrics ?? [];
  const cases = tree?.cases ?? [], trials = tree?.trials ?? [];
  if ((receipts?.files.length ?? 0) === 0 && rows.length + cases.length + trials.length === 0) return null;
  const config = join(input.root, "config");
  const ledgers = await Promise.all([
    loadHostFingerprintRegistration(config), loadTaskPerformanceRegistration(join(config, "ledgers.json")),
    loadMetricsRegistration(input.root), loadRunLedger(input.root, "topic-tree-cases"),
    loadRunLedger(input.root, "tree-setting-trials"),
  ]);
  const filing = { root: input.root, outputRoot: join(telemetryRoot, "state"), attempt: input.attempt, revision: head };
  const files = [
    ...(receipts?.files ?? []),
    ...await persistMetricRows({ ...filing, rows }),
    ...await persistRunRows({ ...filing, ledger: "topic-tree-cases", contract: TopicTreeCasesRowContract, rows: cases }),
    ...await persistRunRows({
      ...filing, ledger: "tree-setting-trials", contract: TreeSettingTrialsRowContract, rows: trials }),
  ];
  const writes = await Promise.all(files.map(async file => ({
    path: `state/${file.path}`,
    sha256: createHash("sha256").update(await readFile(join(telemetryRoot, "state", file.path))).digest("hex"),
    immutable: true,
    baseline: null,
  })));
  return landCompletedMainBatch({
    authority: {
      write_permissions: ledgers.map(ledger => `state/raw/${ledger.prefix.join("/")}`),
      delete_permissions: [],
      ...delivery,
      task_key: PIPELINE_NAME,
    },
    request: {
      source_tip: head, writes, deletions: [],
      message: `${PIPELINE_NAME}: record run ${input.runId} on ${receipts?.date ?? rows[0]?.date ?? cases[0]?.date ?? trials[0]!.date} (${writes.length} ledger files)`,
    },
  }, { repository: input.root, sourceRoot: telemetryRoot });
}

if (import.meta.main) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { out: { type: "string" } } });
  const results = await recordTopicTelemetry({
    root: process.cwd(),
    directory: `${values.out ?? "backend/var/track-topics/run"}/telemetry`,
    runId: process.env.GITHUB_RUN_ID ?? "local",
    attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
  });
  if (results.length === 0) process.stdout.write(`${JSON.stringify({ status: "no-receipts" })}\n`);
  for (const result of results) process.stdout.write(`${JSON.stringify(result)}\n`);
  if (results.some(result => !["landed", "already-on-main", "no-changes"].includes(result.status))) process.exitCode = 1;
}
