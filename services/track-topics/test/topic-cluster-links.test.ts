/** Do story clusters link only where shared names and meaning support it, without a follows cycle? */
import { expect, test } from "bun:test";
import { RelationEvidenceSchema } from "../src/declare-tree-records";
import {
  linkStoryClusters, type LinkableCluster, type Relation, type RelationRule,
} from "../src/link-story-clusters";
import { weighNameRarity } from "../src/weigh-shared-entities";

const rule: RelationRule = { relation_floor: 0.7, edge_fanout: 2 };
const degrees = (angle: number) => [Math.cos(angle * Math.PI / 180), Math.sin(angle * Math.PI / 180)];
const day = (date: string) => ({ from: date, to: date });
const cluster = (id: string, angle: number, names: string[], extra: Partial<LinkableCluster> = {}): LinkableCluster => ({
  id, names: names.map(name => [name]), meaning: degrees(angle), event_meaning: degrees(angle), period: null,
  reported_at: Date.parse("2026-12-20T00:00:00Z"), earlier: new Set(), ...extra,
});
const rarity = weighNameRarity([["acme"], ["acme"], ["acme"], ["zorin"], ["port"]]);

function link(clusters: LinkableCluster[], touched: string[], held: Relation[] = []) {
  const ids = clusters.map(one => one.id);
  return linkStoryClusters({
    clusters: new Map(clusters.map(one => [one.id, one])), touched, held, rarity, rule,
    candidates: new Map(touched.map(id => [id, ids.filter(other => other !== id)])),
  });
}
const shape = (edges: readonly Relation[]) => edges.map(edge => [edge.kind, edge.source_id, edge.target_id]);
const edge = (kind: Relation["kind"], source_id: string, target_id: string): Relation => ({
  kind, source_id, target_id, weight: 0.5,
  evidence: {
    similarity: 1, event_similarity: 1, shared_names: ["acme"], gap_hours: 0, basis: "none", linked_by: source_id,
  },
});

test("an edge needs a shared name and close meaning, and takes a direction only when time or a reference gives one", () => {
  const unshared = link([cluster("a", 0, ["acme"]), cluster("b", 0, ["zorin"])], ["b"]);
  expect(unshared.written).toEqual([]);
  // 50 degrees is under the relation floor of cosine 0.7.
  expect(link([cluster("a", 0, ["acme"]), cluster("b", 50, ["acme"])], ["b"]).written).toEqual([]);

  const related = link([cluster("b", 0, ["acme"]), cluster("a", 30, ["acme", "zorin"])], ["a"]).written;
  expect(shape(related)).toEqual([["related", "a", "b"]]);
  expect(related[0]!.evidence).toMatchObject({ basis: "none", shared_names: ["acme"], linked_by: "a" });
  // Sharing one of two names, the rarer one not shared.
  expect(related[0]!.weight).toBeLessThan(0.5);

  const timed = link([
    cluster("a", 0, ["acme"], { period: day("2026-12-22") }), cluster("b", 10, ["acme"], { period: day("2026-12-19") }),
  ], ["a"]).written;
  expect(shape(timed)).toEqual([["follows", "a", "b"]]);
  const referred = link([cluster("a", 0, ["acme"]), cluster("b", 10, ["acme"], { earlier: new Set(["a"]) })], ["b"]);
  expect(shape(referred.written)).toEqual([["follows", "b", "a"]]);
  // Time and reference disagree, so the order is unknown.
  const disputed = link([
    cluster("a", 0, ["acme"], { period: day("2026-12-22"), earlier: new Set() }),
    cluster("b", 10, ["acme"], { period: day("2026-12-19"), earlier: new Set(["a"]) }),
  ], ["a"]);
  expect(shape(disputed.written)).toEqual([["related", "a", "b"]]);
});

test("a follows edge never closes a cycle, and a related edge is no part of any path", () => {
  const a = cluster("a", 0, ["acme"], { period: day("2026-12-20"), earlier: new Set(["b"]) });
  const c = cluster("c", 0, ["acme"], { period: day("2026-12-24") });
  const b = cluster("b", 0, ["acme"], { earlier: new Set(["c"]) });
  // Published references say a follows b follows c, so c cannot follow a, whatever its action days say.
  const cyclic = link([a, b, c], ["c"], [edge("follows", "a", "b"), edge("follows", "b", "c")]);
  expect(shape(cyclic.written.filter(one => one.source_id === "c" || one.target_id === "c")))
    .toContainEqual(["related", "a", "c"]);
  expect(shape(cyclic.written)).not.toContainEqual(["follows", "c", "a"]);
  // With b and c only related, no path runs from a to c, so c follows a.
  const open = link([a, { ...b, earlier: new Set() }, c], ["c"],
    [edge("follows", "a", "b"), edge("related", "b", "c")]);
  expect(shape(open.written)).toContainEqual(["follows", "c", "a"]);
});

test("a cluster keeps a partner a search misses, and its shared names fit the edge's evidence", () => {
  const names = Array.from({ length: 45 }, (_, index) => `name${index}`);
  const later = cluster("b", 0, names, { period: day("2026-12-24") });
  const earlier = cluster("a", 0, names, { period: day("2026-12-20") });
  const [linked] = link([later, earlier], ["b"]).written;
  expect(linked!.evidence.shared_names).toHaveLength(40);
  expect(RelationEvidenceSchema.parse(linked!.evidence)).toEqual(linked!.evidence);

  const again = linkStoryClusters({
    clusters: new Map([later, earlier].map(one => [one.id, one])), touched: ["b"], candidates: new Map(),
    held: [linked!], rarity, rule,
  });
  expect([again.written, again.retired]).toEqual([[], []]);
});

test("a cluster picks at most its fan-out, strongest shared names first, and drops links that no longer hold", () => {
  const clusters = [
    cluster("new", 0, ["acme", "zorin"]), cluster("both", 20, ["acme", "zorin"]), cluster("rare", 30, ["zorin"]),
    cluster("common", 10, ["acme"]),
  ];
  const picked = link(clusters, ["new"]);
  expect(shape(picked.written)).toEqual([["related", "both", "new"], ["related", "new", "rare"]]);

  // The cluster it was linked to lost the shared name, so the held edge is retired.
  const gone = link([cluster("new", 0, ["acme"]), cluster("old", 0, ["port"])], ["old"], [edge("related", "new", "old")]);
  expect(shape(gone.retired)).toEqual([["related", "new", "old"]]);
  expect(gone.written).toEqual([]);
  // An end the run cannot read, such as a retired cluster, keeps its edge.
  const stub = link([cluster("new", 0, ["acme"])], ["new"], [edge("follows", "new", "stub")]);
  expect([stub.written, stub.retired]).toEqual([[], []]);
});
