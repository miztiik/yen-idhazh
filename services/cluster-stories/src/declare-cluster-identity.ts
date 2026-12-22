/** Which accepted UUID evidence and candidate changes may cross the service boundary? */
import { z } from "zod";
import { instantMicros, UtcInstant } from "./cluster-utc";

const UUID_EVIDENCE_VERSION = "2026-12-06";
// A protocol constant: changing it would change every UUID minted on retry.
export const CLUSTER_UUID_NAMESPACE = "e5648834-5879-5ab4-93bb-10d94bb21d57";

const Version = z.literal(UUID_EVIDENCE_VERSION).default(UUID_EVIDENCE_VERSION);
// Python str.strip includes the information separators but not the byte order mark.
const EDGE_WHITESPACE = /^[\p{White_Space}\u001c-\u001f]|[\p{White_Space}\u001c-\u001f]$/u;
const Identity = z.string().min(1).refine(
  value => !/[\uD800-\uDFFF]/u.test(value) && !EDGE_WHITESPACE.test(value),
  "Identities must be valid Unicode with no surrounding whitespace",
);

const hex = "[0-9a-fA-F]";
const dashedUuid = `${hex}{8}-${hex}{4}-${hex}{4}-${hex}{4}-${hex}{12}`;
export const ClusterUuid = z.string()
  .regex(new RegExp(`^(?:${hex}{32}|${dashedUuid}|\\{${dashedUuid}\\}|urn:uuid:${dashedUuid})$`))
  .overwrite(value => {
    const raw = value.replace(/^urn:uuid:/, "").replace(/[{}-]/g, "").toLowerCase();
    return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
  });

/** Python orders string evidence by Unicode code point, not UTF-16 code unit. */
export function compareIdentities(left: string, right: string): number {
  let index = 0;
  for (const scalar of left) {
    const other = right.codePointAt(index);
    if (other === undefined) return 1;
    const delta = scalar.codePointAt(0)! - other;
    if (delta !== 0) return delta;
    index += scalar.length;
  }
  return index < right.length ? -1 : 0;
}

function reject(ctx: z.RefinementCtx, message: string): void {
  ctx.addIssue({ code: "custom", message });
}

const AcceptedKey = z.strictObject({
  canonical_key: Identity,
  first_accepted_at: UtcInstant,
});

const ActiveCluster = z.strictObject({
  cluster_id: ClusterUuid,
  keys: z.array(AcceptedKey).min(1),
  last_report_at: UtcInstant,
  expires_at: UtcInstant,
}).superRefine((cluster, ctx) => {
  if (new Set(cluster.keys.map(key => key.canonical_key)).size !== cluster.keys.length) {
    return reject(ctx, "Cluster keys must be unique");
  }
  const last = instantMicros(cluster.last_report_at);
  if (cluster.keys.some(key => instantMicros(key.first_accepted_at) > last)) {
    return reject(ctx, "Last report cannot precede a member's first acceptance");
  }
  if (instantMicros(cluster.expires_at) <= last) {
    reject(ctx, "Expiry must follow the last report");
  }
});
export type ActiveCluster = z.infer<typeof ActiveCluster>;

export const AcceptedActiveSlice = z.strictObject({
  version: Version,
  cutoff: UtcInstant,
  clusters: z.array(ActiveCluster),
}).superRefine((accepted, ctx) => {
  const ids = accepted.clusters.map(cluster => cluster.cluster_id);
  const keys = accepted.clusters.flatMap(cluster => cluster.keys.map(key => key.canonical_key));
  if (new Set(ids).size !== ids.length || new Set(keys).size !== keys.length) {
    return reject(ctx, "Active UUIDs and canonical keys must be globally unique");
  }
  const cutoff = instantMicros(accepted.cutoff);
  if (accepted.clusters.some(cluster =>
    instantMicros(cluster.last_report_at) > cutoff || instantMicros(cluster.expires_at) <= cutoff
  )) {
    reject(ctx, "Accepted state must be live and not future-dated at its cutoff");
  }
});
export type AcceptedActiveSlice = z.infer<typeof AcceptedActiveSlice>;

export const CompleteGroup = z.strictObject({
  canonical_keys: z.array(Identity).min(1),
}).refine(group => new Set(group.canonical_keys).size === group.canonical_keys.length,
  "A complete group cannot repeat a canonical key");
export type CompleteGroup = z.infer<typeof CompleteGroup>;

const Evidence = {
  version: Version,
  accepted_base: Identity,
  source_delivery: Identity,
  cutoff: UtcInstant,
  admitted_fresh_keys: z.array(Identity),
};

export const ResolveClusterIdsRequest = z.strictObject({
  ...Evidence,
  accepted: AcceptedActiveSlice,
}).superRefine((request, ctx) => {
  if (instantMicros(request.cutoff) < instantMicros(request.accepted.cutoff)) {
    return reject(ctx, "Cutoff cannot precede the accepted base cutoff");
  }
  const fresh = new Set(request.admitted_fresh_keys);
  if (fresh.size !== request.admitted_fresh_keys.length) {
    return reject(ctx, "Admissions must be unique");
  }
  if (request.accepted.clusters.some(cluster => cluster.keys.some(key => fresh.has(key.canonical_key)))) {
    reject(ctx, "An accepted key cannot be admitted again");
  }
});
export type ResolveClusterIdsRequest = z.infer<typeof ResolveClusterIdsRequest>;

const GroupIdentity = z.strictObject({
  canonical_keys: z.array(Identity).min(1),
  cluster_id: ClusterUuid.nullable(),
}).refine(group => group.canonical_keys.every((key, index, keys) =>
  index === 0 || compareIdentities(keys[index - 1]!, key) < 0
), "Candidate group keys must be sorted and unique");

export const LifecycleChange = z.strictObject({
  cluster_id: ClusterUuid,
  state: z.enum(["active", "expired", "merged"]),
  changed_at: UtcInstant,
  last_report_at: UtcInstant,
  expires_at: UtcInstant,
  survivor_id: ClusterUuid.nullable().default(null),
}).superRefine((change, ctx) => {
  const changed = instantMicros(change.changed_at);
  const last = instantMicros(change.last_report_at);
  const expires = instantMicros(change.expires_at);
  if (expires <= last || changed < last) {
    return reject(ctx, "Lifecycle clocks are inconsistent");
  }
  if (change.state === "expired" && changed !== expires) {
    return reject(ctx, "Expiry is recorded at its deadline");
  }
  if (change.state !== "expired" && changed >= expires) {
    return reject(ctx, "Active and merged changes must precede expiry");
  }
  if ((change.state === "merged") !== (change.survivor_id !== null)) {
    return reject(ctx, "Only merged changes require a survivor");
  }
  if (change.survivor_id === change.cluster_id) {
    reject(ctx, "A merge cannot survive as itself");
  }
});
export type LifecycleChange = z.infer<typeof LifecycleChange>;

export const CandidateClusterIds = z.strictObject({
  ...Evidence,
  groups: z.array(GroupIdentity),
  active: AcceptedActiveSlice,
  lifecycle: z.array(LifecycleChange),
}).superRefine((candidate, ctx) => {
  if (candidate.active.cutoff !== candidate.cutoff) {
    return reject(ctx, "Candidate and active cutoffs must agree");
  }
  const active = new Map(candidate.active.clusters.map(cluster => [cluster.cluster_id, cluster]));
  const owners = new Map(candidate.active.clusters.flatMap(cluster => cluster.keys.map(key =>
    [key.canonical_key, { clusterId: cluster.cluster_id, firstAcceptedAt: key.first_accepted_at }] as const
  )));
  const grouped = candidate.groups.flatMap(group => group.canonical_keys);
  const groupedKeys = new Set(grouped);
  const fresh = new Set(candidate.admitted_fresh_keys);
  if (groupedKeys.size !== grouped.length || fresh.size !== candidate.admitted_fresh_keys.length) {
    return reject(ctx, "Candidate groups and admissions must be unique");
  }
  for (const key of fresh) {
    const owner = owners.get(key);
    if (!groupedKeys.has(key) || owner === undefined) {
      return reject(ctx, "Candidate must assign every admission");
    }
    if (owner.firstAcceptedAt !== candidate.cutoff) {
      return reject(ctx, "Fresh keys must be accepted at the candidate cutoff");
    }
  }
  for (const group of candidate.groups) {
    if (group.cluster_id !== null && !active.has(group.cluster_id)) {
      return reject(ctx, "Group UUID must be active");
    }
    if (group.canonical_keys.some(key => fresh.has(key) && owners.get(key)?.clusterId !== group.cluster_id)) {
      return reject(ctx, "Admission ownership must agree with its group UUID");
    }
  }
  const cutoff = instantMicros(candidate.cutoff);
  const changed = new Set<string>();
  for (const change of candidate.lifecycle) {
    if (changed.has(change.cluster_id)) {
      return reject(ctx, "Each UUID has at most one candidate change");
    }
    changed.add(change.cluster_id);
    if (instantMicros(change.changed_at) > cutoff) {
      return reject(ctx, "Lifecycle cannot be future-dated");
    }
    const cluster = active.get(change.cluster_id);
    if ((change.state === "active") !== (cluster !== undefined)) {
      return reject(ctx, "Lifecycle state must agree with active UUIDs");
    }
    if (cluster !== undefined &&
      (change.last_report_at !== cluster.last_report_at || change.expires_at !== cluster.expires_at)) {
      return reject(ctx, "Active lifecycle clocks must agree with active evidence");
    }
    if (change.survivor_id !== null && !active.has(change.survivor_id)) {
      return reject(ctx, "A merged survivor must be active");
    }
  }
});
export type CandidateClusterIds = z.infer<typeof CandidateClusterIds>;
