/**
 * What did one shard do, as the Markdown its job's summary page shows?
 *
 * Top to bottom: one heading, the lede (what the exit code means, which tasks a code defect stopped, which need
 * manual action and which were deferred, then the exit code); where the record went or why nothing landed; what
 * the tasks downloaded against their budget, when something measured it; one row a task; what each word in that
 * table means and what happens next; and what the tasks handled without stopping.
 *
 * It holds no text the Gardener read: closed words, counts, periods, member ids, paths it named, an exception's
 * type and its code place, and sentences from tables in code. Every sentence is escaped for Markdown, so `<task>`
 * in one shows as written. A name a person types is code, a word being defined is italic, and only `failed` is bold.
 * It is rendered from the shard's own last event and the finished tasks' summaries, so it cannot say what the log does not.
 */
import type { GardenerEventData } from "@idhazh/common-contracts";
import type { TaskSummary } from "./declare-run-gardener-shard";
import { RECOVERY_NOTES, nextStepOf } from "./declare-task-next-steps";
import { formatOneDecimal } from "./format-one-decimal";
import { BYTES_PER_MEGABYTE } from "./read-download-budget";

type Published = GardenerEventData<"ShardPublished">;
type Periods = NonNullable<TaskSummary["periods"]>;
// One thing a pass did: each verb's two forms, how many, and the noun in each number.
type Counted = readonly [base: string, past: string, count: number, one: string, many: string];

const BYTES_PER_KILOBYTE = 1024;

// What one member of what a task takes is called: a file, unless the task takes from one of GitHub's collections.
const COLLECTION_NOUNS = {
  "workflow-runs": "run", "workflow-artifacts": "artifact", "leftover-workflow-runs": "run",
} as const satisfies Record<NonNullable<TaskSummary["collection"]>, string>;

// Each character Markdown would read as markup, and what shows it as written.
const MARKDOWN: Readonly<Record<string, string>> = {
  "&": "&amp;", "<": "&lt;", ">": "&gt;", "\\": "\\\\", "`": "\\`", "*": "\\*", "_": "\\_", "[": "\\[", "]": "\\]", "|": "\\|",
};

// A name a person types, as code. Every such name's grammar holds no backtick.
const code = (text: string): string => `\`${text}\``;
const escaped = (text: string): string => text.replace(/[&<>\\`*_[\]|]/g, character => MARKDOWN[character] ?? character);
const names = (tasks: readonly string[]): string => tasks.map(code).join(", ");
const count = (amount: number, one: string, many: string = `${one}s`): string => `${amount} ${amount === 1 ? one : many}`;

function size(bytes: number): string {
  if (bytes < BYTES_PER_KILOBYTE) return count(bytes, "byte");
  return bytes < BYTES_PER_MEGABYTE ? `${formatOneDecimal(bytes, BYTES_PER_KILOBYTE)} KB` : `${formatOneDecimal(bytes, BYTES_PER_MEGABYTE)} MB`;
}

function thrown(published: Published): string {
  return `${code(published.error ?? "")}${published.where === null ? "" : ` at ${code(published.where)}`}`;
}

function lede(published: Published, finished: readonly TaskSummary[]): string {
  let said = escaped(published.means.slice(0, 1).toUpperCase() + published.means.slice(1));
  const manual = finished.filter(each => each.outcome === "failed" && each.fault === "manual-action").map(each => each.task);
  const defects = published.failed_tasks.filter(task => !manual.includes(task));
  if (defects.length > 0) said += `; a code defect stopped ${names(defects)}`;
  if (manual.length > 0) said += `; manual action is required for ${names(manual)}`;
  const deferred = finished.filter(each => each.outcome === "deferred").map(each => each.task);
  if (deferred.length > 0) said += `; deferred: ${names(deferred)}`;
  return `### ${said} (exit ${published.exit_code})`;
}

function whyNothingLanded(published: Published, finished: readonly TaskSummary[], record: string): string {
  if (published.stopped_because === "listing-failed") {
    return `No task ran and nothing landed: the shard could not list the files its tasks work on (${thrown(published)}). The next wake tries again.`;
  }
  if (published.stopped_because === "crashed") {
    return `The shard crashed on ${thrown(published)}. This summary cannot say what ran or what landed; the log holds the rest.`;
  }
  if (record !== "") return `The tasks ran, but nothing landed, not even the record (${record}). The log says which check refused it.`;
  if (finished.length > 0) return "The tasks ran, but the shard wrote no record and nothing landed. The log says which check refused it.";
  return "The shard stopped before its first task, so no task ran and nothing landed. The log says why.";
}

function whereItWent(published: Published, finished: readonly TaskSummary[]): string {
  const record = published.record === null ? "" : code(published.record);
  const tries = published.push_tries;
  switch (published.landing) {
    case "landed":
      return `The shard's changes and its record landed on main on try ${published.push_try} of up to ${tries}: ${record}.`;
    case "already-on-main":
      return `A previous try in this job had already landed the shard's changes and its record: ${record}.`;
    case "stale": {
      const [first = ""] = published.stale_paths;
      const others = Math.max(published.stale_count, published.stale_paths.length) - 1;
      const more = others > 0 ? ` and ${others} more of the shard's files` : "";
      return `Nothing landed, not even the record (stale): main changed ${code(first)}${more} after the commit the shard ran on. The next wake does the work again.`;
    }
    case "lost":
      return `Nothing landed (lost): all ${tries} tries failed, and main changed during the last one, so other writers were landing first. The next wake does the work again.`;
    case "refused":
      return `Nothing landed (refused): main did not change during try ${published.push_try} of ${tries}, so no other writer beat that push, and main refused it. The next wake tries again.`;
    case null:
      return whyNothingLanded(published, finished, record);
  }
}

function downloads(published: Published): string[] {
  if (published.downloaded_bytes === null) return [];
  const downloaded = formatOneDecimal(published.downloaded_bytes, BYTES_PER_MEGABYTE);
  const budget = published.max_downloaded_mb;
  if (!published.over_budget) return [`The tasks downloaded ${downloaded} MB of their ${budget} MB budget (\`max_downloaded_mb\`).`];
  const over = formatOneDecimal(BigInt(published.downloaded_bytes) - BigInt(budget) * BigInt(BYTES_PER_MEGABYTE), BYTES_PER_MEGABYTE);
  return [
    `The tasks downloaded ${downloaded} MB, ${over} MB over the shard's ${budget} MB budget (\`max_downloaded_mb\`). A task did not fit its work to the budget: a code defect that repeats at every wake until a person fixes it. The log names the heaviest folders.`,
  ];
}

// A compaction's work, period by period. Expired years lead, because no later wake can undo them.
function periodsWork(periods: Periods): Counted[] {
  return [
    ["delete", "deleted", periods.years_expired, "expired year", "expired years"],
    ["pack", "packed", periods.days_packed, "day", "days"],
    ["re-pack", "re-packed", periods.days_retaken, "day", "days"],
    ["close", "closed", periods.months_closed, "month", "months"],
    ["pack", "packed", periods.years_packed, "year", "years"],
    ["record", "recorded", periods.empty_periods, "empty period", "empty periods"],
    ["record", "recorded", periods.lost_days, "lost day", "lost days"],
    ["set aside", "set aside", periods.set_aside_paths, "unreadable file", "unreadable files"],
  ];
}

// What the pass did, each part with its count, the first one after `would` on a dry run.
function work(each: TaskSummary): string[] {
  const live = !each.dry_run;
  const noun = each.collection === null ? "file" : COLLECTION_NOUNS[each.collection];
  const counted: readonly Counted[] = each.periods === null
    ? [["delete", "deleted", each.taken_count, noun, `${noun}s`], ["write", "wrote", each.written_count, "file", "files"]]
    : periodsWork(each.periods);
  const parts = counted.filter(([, , amount]) => amount > 0).map(([base, past, amount, one, many]) => `${live ? past : base} ${count(amount, one, many)}`);
  if (each.periods === null && each.bytes_freed > 0) parts.push(`${live ? "freed" : "free"} ${size(each.bytes_freed)}`);
  if (parts.length > 0 && !live && parts[0] !== undefined) parts[0] = `would ${parts[0]}`;
  return parts;
}

// The old months and raw days a compaction found past its keep line: its record lists them whether its monthly
// window deleted them or only reported them.
function found(periods: Periods): string[] {
  const named = ([[periods.months_dropped, "old month", "old months"], [periods.raw_days_dropped, "old raw day", "old raw days"]] as const)
    .filter(([listed]) => listed > 0).map(([listed, one, many]) => count(listed, one, many));
  return named.length > 0 ? [`found ${named.join(" and ")} past the keep line`] : [];
}

// What stopped a failed or deferred task and what it worked on; null with nothing to say.
function stopOf(each: TaskSummary): string | null {
  if (each.outcome !== "failed" && each.outcome !== "deferred") return null;
  let said = "";
  if (each.error !== null) said += ` by ${code(each.error)}${each.where === null ? "" : ` at ${code(each.where)}`}`;
  if (each.resume_from !== null) said += ` while it worked on ${escaped(each.resume_from)}`;
  return said === "" ? null : `stopped${said}`;
}

function did(each: TaskSummary): string {
  const said = [work(each).join(", "), (each.periods === null ? [] : found(each.periods)).join(", ")].filter(part => part !== "").join("; ");
  const stop = stopOf(each);
  if (said === "") return stop ?? "nothing";
  return stop === null ? said : `${said}, then ${stop}`;
}

function ended(each: TaskSummary): string {
  const word = each.outcome === "failed" ? `**${each.outcome}**` : each.outcome;
  return each.fault === null ? word : `${word} (${each.fault})`;
}

function table(finished: readonly TaskSummary[]): string[] {
  if (finished.length === 0) return [];
  return [["| Task | How it ended | What it did |", "| --- | --- | --- |", ...finished.map(each => `| ${code(each.task)} | ${ended(each)} | ${did(each)} |`)].join("\n")];
}

// Each word the table shows once, with what it means and what happens next. The word that chose a task's sentence
// is its fault when one stopped it, and its outcome otherwise.
function words(finished: readonly TaskSummary[]): string[] {
  const meant = new Map<string, string>();
  for (const each of finished) {
    const word = each.fault ?? each.outcome;
    if (!meant.has(word)) meant.set(word, nextStepOf(each.outcome, each.fault));
  }
  if (meant.size === 0) return [];
  return ["What the words mean, and what happens next:", [...meant].map(([word, sentence]) => `- *${word}*: ${escaped(sentence)}`).join("\n")];
}

// What each task handled without stopping: one line a task and note, the first subject it named.
function handled(finished: readonly TaskSummary[]): string[] {
  const lines = finished.flatMap(each => each.recovered.map(({ note, first_subject, count: named }) =>
    `- ${code(each.task)}, ${escaped(first_subject)}${named > 1 ? ` and ${named - 1} more` : ""}: ${escaped(RECOVERY_NOTES[note])} (${note})`));
  return lines.length === 0 ? [] : ["Handled without stopping:", lines.join("\n")];
}

/** The whole summary of one shard, as Markdown ending in a line break. */
export function renderShardSummary(published: Published, finished: readonly TaskSummary[]): string {
  return `${[
    lede(published, finished), whereItWent(published, finished), ...downloads(published), ...table(finished), ...words(finished), ...handled(finished),
  ].join("\n\n")}\n`;
}
