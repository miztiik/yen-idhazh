/** Which council runs passed every planted case they judged, so their tree verdicts may count? */

export type PlantedReading = { run_id: string; case_id: string; answer: string | null; answer_swapped: string | null };

/**
 * A run counts when it judged at least one planted case and every planted reading in it, both ways round, gave the
 * expected answer. A run that judged no planted case was never checked, so it does not count.
 */
export function listTrustedRuns(rows: readonly PlantedReading[], expected: ReadonlyMap<string, string>): Set<string> {
  const planted = new Map<string, boolean>();
  for (const row of rows) {
    const answer = expected.get(row.case_id);
    if (answer === undefined) continue;
    const passed = row.answer === answer && row.answer_swapped === answer;
    planted.set(row.run_id, (planted.get(row.run_id) ?? true) && passed);
  }
  return new Set([...planted].filter(([, passed]) => passed).map(([run]) => run));
}
