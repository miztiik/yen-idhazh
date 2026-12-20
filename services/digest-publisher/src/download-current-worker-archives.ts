/** Bind each current worker archive to the Actions run and a shard named by the planner. */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { readDigestActionsArtifacts } from "./read-digest-actions-artifacts";
import type { CompleteInventory } from "./restore-digest-inputs";

const namedArtifact = z.looseObject({ name: z.string() });
export const CurrentWorkerArchiveSchema = namedArtifact.extend({
  id: z.int().positive(),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/).nullable(),
  expired: z.boolean(),
  workflow_run: z.looseObject({ id: z.int().positive(), head_sha: CommitShaSchema }),
});

export function selectCurrentWorkerArchives(input: {
  inventory: CompleteInventory;
  runId: string;
  revision: string;
  dispatchCount: number;
}) {
  if (input.inventory.entries.length !== input.inventory.total_count) throw new Error("Incomplete worker archive inventory");
  const latest = new Map<number, z.infer<typeof CurrentWorkerArchiveSchema>>();
  const ids = new Set<number>();
  for (const raw of input.inventory.entries) {
    const { name } = namedArtifact.parse(raw);
    if (!name.startsWith("items-")) continue;
    const number = /^items-(0|[1-9][0-9]*)$/.exec(name)?.[1];
    if (number === undefined || Number(number) >= input.dispatchCount) {
      throw new Error("Current download contains an unexpected worker archive");
    }
    const shard = Number(number);
    const candidate = CurrentWorkerArchiveSchema.parse(raw);
    if (ids.has(candidate.id) || String(candidate.workflow_run.id) !== input.runId
      || candidate.workflow_run.head_sha !== input.revision) throw new Error("Worker archive identifies another source");
    ids.add(candidate.id);
    if ((latest.get(shard)?.id ?? 0) < candidate.id) latest.set(shard, candidate);
  }
  return new Map([...latest.entries()].sort(([left], [right]) => left - right).map(([shard, candidate]) => {
    if (candidate.expired || candidate.digest === null) throw new Error("Current worker archive is expired or has no digest");
    return [shard, { id: candidate.id, digest: candidate.digest }] as const;
  }));
}

export async function* downloadCurrentWorkerArchives(input: Parameters<typeof readDigestActionsArtifacts>[0] & {
  revision: string;
  dispatchCount: number;
}) {
  const { list, readZip, runEndpoint } = readDigestActionsArtifacts(input);
  const admitted = selectCurrentWorkerArchives({
    inventory: await list(`${runEndpoint}/artifacts`, "artifacts"),
    runId: input.sourceRunId, revision: input.revision, dispatchCount: input.dispatchCount,
  });
  for (const [shard, artifact] of admitted) yield { shard, bytes: await readZip(artifact) };
}
