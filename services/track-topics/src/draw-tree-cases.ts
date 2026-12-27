/** Which of one tree's candidate questions are asked tonight, and what chance did each have? */
import { createHash } from "node:crypto";
import {
  TopicTreeCasesRowContract, type MetricPopulation, type PlantedTreeCase, type TopicTreeCasesRow,
} from "@idhazh/common-contracts";
import { createUuidV5 } from "@idhazh/ledger-file-writer";
import type { CaseCandidate, CaseStratum } from "./list-tree-candidates";
import { storyKey } from "./replay-tree-setting";

// A namespace constant: changing it would give every question a new id and ask judged questions again.
const TREE_CASE_NAMESPACE = "5b7a3c2e-9d41-4f6a-8c1b-2e7d9a4f6c13";

/** The question itself: its task and who plays which part, so the same question keeps one id in every window. */
export function treeCaseId(candidate: Pick<CaseCandidate, "task" | "subjects">): string {
  const parts = candidate.subjects.map(subject => `${subject.role}:${storyKey(subject.story)}`).sort();
  return createUuidV5(TREE_CASE_NAMESPACE, JSON.stringify([candidate.task, parts]));
}

const rank = (seed: string, id: string) => createHash("sha256").update(`${seed}|${id}`).digest("hex");

/** Questions wanted from one stratum; what it cannot give goes to the other strata of its pool. */
export type StratumQuota = { pool: string; name: string; quota: number };

type Drawn = { candidate: CaseCandidate; case_id: string }[];

export function drawTreeCases(input: {
  strata: readonly CaseStratum[];
  quotas: readonly StratumQuota[];
  window: MetricPopulation;
  date: string;
  runId: string;
  /** Questions already judged, waiting to be judged, or drawn earlier in this run; added to as cases are drawn. */
  exclude: Set<string>;
}): TopicTreeCasesRow[] {
  const { date, exclude } = input;
  const wanted = new Map(input.quotas.map(held => [held.name, held.quota]));
  const open = [...input.strata].sort((a, b) => a.name.localeCompare(b.name)).map(stratum => ({
    stratum,
    queue: [...stratum.units].sort((a, b) => rank(date, a.key).localeCompare(rank(date, b.key))),
    at: 0,
    drawn: [] as Drawn[],
  }));
  /** Reach the stratum's next unit in its drawn order that still holds a question; false when none is left. */
  const reach = (held: (typeof open)[number]) => {
    while (held.at < held.queue.length) {
      const unit = held.queue[held.at++]!.build()
        .map(candidate => ({ candidate, case_id: treeCaseId(candidate) })).filter(one => !exclude.has(one.case_id));
      if (unit.length === 0) continue;
      for (const one of unit) exclude.add(one.case_id);
      held.drawn.push(unit);
      return true;
    }
    return false;
  };
  for (const held of open) {
    const units = Math.ceil((wanted.get(held.stratum.name) ?? 0) / held.stratum.size);
    while (held.drawn.length < units && reach(held));
  }
  for (const pool of new Set(open.map(held => held.stratum.pool))) {
    const own = open.filter(held => held.stratum.pool === pool);
    let spare = input.quotas.filter(held => held.pool === pool).reduce((total, held) => total + held.quota, 0)
      - own.reduce((total, held) => total + held.drawn.length * held.stratum.size, 0);
    for (let moved = true; moved && spare > 0;) {
      moved = false;
      for (const held of own) {
        if (spare >= held.stratum.size && reach(held)) [moved, spare] = [true, spare - held.stratum.size];
      }
    }
  }
  return open.flatMap(held => held.drawn.flat().map(({ candidate, case_id }) => toCaseRow(candidate, case_id, {
    date, runId: input.runId, window: input.window,
    // The share of the stratum the draw went through: every unit it passed over was drawn or held nothing.
    sampling_probability: held.at / held.queue.length,
  })));
}

/** One drawn question as the judge ledger files it. */
export function toCaseRow(
  candidate: CaseCandidate, case_id: string,
  draw: { date: string; runId: string; window: MetricPopulation; sampling_probability: number },
): TopicTreeCasesRow {
  return TopicTreeCasesRowContract.schema.parse({
    date: draw.date, run_id: draw.runId, case_id, task: candidate.task,
    subject_ids: candidate.subjects.map(subject => ({
      story_key: storyKey(subject.story), day: subject.story.date, role: subject.role,
      story_cluster_id: subject.story_cluster_id, event_id: subject.event_id,
    })),
    features: candidate.features, day_gap: candidate.day_gap, sampling_probability: draw.sampling_probability,
    planted_expected: null, window: draw.window,
  });
}

/** The planted known-answer cases, filed with every draw so the judge asks them that night. */
export function listPlantedRows(planted: readonly PlantedTreeCase[], date: string, runId: string): TopicTreeCasesRow[] {
  return planted.map(held => TopicTreeCasesRowContract.schema.parse({
    date, run_id: runId, case_id: held.case_id, task: held.task, subject_ids: [], features: [], day_gap: 0,
    sampling_probability: 1, planted_expected: held.expected, window: "live",
  }));
}
