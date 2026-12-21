/** How do admitted Work files reach main before a candidate is built, and what is left unlanded? */
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { landCompletedMainBatch, SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import type { MainDeliveryResult, PushRetry } from "@idhazh/data-delivery";
import { admitWorkReceipts } from "./admit-work-receipts";
import type { AdmittedWorkShard, WorkEvidenceSource } from "./admit-work-receipts";
import { workShardWriter } from "./derive-work-receipt-scopes";
import { PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";
import { stageOutput } from "./verify-work-receipts";

const LEDGERS_PATH = "config/ledgers.json";
const COMMITTER_PATH = "config/data-delivery.json";
const SUCCESS = new Set<MainDeliveryResult["status"]>(["landed", "already-on-main", "no-changes"]);

export type WorkEvidenceOutcome = "none" | "landed" | "refused" | "not-landed";
export type WorkEvidenceFile = { path: string; bytes: Uint8Array };
export type WorkEvidenceResult = {
  outcome: WorkEvidenceOutcome;
  /** State-relative path to byte count, for every admitted file confirmed on main. */
  landed: Record<string, number>;
  /** Every file of every admitted, unrefused shard, landed or not: what the console band may read. */
  files: WorkEvidenceFile[];
  refused: number[];
};

const filesOf = (shards: readonly AdmittedWorkShard[]): WorkEvidenceFile[] =>
  shards.flatMap(shard => shard.files.map(({ path, bytes }) => ({ path, bytes })));

/**
 * Lands the admitted files of every shard as one add-only batch. It never throws for an evidence problem:
 * publication proceeds whatever this returns, and the outcome says what did not land.
 */
export async function landWorkEvidence(input: {
  repository: string;
  /** The trusted checked-out revision; its config alone decides where evidence may land. */
  executionRevision: string;
  scratchParent: string;
  control: PublisherBaseControl & { signal: AbortSignal };
  limits: PublisherBaseLimits;
  retry: PushRetry;
  intake: { maxExpandedBytes: number; maxFileBytes: number; maxMembers: number };
  evidence: WorkEvidenceSource;
  /** False admits and reports but pushes nothing. */
  land: boolean;
}): Promise<WorkEvidenceResult> {
  const { receipts, run, revision } = input.evidence;
  if (receipts.archives.size === 0) {
    return { outcome: receipts.unavailable ? "not-landed" : "none", landed: {}, files: [], refused: [] };
  }
  let sourceRoot: string | undefined;
  let files: WorkEvidenceFile[] = [];
  try {
    const baseLimits = { maxFiles: 2, maxFileBytes: input.limits.maxFileBytes, maxTotalBytes: input.limits.maxTotalBytes };
    const git = await PublisherBaseGit.fromCheckedOutCommit(
      input.repository, input.executionRevision, input.control, baseLimits,
    );
    if (revision !== input.executionRevision) {
      await PublisherBaseGit.fromVerifiedSourceRevision(input.repository, revision, input.control, baseLimits);
    }
    const named = async (path: string) => {
      const entry = await git.entry(path);
      if (entry === null) throw new Error(`Trusted revision has no ${path}`);
      return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(await git.read(entry))) as unknown;
    };
    const catalog = parseLedgerCatalog(await named(LEDGERS_PATH));
    const committer = SafePersistDataCommitterSchema.parse(await named(COMMITTER_PATH));
    const admission = await admitWorkReceipts({
      archives: receipts.archives, catalog, date: run.date, limits: input.intake, signal: input.control.signal,
      writerFor: shard => workShardWriter({ runId: run.runId, attempt: run.attempt, revision, shard }),
    });
    const refused = [...admission.refused];
    let shards: AdmittedWorkShard[] = admission.shards;
    files = filesOf(shards);
    if (shards.length === 0 || !input.land) {
      return { outcome: refused.length === 0 ? "none" : "refused", landed: {}, files, refused };
    }

    await mkdir(input.scratchParent, { recursive: true });
    sourceRoot = await mkdtemp(join(input.scratchParent, "work-evidence-"));
    for (const file of shards.flatMap(shard => shard.files)) await stageOutput(sourceRoot, file.path, Buffer.from(file.bytes));

    let result: MainDeliveryResult | undefined;
    for (let attempt = 0; attempt < 2 && shards.length > 0; attempt++) {
      result = await landCompletedMainBatch({
        authority: {
          write_permissions: [...new Set(shards.flatMap(shard => shard.scopes.flatMap(scope => scope.paths)))],
          delete_permissions: [], committer, retry: input.retry, task_key: "work",
        },
        request: {
          source_tip: revision, message: `digest: record Work evidence ${run.date}`,
          writes: shards.flatMap(shard => shard.files).map(file => ({
            path: file.path, sha256: file.sha256, immutable: true, baseline: null,
          })),
          deletions: [],
        },
      }, { repository: input.repository, sourceRoot });
      if (result.status !== "integrity-refused" || attempt === 1) break;
      const rejected = new Set(result.refusal_paths);
      const dropped = shards.filter(shard => shard.files.some(file => rejected.has(file.path)));
      if (dropped.length === 0) break;
      refused.push(...dropped.map(shard => shard.shard));
      shards = shards.filter(shard => !dropped.includes(shard));
    }
    files = filesOf(shards);
    if (result === undefined || !SUCCESS.has(result.status)) {
      return {
        outcome: shards.length === 0 && refused.length > 0 ? "refused" : "not-landed", landed: {}, files, refused,
      };
    }
    const landed: Record<string, number> = {};
    for (const file of files) landed[file.path.slice("state/".length)] = file.bytes.length;
    return {
      outcome: refused.length > 0 ? "refused" : receipts.unavailable ? "not-landed" : "landed", landed, files, refused,
    };
  } catch {
    input.control.signal.throwIfAborted();
    return { outcome: "not-landed", landed: {}, files, refused: [] };
  } finally {
    if (sourceRoot !== undefined) await rm(sourceRoot, { recursive: true, force: true });
  }
}
