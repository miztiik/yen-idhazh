/** Which prior Top stories observations survive attempts and match this candidate? */
import { isDeepStrictEqual } from "node:util";
import type { ReadLedgerFile } from "@idhazh/ledger-file-writer";
import { SelectedTopStoryRowSchema, SelectionRunRowSchema } from "./top-stories-ledger-rows";
import type { projectTopStoriesObservations } from "./project-top-stories-observations";

type Observations = ReturnType<typeof projectTopStoriesObservations>;
type Row = Observations["selected"][number] | NonNullable<Observations["run"]>;

function selected(value: object): Observations["selected"][number] {
  const row: Record<string, unknown> = Object.fromEntries(Object.entries(value));
  return SelectedTopStoryRowSchema.parse({
    ...row, rank_term: row.rank_term ?? null, age_hours: row.age_hours ?? null,
    primary_subject_id: row.primary_subject_id ?? null,
  });
}

function settle(files: readonly ReadLedgerFile<object>[], date: string, ledger: "selected" | "run"): Row[] {
  const rows = files.map(file => file.rows.filter(item => item.identity.covers === date));
  const winners = new Map<string, { attempt: number; file: number }>();
  rows.forEach((items, file) => items.forEach(({ identity }) => {
    const previous = winners.get(identity.unit_id);
    if (previous === undefined || identity.attempt > previous.attempt
      || identity.attempt === previous.attempt && file > previous.file) {
      winners.set(identity.unit_id, { attempt: identity.attempt, file });
    }
  }));
  const kept = new Map<string, Row>();
  rows.forEach((items, file) => items.forEach(({ identity, row }) => {
    const winner = winners.get(identity.unit_id)!;
    if (winner.file !== file || winner.attempt !== identity.attempt) return;
    const parsed = ledger === "selected" ? selected(row) : SelectionRunRowSchema.parse(row);
    const key = JSON.stringify(ledger === "selected"
      ? [parsed.date, parsed.run_id, "position" in parsed ? parsed.position : null]
      : [parsed.date, parsed.run_id]);
    if (!kept.has(key)) kept.set(key, parsed);
  }));
  return [...kept.values()];
}

function comparable(row: Row): object {
  const { assembly_git_sha: _sha, version: _version, ...rest } = row;
  return rest;
}

export function settleTopStoriesObservations(input: {
  date: string;
  runId: string;
  projected: Observations;
  selectedFiles: readonly ReadLedgerFile<object>[];
  runFiles: readonly ReadLedgerFile<object>[];
}) {
  const previous = settle(input.selectedFiles, input.date, "selected")
    .filter((row): row is Observations["selected"][number] =>
      "position" in row && row.run_id === input.runId)
    .sort((left, right) => left.position - right.position);
  const run = settle(input.runFiles, input.date, "run")
    .find((row): row is NonNullable<Observations["run"]> =>
      !("position" in row) && row.run_id === input.runId);
  const sameSelected = previous.length > 0
    && isDeepStrictEqual(previous.map(comparable), input.projected.selected.map(comparable));
  const sameRun = run !== undefined && input.projected.run !== null
    && isDeepStrictEqual(comparable(run), comparable(input.projected.run));
  return { previous, run: run ?? null, sameSelected, sameRun };
}
