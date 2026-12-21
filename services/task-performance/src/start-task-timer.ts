/** Measure elapsed task time independently of host sampling and persistence. */
export function startTaskTimer() {
  const started = performance.now();
  const utc = (instant: number) => new Date(performance.timeOrigin + instant).toISOString();
  return () => {
    const finished = performance.now();
    return { started_at: utc(started), finished_at: utc(finished), elapsed_ms: finished - started };
  };
}
