/** How do dormant events leave the hot store: as a stub, a signature and cold anchors, or only as history? */
import { monthOf, monthsBefore } from "./age-cold-months";
import type { GraphClient } from "./call-graph-api";
import type { StateClient } from "./call-state-api";
import type { VectorClient } from "./call-vector-api";
import { meanDirection } from "./compare-vectors";
import type { Story } from "./declare-topic-contracts";
import type { TopicTree } from "./declare-topic-tree";
import { AnchorRowSchema, EventRowSchema } from "./declare-tree-records";
import type { TreeSettings } from "./declare-tree-settings";
import { encodeEventNode } from "./map-tree-records";
import type { EventActivity } from "./measure-event-activity";
import { createChangeLog } from "./record-graph-changes";
import { nameLifecycleRule, type StateSettings } from "./set-event-state";
import type { SplitTerms } from "./split-story-terms";
import { writeEventSignatures } from "./write-event-signatures";

export type Retirement = {
  /** Events that left a signature, so a later report can bring them back. */
  signed: number;
  /** Events too small for a signature, which keep only their history. */
  forgotten: number;
  expired: number;
};

export type RetirementInput = {
  /** The grown tree, already written to the stores with each event's state. */
  tree: TopicTree;
  activity: ReadonlyMap<string, EventActivity>;
  graph: Pick<GraphClient, "upsertNodes" | "retire" | "recordChanges">;
  vectors: Pick<VectorClient, "read" | "upsert" | "remove" | "retire">;
  state: Pick<StateClient, "load">;
  directory: string;
  readDays: (days: readonly string[]) => Promise<readonly Story[]>;
  split: SplitTerms;
  settings: StateSettings & Pick<TreeSettings,
    "signature_min_contributions" | "signature_names" | "signature_terms" | "signature_months">;
  baseSnapshotId: string | null;
  now: string;
};

export async function retireDormantEvents(input: RetirementInput): Promise<Retirement> {
  const { tree, graph, vectors, settings, now } = input;
  const month = monthOf(now);
  const dormant = [...tree.events.values()].filter(event => event.state === "dormant")
    .sort((a, b) => a.id.localeCompare(b.id));
  const rows = new Map((await vectors.read("events", dormant.map(event => event.id))).map(row => {
    const parsed = EventRowSchema.parse(row);
    return [parsed.event_id, parsed];
  }));
  // An event that came back earned its signature before, even if a rebuild counts only its new reports.
  const signed = dormant.filter(event =>
    (rows.get(event.id)?.count ?? 0) >= settings.signature_min_contributions
    || (rows.has(event.id) && event.founder_day !== undefined));
  const forgotten = dormant.filter(event => !signed.includes(event));

  if (signed.length > 0) {
    await writeEventSignatures({
      tree, events: signed, month, vectors, readDays: input.readDays, split: input.split, settings,
    });
    await input.state.load({ allow_empty_start: false, directory: input.directory, cold_months: [month] });
    const anchors = signed.map(event => {
      const row = rows.get(event.id)!;
      return AnchorRowSchema.parse({
        event_id: event.id, founder: row.founder,
        recent_centroid: meanDirection(row.recent.length > 0 ? row.recent : [row.founder]), retired_at: now,
      });
    });
    // A month of another recipe cannot be compared with these vectors, and recovery then embeds the founder.
    if ((await vectors.retire(month, anchors, false)).stale.length > 0) await vectors.retire(month, anchors, true);
  }
  await vectors.remove("events", forgotten.map(event => event.id));
  await vectors.remove("clusters", forgotten.flatMap(event => [...event.cluster_ids]));
  // A stub keeps only what recovery reads: the recent vectors leave with the event's row.
  await graph.upsertNodes(signed.map(event => encodeEventNode({
    ...event, recent: [], names: event.names.slice(0, settings.signature_names),
  })));
  const expired = await graph.retire({
    ids: signed.map(event => event.id), history_only_ids: forgotten.map(event => event.id), month,
    expire_cold_months_before: monthsBefore(month, settings.signature_months),
  });
  await vectors.remove("signatures", expired);

  const changes = createChangeLog({
    baseSnapshotId: input.baseSnapshotId, decidedAt: now, ruleVersion: nameLifecycleRule(settings),
  });
  for (const event of dormant) {
    const { activity, tau_days, silence_days } = input.activity.get(event.id)!;
    changes.record({
      op: "dormant", level: "event", subject_id: event.id,
      evidence: { activity, tau_days, silence_days, signature: signed.includes(event) },
      reason: "its activity faded and it stayed silent",
    });
  }
  await graph.recordChanges(changes.changes());
  return { signed: signed.length, forgotten: forgotten.length, expired: expired.length };
}
