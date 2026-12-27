/** How does accepted evidence deterministically become a candidate UUID slice? */
import { createHash } from "node:crypto";
import { ClusterInputError } from "./cluster-errors";
import { formatInstantMicros, hoursToMicros, instantMicros } from "./cluster-utc";
import {
  CandidateClusterIds,
  ClusterUuid,
  CLUSTER_UUID_NAMESPACE,
  compareIdentities,
  CompleteGroup,
  ResolveClusterIdsRequest,
  type ActiveCluster,
  type LifecycleChange,
} from "./declare-cluster-identity";

const NAMESPACE_BYTES = Buffer.from(CLUSTER_UUID_NAMESPACE.replaceAll("-", ""), "hex");

function inactivityMicros(hours: number): bigint {
  if (!Number.isFinite(hours) || hours <= 0) {
    throw new ClusterInputError("Inactivity hours must be finite and positive");
  }
  let micros: bigint;
  try {
    micros = hoursToMicros(hours);
  } catch (error) {
    if (error instanceof RangeError) throw new ClusterInputError("Inactivity is outside the datetime range");
    throw error;
  }
  if (micros <= 0n) throw new ClusterInputError("Inactivity must resolve to a positive duration");
  return micros;
}

function compareGroups(left: string[], right: string[]): number {
  for (const [index, key] of left.entries()) {
    const other = right[index];
    if (other === undefined) return 1;
    const order = compareIdentities(key, other);
    if (order !== 0) return order;
  }
  return left.length - right.length;
}

function mintClusterId(request: ResolveClusterIdsRequest, group: string[]): string {
  // Without a Unicode flag, each supplementary scalar becomes two JSON escapes,
  // matching ensure_ascii=True, which also escapes DEL.
  const name = JSON.stringify([request.accepted_base, request.source_delivery, group])
    .replace(/[\u007f-\uffff]/g, unit => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const uuid = createHash("sha1").update(NAMESPACE_BYTES).update(name).digest().subarray(0, 16);
  uuid[6] = (uuid[6]! & 0x0f) | 0x50;
  uuid[8] = (uuid[8]! & 0x3f) | 0x80;
  return ClusterUuid.parse(uuid.toString("hex"));
}

interface Overlap {
  clusterId: string;
  groupIndex: number;
  shared: number;
  earliest: bigint;
}

function allocateHeirs(
  live: ReadonlyMap<string, ActiveCluster>,
  groupByKey: ReadonlyMap<string, number>,
  times: ReadonlyMap<string, bigint>,
) {
  const edges: Overlap[] = [];
  for (const [clusterId, cluster] of live) {
    const overlaps = new Map<number, Overlap>();
    for (const key of cluster.keys) {
      const groupIndex = groupByKey.get(key.canonical_key);
      if (groupIndex === undefined) continue;
      const at = times.get(key.canonical_key)!;
      const edge = overlaps.get(groupIndex);
      if (edge === undefined) {
        overlaps.set(groupIndex, { clusterId, groupIndex, shared: 1, earliest: at });
      } else {
        edge.shared++;
        if (at < edge.earliest) edge.earliest = at;
      }
    }
    for (const edge of overlaps.values()) edges.push(edge);
  }
  edges.sort((left, right) =>
    right.shared - left.shared
    || (left.earliest < right.earliest ? -1 : left.earliest > right.earliest ? 1 : 0)
    || compareIdentities(left.clusterId, right.clusterId)
    || left.groupIndex - right.groupIndex
  );

  const heirs = new Map<string, number>();
  const assigned = new Map<number, string>();
  const strongestClaim = new Map<string, number>();
  const claimed = new Set<number>();
  for (const { clusterId, groupIndex } of edges) {
    if (!strongestClaim.has(clusterId)) strongestClaim.set(clusterId, groupIndex);
    claimed.add(groupIndex);
    if (!heirs.has(clusterId) && !assigned.has(groupIndex)) {
      heirs.set(clusterId, groupIndex);
      assigned.set(groupIndex, clusterId);
    }
  }
  return { heirs, assigned, strongestClaim, claimed };
}

function newestAcceptance(keys: Iterable<string>, times: ReadonlyMap<string, bigint>): bigint {
  let newest: bigint | undefined;
  for (const key of keys) {
    const at = times.get(key)!;
    if (newest === undefined || at > newest) newest = at;
  }
  return newest!;
}

function formatExpiry(micros: bigint): string {
  try {
    return formatInstantMicros(micros);
  } catch (error) {
    if (error instanceof RangeError) throw new ClusterInputError("Candidate expiry is outside the datetime range");
    throw error;
  }
}

interface Settlement {
  request: ResolveClusterIdsRequest;
  canonicalGroups: string[][];
  groupByKey: ReadonlyMap<string, number>;
  times: ReadonlyMap<string, bigint>;
  live: ReadonlyMap<string, ActiveCluster>;
  fresh: ReadonlySet<string>;
  allocation: ReturnType<typeof allocateHeirs>;
  inactivity: bigint;
}

function settleMembership({
  request, canonicalGroups, groupByKey, times, live, fresh, allocation, inactivity,
}: Settlement) {
  const { heirs, assigned, strongestClaim, claimed } = allocation;
  const cutoff = instantMicros(request.cutoff);
  const reserved = new Set(request.accepted.clusters.map(cluster => cluster.cluster_id));
  for (const [index, group] of canonicalGroups.entries()) {
    if (assigned.has(index) || (!claimed.has(index) && !group.some(key => fresh.has(key)))) continue;
    // An old split cannot use another branch's report to stay live.
    if (newestAcceptance(group, times) + inactivity <= cutoff) continue;
    const id = mintClusterId(request, group);
    if (reserved.has(id)) {
      throw new ClusterInputError("Minted UUID collides with accepted or candidate identity");
    }
    reserved.add(id);
    assigned.set(index, id);
  }

  const changes: LifecycleChange[] = [];
  const members = new Map([...assigned].map(([index, id]) => [id, new Set(canonicalGroups[index]!)]));
  const inherited = new Map([...live].map(([id, cluster]) => [id, instantMicros(cluster.last_report_at)]));
  for (const [id, cluster] of live) {
    const keys = cluster.keys.map(key => key.canonical_key);
    // Outside the window a cluster keeps only recent members, so old reports cannot chain forward.
    const carried = keys.filter(key => !groupByKey.has(key) && times.get(key)! + inactivity > cutoff);
    const claim = strongestClaim.get(id);
    if (claim === undefined) {
      // A merged clock can outlive every member; the cluster then keeps them until it expires.
      members.set(id, new Set(carried.length ? carried : keys));
      continue;
    }
    if (heirs.has(id)) {
      for (const key of carried) members.get(id)!.add(key);
      continue;
    }
    // An absorbed cluster's unobserved members leave the slice; only its clock passes on.
    const target = assigned.get(claim)!;
    const clock = inherited.get(id)!;
    if (clock > inherited.get(target)!) inherited.set(target, clock);
    changes.push({
      cluster_id: id,
      state: "merged",
      changed_at: request.cutoff,
      last_report_at: cluster.last_report_at,
      expires_at: cluster.expires_at,
      survivor_id: target,
    });
  }

  const active: ActiveCluster[] = [];
  for (const [id, keys] of members) {
    const newest = newestAcceptance(keys, times);
    const clock = inherited.get(id) ?? newest;
    const last = clock > newest ? clock : newest;
    const cluster: ActiveCluster = {
      cluster_id: id,
      keys: [...keys].map(key => ({
        canonical_key: key,
        first_accepted_at: formatInstantMicros(times.get(key)!),
      })),
      last_report_at: formatInstantMicros(last),
      expires_at: formatExpiry(last + inactivity),
    };
    active.push(cluster);
    const old = live.get(id);
    if (old === undefined || old.last_report_at !== cluster.last_report_at
      || old.keys.length !== keys.size || old.keys.some(key => !keys.has(key.canonical_key))) {
      changes.push({
        cluster_id: id,
        state: "active",
        changed_at: request.cutoff,
        last_report_at: cluster.last_report_at,
        expires_at: cluster.expires_at,
        survivor_id: null,
      });
    }
  }
  return { active, changes };
}

/** Propose UUID evidence only; the caller owns eligibility, acceptance and storage. */
export function resolveClusterIds(
  request: ResolveClusterIdsRequest,
  groups: readonly CompleteGroup[],
  inactivityHours: number,
): CandidateClusterIds {
  request = ResolveClusterIdsRequest.parse(request);
  if (!Array.isArray(groups)) throw new ClusterInputError("Complete computed groups must be an array");
  const canonicalGroups = groups
    .map(group => CompleteGroup.parse(group).canonical_keys.sort(compareIdentities))
    .sort(compareGroups);
  const groupByKey = new Map<string, number>();
  for (const [index, keys] of canonicalGroups.entries()) {
    for (const key of keys) {
      if (groupByKey.has(key)) throw new ClusterInputError("Complete computed groups must be disjoint");
      groupByKey.set(key, index);
    }
  }
  const times = new Map(request.accepted.clusters.flatMap(cluster =>
    cluster.keys.map(key => [key.canonical_key, instantMicros(key.first_accepted_at)] as const)
  ));
  const cutoff = instantMicros(request.cutoff);
  const fresh = new Set(request.admitted_fresh_keys);
  for (const key of fresh) {
    if (!groupByKey.has(key)) {
      throw new ClusterInputError("Every admission must appear in complete computed membership");
    }
    times.set(key, cutoff);
  }
  if (fresh.size && [...groupByKey.keys()].some(key => !times.has(key))) {
    throw new ClusterInputError("Fresh settlement requires complete key acceptance evidence");
  }

  const inactivity = inactivityMicros(inactivityHours);
  const live = new Map<string, ActiveCluster>();
  const expired: LifecycleChange[] = [];
  for (const cluster of request.accepted.clusters) {
    const expiry = instantMicros(cluster.expires_at);
    if (expiry - instantMicros(cluster.last_report_at) !== inactivity) {
      throw new ClusterInputError("Accepted expiry must agree with configured inactivity");
    }
    if (expiry > cutoff) {
      live.set(cluster.cluster_id, cluster);
    } else {
      expired.push({
        cluster_id: cluster.cluster_id,
        state: "expired",
        changed_at: cluster.expires_at,
        last_report_at: cluster.last_report_at,
        expires_at: cluster.expires_at,
        survivor_id: null,
      });
    }
  }
  const allocation = allocateHeirs(live, groupByKey, times);
  // Replay may label heirs and record expiry, but cannot change live membership or clocks.
  const { active, changes } = fresh.size
    ? settleMembership({ request, canonicalGroups, groupByKey, times, live, fresh, allocation, inactivity })
    : { active: [...live.values()], changes: [] };

  return CandidateClusterIds.parse({
    accepted_base: request.accepted_base,
    source_delivery: request.source_delivery,
    cutoff: request.cutoff,
    admitted_fresh_keys: [...fresh].sort(compareIdentities),
    groups: canonicalGroups.map((group, index) => ({
      canonical_keys: group,
      cluster_id: allocation.assigned.get(index) ?? null,
    })),
    active: {
      cutoff: request.cutoff,
      clusters: active
        .sort((left, right) => compareIdentities(left.cluster_id, right.cluster_id))
        .map(cluster => ({
          ...cluster,
          keys: [...cluster.keys].sort((left, right) => compareIdentities(left.canonical_key, right.canonical_key)),
        })),
    },
    lifecycle: [...expired, ...changes].sort((left, right) => compareIdentities(left.cluster_id, right.cluster_id)),
  });
}
