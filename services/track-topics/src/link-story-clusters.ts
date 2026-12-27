/** Which follows and related edges does each story cluster a run touched keep, gain or lose? */
import { cosine } from "./compare-vectors";
import type { Name } from "./count-shared-names";
import { MAX_SHARED_NAMES } from "./declare-tree-records";
import type { Period } from "./measure-join-features";
import { weighSharedEntities, type NameRarity } from "./weigh-shared-entities";

export type LinkableCluster = {
  id: string;
  names: readonly Name[];
  /** The mean of its contributions' meaning vectors. */
  meaning: readonly number[];
  /** The sum of its event's contributions' meaning vectors. */
  event_meaning: readonly number[];
  /** When its actions happened, by its story facts; planned and negated actions left out. */
  period: Period | null;
  /** Its first report, in ms. */
  reported_at: number;
  /** Clusters holding the earlier tellings its published stories name. */
  earlier: ReadonlySet<string>;
};

export type RelationKind = "follows" | "related";
/** What supports the order of a follows edge. */
export type OrderBasis = "event_time" | "reference" | "both" | "none";
export type RelationEvidence = {
  /** Cosine of the two clusters' meaning vectors. */
  similarity: number;
  /** Cosine of the source's meaning vector to the target's event. */
  event_similarity: number;
  shared_names: string[];
  gap_hours: number;
  basis: OrderBasis;
  /** The cluster whose linking picked this pair; it counts towards that cluster's fan-out. */
  linked_by: string;
};
/** A follows edge runs from the later cluster to the earlier one; a related edge from the smaller id. */
export type Relation = {
  kind: RelationKind;
  source_id: string;
  target_id: string;
  /** The rarity-weighted shared-name overlap, never a join score. */
  weight: number;
  evidence: RelationEvidence;
};

export type RelationRule = { relation_floor: number; edge_fanout: number };

const pairKey = (a: string, b: string) => a < b ? `${a}\n${b}` : `${b}\n${a}`;
export const relationKey = (edge: Pick<Relation, "kind" | "source_id" | "target_id">) =>
  `${edge.kind}\n${edge.source_id}\n${edge.target_id}`;

/** Stored vectors are float32, so a measure past six places is noise that would rewrite an unchanged edge. */
const rounded = (value: number) => Math.round(value * 1e6) / 1e6;

type Match = { similarity: number; shared: string[]; overlap: number };

/** +1 when `a` happened after `b`, -1 when before, 0 when their periods do not say. */
function orderByTime(a: LinkableCluster, b: LinkableCluster): number {
  if (a.period === null || b.period === null) return 0;
  return a.period.from > b.period.to ? 1 : b.period.from > a.period.to ? -1 : 0;
}

/** Which way a supported order runs; null when nothing supports one, or time and reference disagree. */
function supportedOrder(a: LinkableCluster, b: LinkableCluster) {
  const timed = orderByTime(a, b);
  const referred = Number(a.earlier.has(b.id)) - Number(b.earlier.has(a.id));
  const order = timed || referred;
  if (order === 0 || (timed !== 0 && referred !== 0 && timed !== referred)) return null;
  const [later, earlier] = order > 0 ? [a, b] : [b, a];
  const basis: OrderBasis = timed !== 0 && referred !== 0 ? "both" : timed !== 0 ? "event_time" : "reference";
  return { later, earlier, basis };
}

/**
 * Edges the touched clusters pick, at most `edge_fanout` each, ranked by shared names and then meaning; edges a touched
 * cluster holds are checked again. A follows edge that would close a cycle is written as related instead.
 */
export function linkStoryClusters(input: {
  /** Every cluster an edge may join or be checked against. */
  clusters: ReadonlyMap<string, LinkableCluster>;
  /** Clusters whose members changed, in the order to link them. */
  touched: readonly string[];
  /** Touched cluster -> clusters worth comparing it with. */
  candidates: ReadonlyMap<string, readonly string[]>;
  held: readonly Relation[];
  rarity: NameRarity;
  rule: RelationRule;
}): { written: Relation[]; retired: Relation[] } {
  const { clusters, rarity, rule } = input;
  const edges = new Map<string, Relation>();
  const follows = new Map<string, Set<string>>();
  const put = (edge: Relation) => {
    edges.set(pairKey(edge.source_id, edge.target_id), edge);
    if (edge.kind === "follows") {
      follows.set(edge.source_id, (follows.get(edge.source_id) ?? new Set()).add(edge.target_id));
    }
  };
  const drop = (edge: Relation) => {
    edges.delete(pairKey(edge.source_id, edge.target_id));
    if (edge.kind === "follows") follows.get(edge.source_id)?.delete(edge.target_id);
  };
  for (const edge of [...input.held].sort((a, b) => relationKey(a).localeCompare(relationKey(b)))) {
    if (!edges.has(pairKey(edge.source_id, edge.target_id))) put(edge);
  }

  const reaches = (from: string, to: string): boolean => {
    const seen = new Set<string>();
    const open = [from];
    while (open.length > 0) {
      const id = open.pop()!;
      if (id === to) return true;
      for (const next of follows.get(id) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          open.push(next);
        }
      }
    }
    return false;
  };

  const match = (a: LinkableCluster, b: LinkableCluster): Match | null => {
    const similarity = cosine(a.meaning, b.meaning);
    if (similarity < rule.relation_floor) return null;
    const { shared, overlap } = weighSharedEntities(a.names, b.names, rarity);
    return shared.length === 0 ? null : { similarity, shared, overlap };
  };

  const build = (a: LinkableCluster, b: LinkableCluster, linkedBy: string): Relation | null => {
    const order = supportedOrder(a, b);
    const acyclic = order !== null && !reaches(order.earlier.id, order.later.id);
    const [source, target] = acyclic ? [order.later, order.earlier] : a.id < b.id ? [a, b] : [b, a];
    const found = match(source, target);
    if (found === null) return null;
    return {
      kind: acyclic ? "follows" : "related",
      source_id: source.id, target_id: target.id, weight: rounded(found.overlap),
      evidence: {
        similarity: rounded(found.similarity),
        event_similarity: rounded(cosine(source.meaning, target.event_meaning)),
        shared_names: found.shared.slice(0, MAX_SHARED_NAMES),
        gap_hours: Math.abs(source.reported_at - target.reported_at) / 3_600_000,
        basis: acyclic ? order.basis : "none",
        linked_by: linkedBy,
      },
    };
  };

  const touched = new Set(input.touched);
  for (const edge of [...edges.values()]) {
    if (!touched.has(edge.source_id) && !touched.has(edge.target_id)) continue;
    const [source, target] = [clusters.get(edge.source_id), clusters.get(edge.target_id)];
    // An end that cannot be read, such as a retired one, keeps its edge.
    if (source === undefined || target === undefined) continue;
    drop(edge);
    const next = build(source, target, edge.evidence.linked_by);
    if (next !== null) put(next);
  }

  const referredBy = new Map<string, string[]>();
  for (const cluster of clusters.values()) {
    for (const id of cluster.earlier) referredBy.set(id, [...referredBy.get(id) ?? [], cluster.id]);
  }
  for (const id of input.touched) {
    const cluster = clusters.get(id);
    if (cluster === undefined) continue;
    const others = new Set([...input.candidates.get(id) ?? [], ...cluster.earlier, ...referredBy.get(id) ?? []]);
    const readable = (edge: Relation) => clusters.has(edge.source_id) && clusters.has(edge.target_id);
    const own = [...edges.values()].filter(edge => edge.evidence.linked_by === id);
    // What it already links competes again, so a search that misses a partner this run does not drop the link.
    for (const edge of own) others.add(edge.source_id === id ? edge.target_id : edge.source_id);
    others.delete(id);
    const picked = [...others].flatMap(other => {
      const held = clusters.get(other);
      const found = held === undefined ? null : match(cluster, held);
      return found === null ? [] : [{ other: held!, ...found }];
    }).sort((a, b) => b.overlap - a.overlap || b.similarity - a.similarity || a.other.id.localeCompare(b.other.id))
      // Links to an end that cannot be read stay, and take up their places.
      .slice(0, Math.max(0, rule.edge_fanout - own.filter(edge => !readable(edge)).length));
    const keys = new Set(picked.map(({ other }) => pairKey(id, other.id)));
    for (const edge of own) {
      if (readable(edge) && !keys.has(pairKey(edge.source_id, edge.target_id))) drop(edge);
    }
    for (const { other } of picked) {
      if (edges.has(pairKey(id, other.id))) continue;
      const next = build(cluster, other, id);
      if (next !== null) put(next);
    }
  }

  const before = new Map(input.held.map(edge => [relationKey(edge), JSON.stringify(edge)]));
  const after = [...edges.values()].sort((a, b) => relationKey(a).localeCompare(relationKey(b)));
  const kept = new Set(after.map(relationKey));
  return {
    written: after.filter(edge => before.get(relationKey(edge)) !== JSON.stringify(edge)),
    retired: input.held.filter(edge => !kept.has(relationKey(edge))),
  };
}
