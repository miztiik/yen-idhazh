/** Acquire only Article bytes proven to come from this exact Work attempt. */
import { TimestampSchema } from "@idhazh/common-contracts";
import type { readDigestSelection } from "@idhazh/common-contracts";
import { z } from "zod";
import { CurrentWorkerArchiveSchema } from "./download-current-worker-archives";
import { plannedWorkerMembers } from "./read-current-digest-shards";
import { readDigestActionsArtifacts } from "./read-digest-actions-artifacts";
import type { readDigestIntakeSettings } from "./read-digest-intake-settings";
import { readRetainedArchive } from "./read-retained-archive";
import { verifyRetainedArchive } from "./restore-digest-inputs";
import type { CompleteInventory, RetainedArtifact } from "./restore-digest-inputs";

type Intake = Awaited<ReturnType<typeof readDigestIntakeSettings>>;
type Source = { runId: string; attempt: number; revision: string; dispatchCount: number };
const platformInstant = TimestampSchema.refine(value => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value.replace("Z", ".000Z");
});
const nameSchema = z.looseObject({ name: z.string() });
const archiveSchema = CurrentWorkerArchiveSchema.extend({ created_at: platformInstant });
const jobSchema = nameSchema.extend({
  status: z.literal("completed"),
  started_at: platformInstant.nullable(),
  completed_at: platformInstant.nullable(),
});
const articleSuffix = ".article.json";

function entries(inventory: CompleteInventory) {
  if (inventory.entries.length !== inventory.total_count) throw new Error("Incomplete corpus provenance inventory");
  return inventory.entries;
}

export function selectCorpusWorkerArchives(input: Source & {
  jobs: CompleteInventory; artifacts: CompleteInventory;
}): ReadonlyMap<number, RetainedArtifact> {
  const jobs = new Map<number, { start: string | null; end: string | null }>();
  for (const raw of entries(input.jobs)) {
    const { name } = nameSchema.parse(raw);
    const index = /^work \((0|[1-9][0-9]*)\)$/.exec(name)?.[1];
    if (index === undefined) continue;
    const shard = Number(index);
    const job = jobSchema.parse(raw);
    if (shard >= input.dispatchCount || jobs.has(shard)
      || (job.started_at !== null && job.completed_at !== null && job.started_at > job.completed_at)) {
      throw new Error("Ambiguous corpus Work job provenance");
    }
    jobs.set(shard, { start: job.started_at, end: job.completed_at });
  }
  const eligible = new Map<number, RetainedArtifact>();
  const ids = new Set<number>();
  let offered = 0;
  for (const raw of entries(input.artifacts)) {
    const { name } = nameSchema.parse(raw);
    if (!name.startsWith("items-")) continue;
    const index = /^items-(0|[1-9][0-9]*)$/.exec(name)?.[1];
    const shard = Number(index);
    const artifact = archiveSchema.parse(raw);
    if (index === undefined || shard >= input.dispatchCount || ids.has(artifact.id)
      || String(artifact.workflow_run.id) !== input.runId || artifact.workflow_run.head_sha !== input.revision) {
      throw new Error("Corpus artifact identifies another source");
    }
    ids.add(artifact.id);
    offered++;
    const job = jobs.get(shard);
    if (!job?.start || !job.end || artifact.created_at < job.start || artifact.created_at > job.end) continue;
    if (artifact.expired || artifact.digest === null || eligible.has(shard)) {
      throw new Error("Corpus artifact is expired, unsealed or ambiguous");
    }
    eligible.set(shard, { id: artifact.id, digest: artifact.digest });
  }
  if (offered > 0 && eligible.size === 0) throw new Error("No corpus archive proves the current Work attempt");
  return eligible;
}

export async function readDigestCorpusArticles(input: {
  source: Source;
  selection: ReturnType<typeof readDigestSelection>;
  artifacts: CompleteInventory;
  jobs: CompleteInventory;
  readZip: (artifact: RetainedArtifact) => Promise<Uint8Array>;
  limits: Intake["work"];
  maxInputBytes: number;
  signal: AbortSignal;
}) {
  const archives = selectCorpusWorkerArchives({ ...input.source, jobs: input.jobs, artifacts: input.artifacts });
  const articles = new Map<string, Uint8Array>();
  let members = 0, expanded = 0, retained = 0;
  for (const [shard, artifact] of archives) {
    input.signal.throwIfAborted();
    const zip = await input.readZip(artifact);
    verifyRetainedArchive(artifact, zip);
    const content = await readRetainedArchive(zip, {
      maxExpandedBytes: input.limits.maxTotalBytes - expanded, maxFileBytes: input.limits.maxFileBytes,
      maxMembers: input.limits.maxMembers - members,
    }, plannedWorkerMembers(input.selection, shard), input.signal);
    if (content.members !== content.files.size) throw new Error("Corpus archive contains an unplanned member");
    members += content.members;
    expanded += content.expandedBytes;
    for (const [name, bytes] of content.files) {
      if (!name.endsWith(articleSuffix)) continue;
      retained += bytes.byteLength;
      if (articles.has(name) || retained > input.maxInputBytes) throw new Error("Corpus Article cohort is ambiguous or oversized");
      articles.set(name, bytes);
    }
  }
  return articles;
}

export async function acquireDigestCorpusArticles(input: {
  source: Source;
  repository: { hostname: string; repository: string };
  selection: ReturnType<typeof readDigestSelection>;
  limits: Intake;
  maxInputBytes: number;
  signal: AbortSignal;
}) {
  const { list, readZip, runEndpoint } = readDigestActionsArtifacts({
    ...input.repository, sourceRunId: input.source.runId, limits: input.limits.retained, signal: input.signal,
  });
  const [jobs, artifacts] = await Promise.all([
    list(`${runEndpoint}/attempts/${input.source.attempt}/jobs`, "jobs"),
    list(`${runEndpoint}/artifacts`, "artifacts"),
  ]);
  return readDigestCorpusArticles({ ...input, limits: input.limits.work, jobs, artifacts, readZip });
}
