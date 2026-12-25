/** Which workflow commands does GitHub read beside a Gardener event, and how is each escaped? */
import { escapeWorkflowData, escapeWorkflowProperty } from "@idhazh/common-contracts";
import type { GardenerCloudEvent } from "@idhazh/common-contracts";

// GitHub's runner reads a workflow command from any line of a step's output that starts with `::`. The
// commands go around an event's own line, so each lands exactly where its event does:
//
// - `::group::<task> (<kind>)` before `gardener_task_planned`, so every line a task logs folds into one group;
// - `::endgroup::` after `gardener_task_finished`, and then, for a task that failed, one `::error`. It comes after
//   the group, so it shows while the group is folded, and GitHub also lists it on the run's page;
// - `::warning` after `gardener_shard_published` when nothing landed because main moved on: stale or lost.
//
// Every value is escaped the way GitHub's toolkit escapes it, so nothing inside one can end its line and start a
// command of its own. No command holds an exception's text: an error line says the fault word, the member the
// task worked on, the exception's type and code place, and the event's own `next`.
export type WorkflowCommands = Readonly<{ before: readonly string[]; after: readonly string[] }>;

const END_GROUP = "::endgroup::";
const NO_COMMANDS: WorkflowCommands = { before: [], after: [] };

type FinishedData = Extract<GardenerCloudEvent, { type: "gardener_task_finished" }>["data"];
type PublishedData = Extract<GardenerCloudEvent, { type: "gardener_shard_published" }>["data"];

// The one error a failed task adds: its fault, what it worked on, where, and what happens next. A live run
// always names the fault; a finished task with none says `failed`.
function errorLine(finished: FinishedData): string {
  let said = finished.fault ?? finished.outcome;
  if (finished.resume_from !== null) said += ` while it worked on ${finished.resume_from}`;
  if (finished.error !== null) said += ` (${finished.error}${finished.where === null ? "" : ` at ${finished.where}`})`;
  return `::error title=${escapeWorkflowProperty(finished.task)}::${escapeWorkflowData(`${said}: ${finished.next}`)}`;
}

// The warning a shard adds when nothing landed because main moved on. A shard that counts its stale paths names
// the first of them and says how many there were; one that does not count lists every path it changed.
function warningLine(published: PublishedData): string {
  const [first = ""] = published.stale_paths;
  const count = Math.max(published.stale_count, published.stale_paths.length);
  const said = published.landing === "stale"
    ? `stale - main changed ${first}${count > 1 ? ` and ${count - 1} more` : ""} after the commit this shard ran on, so nothing landed. The next wake does the work again`
    : `lost - all ${published.push_tries} tries failed, and main changed during the last one, so other writers were landing first. Nothing landed; the next wake does the work again`;
  return `::warning title=${escapeWorkflowProperty(`shard ${published.shard}`)}::${escapeWorkflowData(said)}`;
}

/** The command lines GitHub reads just before an event's line, and just after it. */
export function annotateGardenerEvent(event: GardenerCloudEvent): WorkflowCommands {
  switch (event.type) {
    case "gardener_task_planned":
      return { before: [`::group::${escapeWorkflowData(`${event.data.task} (${event.data.kind})`)}`], after: [] };
    case "gardener_task_finished":
      return { before: [], after: event.data.outcome === "failed" ? [END_GROUP, errorLine(event.data)] : [END_GROUP] };
    case "gardener_shard_published":
      return event.data.landing === "stale" || event.data.landing === "lost"
        ? { before: [], after: [warningLine(event.data)] }
        : NO_COMMANDS;
    default:
      return NO_COMMANDS;
  }
}
