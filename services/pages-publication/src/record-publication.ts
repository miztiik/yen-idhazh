/** How does one Pages run record reach the pages-publications ledger on main? */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { CommitShaSchema, PagesPublicationRowContract } from "@idhazh/common-contracts";
import { landCompletedMainBatch } from "@idhazh/data-delivery";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { buildPublicationRow } from "./build-publication-row";
import type { GitRun } from "./compare-published-code";
import { RECORD_CONTRACT_VERSION } from "./declare-publication-contracts";
import type { RecordPublicationRequest, RecordPublicationResult } from "./declare-publication-contracts";
import { PAGES_LEDGER, readDeliveryAuthority, readPublicationLedger } from "./read-publication-ledger";

// Part of every record's unit id, so a protocol constant rather than a location in this code.
export const PAGES_RECORD_PRODUCER = "pages-publication.record";
const WRITER = { job: null, pipeline_name: "pages-publication", task_name: "record", shard: 0 } as const;
const TASK_KEY = `${WRITER.pipeline_name}-${WRITER.task_name}`;

export type RecordTarget = Readonly<{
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

export async function recordPublication(
  target: RecordTarget, request: RecordPublicationRequest, now: Date,
): Promise<RecordPublicationResult> {
  const head = CommitShaSchema.parse((await target.git(["rev-parse", "HEAD"])).stdout.trim());
  const row = buildPublicationRow(request, { now, checkout: head });
  const { registryEntry, ledgerSettings } = await readPublicationLedger(target.root);
  const written = await persistLedger({
    ledger: PAGES_LEDGER, rowContract: PagesPublicationRowContract,
    outputRoot: resolve(target.root, target.stateRoot), registryEntry, ledgerSettings,
    writerContext: {
      ...WRITER, run_id: `${row.date}-${row.workflow_run_id}`, attempt: row.workflow_run_attempt,
      producer: PAGES_RECORD_PRODUCER, git_sha: head,
    },
    period: { tier: "raw", covers: row.date }, rows: [row],
  });
  const files = written.files.map(file => `${target.stateRoot}/${file.path}`);
  const result: RecordPublicationResult = {
    version: RECORD_CONTRACT_VERSION, date: row.date, outcome: row.outcome,
    decision_reason: row.decision_reason, files, delivery: null,
  };
  if (!target.deliver) return result;

  const { committer, retry } = await readDeliveryAuthority(target.root);
  const writes = await Promise.all(files.map(async path => ({
    path, sha256: createHash("sha256").update(await readFile(join(target.root, path))).digest("hex"),
    immutable: true, baseline: null,
  })));
  const landed = await landWithoutLazyFetch({
    authority: {
      write_permissions: [`state/raw/${registryEntry.prefix.join("/")}`], delete_permissions: [],
      committer, retry, task_key: TASK_KEY,
    },
    request: {
      source_tip: head, writes, deletions: [],
      message: `pages-publication: record ${row.date} run ${row.workflow_run_id} (${row.outcome})`,
    },
  }, { repository: target.root, sourceRoot: target.root });
  return {
    ...result,
    delivery: {
      status: landed.status, commit: landed.candidate, push_count: landed.push_count,
      refusal_paths: landed.refusal_paths, detail: landed.detail,
    },
  };
}
