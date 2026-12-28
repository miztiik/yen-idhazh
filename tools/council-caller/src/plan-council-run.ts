/** Dispatch local Council planning, preparation, fanout and shard verification. */
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { CouncilDateSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { buildCouncilMatrix } from "./build-council-matrix";
import { councilInvocation, encodeCouncilSelection, identifyCouncilRun, readCouncilSelection, selectedDates } from "./council-invocation";
import { PLANNER_EVENTS } from "./council-preparation-files";
import { loadCouncilCell, readCouncilCell } from "./load-council-cell";
import { prepareCouncilWork } from "./prepare-council-work";
import { readCouncilRoster } from "./read-council-roster";
import { recordSelectionFailures } from "./record-council-preparation";
import { selectCouncilWork } from "./select-council-work";
import { publishCouncilSelection } from "./verify-council-selection";
import { verifyCouncilWork, verifyEventFile } from "./verify-council-work";
import { councilEvents, councilExit, errorName } from "./write-council-events";
import type { CouncilLocalExit } from "./write-council-events";

const Program = z.enum(["run-identity", "night-plan", "prepare", "matrix", "verify-work"]);
type Output = Record<string, string | undefined>;

export async function runCouncilPlanning(input: {
  root: string; env: NodeJS.ProcessEnv; program: z.infer<typeof Program>;
  signal: AbortSignal; tonight?: string; date?: string;
  observe?: NonNullable<Parameters<typeof selectCouncilWork>[0]["observe"]>;
}) {
  const { root, env, program, signal } = input;
  const configRoot = join(root, "config");
  let emit = councilEvents(root, undefined);
  let started = false;
  let code: CouncilLocalExit = 0;
  let output: Output = {};
  try {
    const expected = program === "run-identity" ? undefined
      : program === "verify-work" ? verifyEventFile(readCouncilCell(env)) : PLANNER_EVENTS;
    if (env.COUNCIL_EVENT_FILE !== undefined && env.COUNCIL_EVENT_FILE !== expected) {
      throw new Error("Council event path is outside this program's slot");
    }
    emit = councilEvents(root, env.COUNCIL_EVENT_FILE);
    signal.throwIfAborted();
    switch (program) {
      case "run-identity": {
        const run_id = identifyCouncilRun(env.GITHUB_RUN_ID);
        await emit({ event: "run-identified", run_id });
        output = { run_id };
        break;
      }
      case "night-plan": {
        const mode = z.enum(["schedule", "workflow_dispatch"]).parse(env.EVENT_NAME) === "schedule" ? "scheduled" : "manual";
        const { selection, failures } = await selectCouncilWork({
          root, configRoot, signal, invocation: councilInvocation(env), roster: await readCouncilRoster(configRoot), mode,
          ...(env.DISPATCH_DATE === undefined ? {} : { requestedDate: env.DISPATCH_DATE }),
          ...(env.DISPATCH_JUDGES === undefined ? {} : { requestedJudges: env.DISPATCH_JUDGES }),
          ...(input.tonight === undefined ? {} : { tonight: input.tonight }),
          ...(input.observe === undefined ? {} : { observe: input.observe }),
        });
        await publishCouncilSelection(root, selection);
        await recordSelectionFailures({ root, emit, selection, failures, signal });
        const dates = selectedDates(selection);
        if (!dates.length) dates.push(selection.anchor_date);
        await emit({ event: "night-planned", dates, judges: selection.judges.length });
        output = { date: selection.anchor_date, dates: JSON.stringify(dates), selection: encodeCouncilSelection(selection) };
        break;
      }
      case "prepare": {
        code = await prepareCouncilWork({
          root, configRoot, env, signal, emit, selection: readCouncilSelection(env, councilInvocation(env)),
          ...(input.date === undefined ? {} : { date: CouncilDateSchema.parse(input.date) }), started: () => { started = true; },
        });
        output = { preparation_finished: "true" };
        break;
      }
      case "matrix":
        output = await buildCouncilMatrix({ root, configRoot, selection: readCouncilSelection(env, councilInvocation(env)), emit });
        break;
      case "verify-work":
        output = await verifyCouncilWork({ root, admitted: await loadCouncilCell(root, env), signal });
        break;
    }
    signal.throwIfAborted();
  } catch (error) {
    output = {};
    code = started ? 1 : 2;
    await emit({ event: "diagnostic", kind: code === 2 ? "refusal" : "exception", error: errorName(error) }, "error");
  }
  await emit({ event: "program-finished", program, code, ...councilExit[code] }, code === 0 ? "info" : "error");
  return { code, output };
}

if (import.meta.main) {
  const cancellation = new AbortController();
  const stop = () => cancellation.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const [verb, ...args] = Bun.argv.slice(2);
    const program = Program.parse(verb);
    const { values } = parseArgs({
      args, strict: true, options: { tonight: { type: "string" }, date: { type: "string" } },
    });
    if ((values.tonight !== undefined && program !== "night-plan") || (values.date !== undefined && program !== "prepare")) {
      throw new Error("Council date option is not valid for this program");
    }
    const { code, output } = await runCouncilPlanning({
      root: resolve("."), env: process.env, program, signal: cancellation.signal, ...values,
    });
    for (const [key, value] of Object.entries(output)) if (value !== undefined) process.stdout.write(`${key}=${value}\n`);
    process.exitCode = code;
  } catch (error) {
    writeEventLine({ event: "council_local_command_failed", error: errorName(error) });
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
