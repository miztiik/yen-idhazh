/** What do the shard route and the owner's ending do to one checkout, for the Python parity test to compare with the Python publisher's? */
import { readFile } from "node:fs/promises";
import { createRootContext } from "@idhazh/common-contracts";
import { z } from "zod";
import { annotateGardenerEvent } from "../src/annotate-gardener-event";
import { createRunGardenerShardRoute } from "../src/answer-run-gardener-shard";
import { RunGardenerShardResultSchema } from "../src/declare-run-gardener-shard";
import { finishGardenerShard } from "../src/finish-gardener-shard";
import { readGardenerEventLine } from "../src/read-gardener-event";
import { buildRunTasksStartup } from "./build-gardener-service";
import { pinClock, WAKE_DAY } from "./build-shard-garden";

// Run by backend/tests/gardener/test_shard_owner_typescript_parity.py, and deleted with it when the Python publisher is.
// The checkout holds its own config; the route reads it from there, as the child process of a wake does.
const Request = z.strictObject({ root: z.string(), revision: z.string(), run_id: z.string(), summary: z.string() });
const request = Request.parse(JSON.parse(await Bun.stdin.text()));

const events: string[] = [];
const route = createRunGardenerShardRoute({ env: {}, writeEvent: line => events.push(line), clock: pinClock() });
const startup = buildRunTasksStartup({
  revision: request.revision, today: WAKE_DAY, run_id: request.run_id,
  run: { run_id: "18012345678", attempt: 1, started_at: `${WAKE_DAY}T00:40:00.000Z`, context: createRootContext() },
});
const reply = RunGardenerShardResultSchema.parse(await route.answer(
  { shard: 0, dispatch: { event: "schedule", telemetry_proof: false, force: false } },
  { root: request.root, startup, signal: new AbortController().signal, holdOpen: () => {} },
));

// Every line the owner prints, in order: each task event with the commands beside it, then the shard's own ending.
const printed: string[] = events.flatMap(line => {
  const read = readGardenerEventLine(line);
  const commands = read.kind === "event" ? annotateGardenerEvent(read.event) : { before: [], after: [] };
  return [...commands.before, line, ...commands.after];
});
const exit_code = await finishGardenerShard(reply, {
  wake: { run_id: request.run_id, attempt: 1 }, context: startup.run.context, annotate: true, summaryPath: request.summary,
  write: line => printed.push(...line.split("\n")),
});
process.stdout.write(JSON.stringify({ exit_code, reply, lines: printed, summary: await readFile(request.summary, "utf8") }));
