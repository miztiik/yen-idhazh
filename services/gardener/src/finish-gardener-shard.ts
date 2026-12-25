/** How does a shard that answered end its job: its last event, its summary page, its closing line and its exit status? */
import { appendFile } from "node:fs/promises";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { annotateGardenerEvent } from "./annotate-gardener-event";
import { createShardClosingLine } from "./create-shard-closing-line";
import { createShardPublishedData } from "./create-shard-published-data";
import type { ShardWake } from "./create-shard-published-data";
import type { RunGardenerShardResult } from "./declare-run-gardener-shard";
import { exitCodeOf } from "./declare-shard-exit";
import { readGardenerEventLine } from "./read-gardener-event";
import { renderShardSummary } from "./render-shard-summary";
import { writeGardenerEvent } from "./write-gardener-event";

export type ShardEnding = Readonly<{
  wake: ShardWake;
  // The operation the owner's own events belong to: the run's root context.
  context: OperationMetadata;
  // Whether the runner reads workflow commands from the lines written, which is true on GitHub Actions.
  annotate: boolean;
  // The file the runner shows as the job's summary page, or null when it names none.
  summaryPath: string | null;
  // Takes one line without its line break. The default writes it to the process's standard error.
  write?: (line: string) => void;
}>;

// A write error is told by the closed word of its system code, or `Error` for one that has none: never its message,
// which names a path.
function nameWriteError(error: unknown): string {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  return /^[A-Z][A-Z0-9_]*$/.test(code) ? code : "Error";
}

/**
 * Say how a shard ended and return the exit status it earned. The shard's last event goes first, with the workflow
 * commands beside it on a runner; then its summary is added to the job's page, and a page that will not take it
 * costs the summary and never the exit status, because the record has landed or not by then; then a shard that stopped
 * short ends with its one closing line.
 */
export async function finishGardenerShard(reply: RunGardenerShardResult, ending: ShardEnding): Promise<number> {
  const write = ending.write ?? writeLogLine;
  let written = "";
  writeGardenerEvent("ShardPublished", createShardPublishedData(reply, ending.wake), { context: ending.context, write: line => { written = line; } });
  const read = readGardenerEventLine(written);
  if (read.kind !== "event" || read.event.type !== "gardener_shard_published") throw new Error("The shard's last event does not read back");
  const commands = ending.annotate ? annotateGardenerEvent(read.event) : { before: [], after: [] };
  const shown = ending.write === undefined ? recordEventLine(read.event, written) : written;
  write([...commands.before, shown, ...commands.after].join("\n"));
  if (ending.summaryPath !== null) {
    try {
      await appendFile(ending.summaryPath, renderShardSummary(read.event.data, reply.finished), { encoding: "utf8" });
    } catch (error) {
      write(`shard ${reply.shard}: its job summary could not be written (${nameWriteError(error)})`);
    }
  }
  const closing = createShardClosingLine(reply);
  if (closing !== null) write(closing);
  return exitCodeOf(reply);
}
