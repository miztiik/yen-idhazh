/** Which drawn topic-tree cases does tonight judge, and which shard takes each? */
import {
  listTrustedRuns, TopicTreeCasesRowSchema, TopicTreeVerdictsRowSchema,
  type PlantedTreeCase, type TopicTreeCasesRow,
} from "@idhazh/common-contracts";
import type { CouncilLedgerRead } from "@idhazh/common-contracts/similarity-judge/history";
import type { TreeCaseKnobs } from "@idhazh/common-contracts/similarity-judge/settings";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { z } from "zod";
import type { PreparedTreeCase } from "./declare-tree-judge-files";
import { utcDaysBefore } from "./read-similarity-corpus";

export const TREE_CASES_LEDGER = "topic-tree-cases";
export const TREE_VERDICTS_LEDGER = "topic-tree-verdicts";

async function readRows<Row>(
  readLedger: CouncilLedgerRead, ledger: string, days: readonly string[], schema: z.ZodType<Row>,
): Promise<Row[]> {
  const read = await readLedger(ledger, days);
  let invalid = read.complete ? 0 : 1;
  const rows = read.rows.flatMap(({ row }) => {
    const parsed = schema.safeParse(row);
    if (!parsed.success) invalid++;
    return parsed.success ? [parsed.data] : [];
  });
  if (invalid > 0) writeEventLine({ event: "tree_rows_unreadable", ledger, count: invalid });
  return rows;
}

const newestFirst = (a: TopicTreeCasesRow, b: TopicTreeCasesRow) =>
  b.date.localeCompare(a.date) || a.case_id.localeCompare(b.case_id);

export async function prepareTreeCases(input: {
  date: string; shards: number; knobs: TreeCaseKnobs; planted: readonly PlantedTreeCase[];
  readLedger: CouncilLedgerRead;
}): Promise<PreparedTreeCase[]> {
  const { date, shards, knobs, readLedger } = input;
  if (knobs.nightly_limit === 0) return [];
  // The lookback includes the night's own day, for a topic run that already ran today.
  const days = [...utcDaysBefore(date, knobs.lookback_days - 1).reverse(), date];
  const [cases, verdicts] = await Promise.all([
    readRows(readLedger, TREE_CASES_LEDGER, days, TopicTreeCasesRowSchema),
    readRows(readLedger, TREE_VERDICTS_LEDGER, days, TopicTreeVerdictsRowSchema),
  ]);
  const newest = new Map<string, TopicTreeCasesRow>();
  for (const row of [...cases].sort(newestFirst)) if (!newest.has(row.case_id)) newest.set(row.case_id, row);
  const known = [...newest.values()].filter(row => row.planted_expected !== null);
  const trusted = listTrustedRuns(verdicts, new Map(known.map(row => [row.case_id, row.planted_expected!])));
  const judged = new Set(verdicts.filter(row => trusted.has(row.run_id)).map(row => row.case_id));
  const real = [...newest.values()].filter(row => row.planted_expected === null && !judged.has(row.case_id))
    .sort(newestFirst).slice(0, knobs.nightly_limit);
  if (real.length === 0) return [];

  // Only the planted cases of the latest draw run, so a retired planted case stops with it.
  const latestDraw = known.reduce((latest, row) => row.date > latest ? row.date : latest, "");
  const declared = new Map(input.planted.map(planted => [planted.case_id, planted]));
  const planted = known.filter(row => row.date === latestDraw).sort(newestFirst).flatMap(row => {
    const held = declared.get(row.case_id);
    if (held === undefined || held.task !== row.task) return [];
    const subjects = held.subjects.map(({ story_key, day, role }) => ({ story_key, day, role }));
    return [{
      case_id: row.case_id, task: row.task, planted_expected: row.planted_expected, topic_name: held.topic_name,
      claim: held.claim, subjects,
    }];
  });
  if (planted.length === 0) {
    writeEventLine({ event: "tree_cases_without_planted", date, cases: real.length });
    return [];
  }
  const drawn = real.map(row => ({
    case_id: row.case_id, task: row.task, planted_expected: null, topic_name: row.topic_name, claim: row.claim,
    subjects: row.subject_ids.map(({ story_key, day, role }) => ({ story_key, day, role })),
  }));
  return [...planted, ...drawn].map((held, index) => ({ ...held, shard: index % shards }));
}
