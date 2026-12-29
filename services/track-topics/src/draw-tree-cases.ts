/** Which of one tree's candidate questions are asked tonight, and what chance did each have? */
import { createHash } from "node:crypto";
import {
  TopicTreeCasesRowContract, type MetricPopulation, type PlantedTreeCase, type TopicTreeCasesRow,
} from "@idhazh/common-contracts";
import { createUuidV5 } from "@idhazh/ledger-file-writer";
import { REVISION_FEATURES } from "./judge-tree-revisions";
import { holdsMeasures, MEMBER_FEATURE, type CaseCandidate, type CaseStratum } from "./list-tree-candidates";
import { storyKey } from "./replay-tree-setting";

// A namespace constant: changing it would give every question a new id and ask judged questions again.
const TREE_CASE_NAMESPACE = "5b7a3c2e-9d41-4f6a-8c1b-2e7d9a4f6c13";
const SCORED_ALONE: ReadonlySet<string> = new Set([MEMBER_FEATURE, ...Object.values(REVISION_FEATURES)]);

/**
 * The question itself: its task, who plays which part and any topic name or answer it asks about, so the same question
 * keeps one id in every window. A pill check asks only about its story, whichever other reports showed the subject. A
 * merge, split, proposal or member question scores only itself, so it keeps an id apart from a join of the same reports.
 */
export function treeCaseId(
  candidate: Pick<CaseCandidate, "task" | "subjects" | "topic_name" | "claim" | "features">,
): string {
  const shown = candidate.task === "pill_check"
    ? candidate.subjects.filter(subject => subject.role === "new_report") : candidate.subjects;
  const parts = shown.map(subject => `${subject.role}:${storyKey(subject.story)}`).sort();
  const asked = candidate.topic_name ?? candidate.claim
    ?? candidate.features.find(feature => SCORED_ALONE.has(feature.name))?.name;
  const question = asked === undefined ? [candidate.task, parts] : [candidate.task, parts, asked];
  return createUuidV5(TREE_CASE_NAMESPACE, JSON.stringify(question));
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
  /** Of those, joins asked without the linker's measures, which a question holding them may ask once more. */
  unmeasured?: Set<string>;
}): TopicTreeCasesRow[] {
  const { date, exclude, unmeasured } = input;
  const wanted = new Map(input.quotas.map(held => [held.name, held.quota]));
  const open = [...input.strata].sort((a, b) => a.name.localeCompare(b.name)).map(stratum => ({
    stratum,
    queue: [...stratum.units].sort((a, b) => rank(date, a.key).localeCompare(rank(date, b.key))),
    at: 0,
    drawn: [] as Drawn,
  }));
  /**
   * Draw from the stratum's next unit in its drawn order that still holds a new question, each question once; false
   * when none is left.
   */
  const reach = (held: (typeof open)[number]) => {
    while (held.at < held.queue.length) {
      const before = held.drawn.length;
      for (const candidate of held.queue[held.at++]!.build()) {
        const case_id = treeCaseId(candidate);
        const measured = holdsMeasures(candidate.features);
        if (exclude.has(case_id) && !(measured && unmeasured?.delete(case_id))) continue;
        exclude.add(case_id);
        if (!measured) unmeasured?.add(case_id);
        held.drawn.push({ candidate, case_id });
      }
      if (held.drawn.length > before) return true;
    }
    return false;
  };
  for (const held of open) {
    const quota = wanted.get(held.stratum.name) ?? 0;
    while (held.drawn.length < quota && reach(held));
  }
  for (const pool of new Set(open.map(held => held.stratum.pool))) {
    const own = open.filter(held => held.stratum.pool === pool);
    let spare = input.quotas.filter(held => held.pool === pool).reduce((total, held) => total + held.quota, 0)
      - own.reduce((total, held) => total + held.drawn.length, 0);
    for (let moved = true; moved && spare > 0;) {
      moved = false;
      for (const held of own) {
        const before = held.drawn.length;
        if (spare >= held.stratum.size && reach(held)) [moved, spare] = [true, spare - (held.drawn.length - before)];
      }
    }
  }
  return open.flatMap(held => held.drawn.map(({ candidate, case_id }) =>
    TopicTreeCasesRowContract.schema.parse({
      date, run_id: input.runId, case_id, task: candidate.task,
      subject_ids: candidate.subjects.map(subject => ({
        story_key: storyKey(subject.story), day: subject.story.date, role: subject.role,
        story_cluster_id: subject.story_cluster_id, event_id: subject.event_id,
      })),
      features: candidate.features, day_gap: candidate.day_gap,
      // The share of the stratum the draw went through: every unit it passed over was drawn or held nothing.
      sampling_probability: held.at / held.queue.length,
      planted_expected: null, window: input.window, topic_name: candidate.topic_name ?? null,
      claim: candidate.claim ?? null,
    })));
}

/** The planted known-answer cases, filed with every draw so the judge asks them that night. */
export function listPlantedRows(planted: readonly PlantedTreeCase[], date: string, runId: string): TopicTreeCasesRow[] {
  return planted.map(held => TopicTreeCasesRowContract.schema.parse({
    date, run_id: runId, case_id: held.case_id, task: held.task, subject_ids: [], features: [], day_gap: 0,
    sampling_probability: 1, planted_expected: held.expected, window: "live",
  }));
}
