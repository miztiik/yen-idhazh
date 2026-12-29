/** Which pairs of events did the judge say tell one happening, when asked about a proposed merge? */
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { loadQualitySettings } from "./declare-quality-settings";
import { listAnsweredCases, readTreeHistory, resolveVerdicts, type AnsweredCase } from "./read-judged-cases";

export function listConfirmedMerges(answered: readonly AnsweredCase[]): [string, string][] {
  return answered.flatMap(({ row, judged }): [string, string][] => {
    if (judged.revision !== "proposal" || !judged.agreed || judged.answer !== "YES") return [];
    const [first, second] = row.subject_ids.map(subject => subject.event_id);
    return first && second ? [[first, second]] : [];
  });
}

/** From trusted answers of the days the judged scores read; none when judging is off, so no events merge. */
export async function readConfirmedMerges(root: string, today: string): Promise<[string, string][]> {
  const { judged } = await loadQualitySettings(root);
  if (judged === null) return [];
  try {
    const { cases, verdicts } = await readTreeHistory(root, today, judged.lookback_days);
    return listConfirmedMerges(listAnsweredCases(cases, resolveVerdicts(cases, verdicts), "live"));
  } catch (error) {
    // The run goes on without merges, which only these answers allow.
    writeLogLine(`::warning title=Event merges::The judged answers were not read (${
      error instanceof Error ? error.name : "unknown"})`);
    return [];
  }
}
