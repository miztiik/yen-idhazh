/** How often did the judge find the odd one out among each set of a topic's events? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadQualitySettings } from "./declare-quality-settings";
import type { IntruderResult } from "./declare-tree-stage-contracts";
import { listAnsweredCases, readTreeHistory, resolveVerdicts, type AnsweredCase } from "./read-judged-cases";

/** A reading counts as found only when it names the odd one out. */
export function listIntruderResults(answered: readonly AnsweredCase[]): IntruderResult[] {
  return answered.flatMap(({ row, judged }) => {
    if (row.task !== "odd_event") return [];
    const members = row.subject_ids.filter(subject => subject.role === "member" && subject.event_id !== null)
      .map(subject => subject.event_id!);
    const intruder = judged.subjects.find(subject => subject.role === "intruder")?.story_key;
    if (members.length === 0 || intruder === undefined) return [];
    const found = [judged.answer, judged.answer_swapped].filter(answer => answer === intruder).length;
    return [{ member_event_ids: members, readings: 2, found }];
  });
}

/** Trusted answers to the live topic questions of the days the judged scores read; none when judging is off. */
export async function readIntruderResults(root: string, today: string): Promise<IntruderResult[]> {
  const { judged } = await loadQualitySettings(root);
  if (judged === null) return [];
  try {
    const { cases, verdicts } = await readTreeHistory(root, today, judged.lookback_days);
    return listIntruderResults(listAnsweredCases(cases, resolveVerdicts(cases, verdicts), "live"));
  } catch (error) {
    // The run goes on without topic splits, which the answers only gate.
    writeLogLine(`::warning title=Topic splits::The judged answers were not read (${
      error instanceof Error ? error.name : "unknown"})`);
    return [];
  }
}
