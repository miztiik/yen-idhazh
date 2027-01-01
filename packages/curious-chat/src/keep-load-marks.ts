/** What does this device remember about loading each ladder step on earlier visits? */
import { z } from "zod";
import type { LadderStep } from "./declare-chat-config";

export const LOAD_MARKS_KEY = "idhazh:chat-load-marks";
export const LOAD_MARKS_VERSION = "2026-12-26";
export const LOAD_MARKS_CHANGELOG = [{
  version: "2026-12-26",
  change: "Declare one mark per ladder step: its model, whether it is loading, loaded or ended the tab, "
    + "and the model commit downloaded.",
  why: "A load that kills the tab leaves no other trace, and a cached model is read without asking its host.",
}] as const;

const MarkSchema = z.strictObject({
  model: z.string(),
  // "loading" also covers answering: either one can end the tab.
  state: z.enum(["loading", "loaded", "tab_died"]),
  revision: z.string().regex(/^[0-9a-f]{40}$/).nullable(),
});
type Mark = z.infer<typeof MarkSchema>;
export const LoadMarksSchema = z.strictObject({
  version: z.literal(LOAD_MARKS_VERSION),
  steps: z.record(z.string(), MarkSchema),
});
export type LoadMarks = z.infer<typeof LoadMarksSchema>;
export type MarkStorage = Pick<Storage, "getItem" | "setItem">;

// A different model under the same step id starts clean.
const modelOf = (step: LadderStep) => `${step.repo}|${step.device}|${step.dtype}`;

/** An unreadable or older record is forgotten: it only spares this device a repeat crash. */
export function readLoadMarks(storage: MarkStorage): LoadMarks {
  try {
    const parsed = LoadMarksSchema.safeParse(JSON.parse(storage.getItem(LOAD_MARKS_KEY) ?? "null"));
    if (parsed.success) return parsed.data;
  } catch {
    // Storage that refuses to be read, or text that is not JSON.
  }
  return { version: LOAD_MARKS_VERSION, steps: {} };
}

function writeLoadMarks(storage: MarkStorage, marks: LoadMarks): void {
  try {
    storage.setItem(LOAD_MARKS_KEY, JSON.stringify(marks));
  } catch {
    // A full or blocked store only means this visit is not remembered.
  }
}

/** Steps whose load ended the tab: still marked loading, and no tab is loading them now. */
export function findCrashedSteps(
  storage: MarkStorage, ladder: readonly LadderStep[], loadingNow: ReadonlySet<string>,
): Set<string> {
  const marks = readLoadMarks(storage);
  const crashed = new Set<string>();
  for (const step of ladder) {
    const mark = marks.steps[step.id];
    if (mark?.model !== modelOf(step) || mark.state === "loaded") continue;
    if (mark.state === "loading" && loadingNow.has(step.id)) continue;
    marks.steps[step.id] = { ...mark, state: "tab_died" };
    crashed.add(step.id);
  }
  if (crashed.size > 0) writeLoadMarks(storage, marks);
  return crashed;
}

/**
 * Marks a step before it loads. `loaded` records success and returns the commit to report;
 * `undo` restores the earlier mark when the load fails or the reader leaves.
 */
export function markLoadStarted(storage: MarkStorage, step: LadderStep) {
  const put = (mark: Mark | undefined) => {
    const marks = readLoadMarks(storage);
    if (mark) marks.steps[step.id] = mark;
    else delete marks.steps[step.id];
    writeLoadMarks(storage, marks);
  };
  const earlier = readLoadMarks(storage).steps[step.id];
  const previous = earlier?.model === modelOf(step) ? earlier : undefined;
  put({ model: modelOf(step), state: "loading", revision: previous?.revision ?? null });
  return {
    loaded(revision: string | null): string | null {
      const kept = revision ?? previous?.revision ?? null;
      put({ model: modelOf(step), state: "loaded", revision: kept });
      return kept;
    },
    undo: () => put(previous),
  };
}

export function forgetLoadMarks(storage: MarkStorage): void {
  writeLoadMarks(storage, { version: LOAD_MARKS_VERSION, steps: {} });
}
