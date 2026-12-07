/** Summarize comparable timings separately from unsuccessful or missing outputs. */
import { collectPairs } from "./compare-batch";
import type { FrozenBatch, IssueCode, SlotReceipt } from "./declare-batch";
import { getModel } from "./load-settings";
import type { Settings } from "./load-settings";

const reasons: Record<IssueCode, string> = {
  "assets-unavailable": "Local runtime or model files were unavailable.",
  "worker-unavailable": "No verified result from this model worker.",
  "worker-failed": "The image worker did not complete the request.",
  deadline: "Image time limit reached.",
  "invalid-image": "The returned image could not be validated.",
  "editorial-hold": "Held for editorial review.",
  interrupted: "The run was interrupted.",
};

export const minutes = (ms: number | null) => ms === null ? "Not reported" : `${(ms / 60000).toFixed(2)} min`;
export const outcome = (slot: SlotReceipt) => slot.state === "generated" ? "Generated" : reasons[slot.reason];
export const lastPhase = (slot: SlotReceipt) => slot.progress === null ? "Not reported" :
  `${slot.progress.stage}${slot.progress.completed !== null && slot.progress.total !== null
    ? ` (${slot.progress.completed}/${slot.progress.total})` : ""}`;

export function runStats(batch: FrozenBatch, receipts: readonly SlotReceipt[], settings: Settings) {
  const ids = Object.keys(settings.models);
  const pairs = collectPairs(batch, receipts, ids);
  return ids.map(id => {
    const slots = pairs.flatMap(pair => pair.slots.filter(slot => slot.model === id));
    const finished = slots.filter(slot => slot.state === "generated");
    const times = finished.flatMap(slot => slot.elapsedMs === null ? [] : [slot.elapsedMs]).sort((a, b) => a - b);
    const median = times.length ? ((times[Math.floor((times.length - 1) / 2)] ?? 0) + (times[Math.floor(times.length / 2)] ?? 0)) / 2 : null;
    return {
      id, name: getModel(settings, id).name, planned: batch.requested, done: finished.length, median, slots,
      timedOut: slots.filter(slot => slot.state === "failed" && slot.reason === "deadline").length,
    };
  });
}

export function renderActionsSummary(batch: FrozenBatch, receipts: readonly SlotReceipt[], settings: Settings): string {
  const escapeCell = (value: string) => Bun.escapeHTML(value).replaceAll("|", "&#124;").replace(/[\r\n]/g, " ");
  const stats = runStats(batch, receipts, settings);
  const rows = stats.map((row, index) => (
    `| A${index + 1} | ${escapeCell(row.name)} | ${row.done}/${row.planned} | ${row.timedOut} | ${minutes(row.median)} |`
  ));
  const attempts = stats.flatMap(row => row.slots.map(slot => ({ slot, name: row.name })));
  return [
    "## Digest image review",
    "",
    ...(batch.tasks[0] ? [`Selected prompt: \`${batch.tasks[0].prompt?.profile ?? "none"}\`. Canvas: ${settings.limits.width} x ${settings.limits.height} px.`, ""] : []),
    "Elapsed time is from submission to a validated image or failure; model startup is separate. Medians exclude failures.",
    "",
    "**Table A. Model results**",
    "",
    "| ID | Model | Images | Timeouts | Median completed image |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
    "",
    ...(attempts.length ? [
      "**Table B. Attempts**",
      "",
      "| ID | Model | Image | Result | Elapsed | Last phase |",
      "| --- | --- | --- | --- | --- | --- |",
      ...attempts.map(({ slot, name }, index) => (
        `| B${index + 1} | ${escapeCell(name)} | ${slot.ordinal} | ${outcome(slot)} | ${minutes(slot.elapsedMs)} | ${lastPhase(slot)} |`
      )),
      "",
    ] : []),
  ].join("\n");
}
