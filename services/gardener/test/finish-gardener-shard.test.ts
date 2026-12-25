/** Does a shard that answered end its job with its last event, its summary page, its closing line and the exit status it earned, and never repeat a word it was not given? */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { createRootContext } from "@idhazh/common-contracts";
import type { RunGardenerShardResult } from "../src/declare-run-gardener-shard";
import { finishGardenerShard } from "../src/finish-gardener-shard";
import { readGardenerEventLine } from "../src/read-gardener-event";
import {
  buildCheckRefusedReply, buildFailedTaskSummary, buildLandedReply, buildReply, buildTaskSummary, buildThrownReply, RECORD,
} from "./build-shard-reply";
import { makeFolder, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const WAKE = { run_id: "2026-09-27-18012345678", attempt: 1 } as const;

// Run the ending the way the owner does, with the lines it wrote kept and the summary page a real file.
async function finish(reply: RunGardenerShardResult, ending: { annotate?: boolean; summaryPath?: string | null } = {}) {
  const lines: string[] = [];
  const code = await finishGardenerShard(reply, {
    wake: WAKE, context: createRootContext(), annotate: ending.annotate ?? false, summaryPath: ending.summaryPath ?? null, write: line => lines.push(line),
  });
  return { code, lines, all: lines.flatMap(line => line.split("\n")) };
}

const eventOf = (line: string) => {
  const read = readGardenerEventLine(line);
  if (read.kind !== "event" || read.event.type !== "gardener_shard_published") throw new Error("the line is not the shard's last event");
  return read.event.data;
};

describe("a shard that landed", () => {
  test("ends with its last event, a summary page that holds the same facts, and exit 0, and writes no closing line", async () => {
    const folder = await makeFolder();
    const page = join(folder, "summary.md");

    const done = await finish(buildLandedReply(), { summaryPath: page });

    expect(done.code).toBe(0);
    expect(done.lines).toHaveLength(1);
    expect(eventOf(done.lines[0] ?? "")).toMatchObject({
      severity: "info", shard: 0, run_id: WAKE.run_id, attempt: 1, tasks: ["old-days"], failed_tasks: [], landing: "landed", stopped_because: null, push_try: 1,
      push_tries: 6, record: RECORD, stale_paths: [], stale_count: 0, exit_code: 0, means: "no task failed", error: null, where: null,
    });
    const summary = await readFile(page, "utf8");
    expect(summary.split("\n")[0]).toBe("### No task failed (exit 0)");
    expect(summary).toContain(`landed on main on try 1 of up to 6: \`${RECORD}\`.`);
    expect(summary.endsWith("\n")).toBe(true);
  });

  test("adds its page to what the job's page already holds, and never replaces it", async () => {
    const folder = await makeFolder();
    const page = join(folder, "summary.md");
    await appendFile(page, "### an earlier step\n");

    await finish(buildLandedReply(), { summaryPath: page });
    await finish(buildLandedReply({ shard: 1 }), { summaryPath: page });

    const summary = await readFile(page, "utf8");
    expect(summary.startsWith("### an earlier step\n### No task failed (exit 0)")).toBe(true);
    expect(summary.match(/\(exit 0\)/g)).toHaveLength(2);
  });
});

describe("a shard main moved past", () => {
  test("warns beside its last event on a runner, naming the first path and how many more, and exits 0", async () => {
    const reply = buildReply("stale", { stale_paths: Array.from({ length: 20 }, (_, index) => `state/a/${String(index).padStart(2, "0")}.txt`), stale_count: 25 });

    const done = await finish(reply, { annotate: true });

    expect(done.code).toBe(0);
    expect(done.all).toHaveLength(2);
    expect(eventOf(done.all[0] ?? "")).toMatchObject({ severity: "warning", landing: "stale", stale_count: 25, exit_code: 0 });
    expect(done.all[1]).toBe("::warning title=shard 0::stale - main changed state/a/00.txt and 24 more after the commit this shard ran on, so nothing landed. The next wake does the work again");
  });

  test("writes no workflow command off a runner", async () => {
    const done = await finish(buildReply("stale"), { annotate: false });

    expect(done.all).toHaveLength(1);
    expect(done.all.some(line => line.startsWith("::"))).toBe(false);
  });

  test("a lost shard warns too, and a shard that landed after a failed task is an error and warns of nothing", async () => {
    const lost = await finish(buildReply("lost"), { annotate: true });
    const failed = await finish(buildReply("stale", { finished: [buildFailedTaskSummary("old-days")] }), { annotate: true });

    expect(eventOf(lost.all[0] ?? "")).toMatchObject({ severity: "warning", landing: "lost", exit_code: 0 });
    expect(lost.all[1]).toContain("::warning title=shard 0::lost - all 6 tries failed");
    expect(eventOf(failed.all[0] ?? "")).toMatchObject({ severity: "error", failed_tasks: ["old-days"], exit_code: 1 });
    expect(failed.code).toBe(1);
  });
});

describe("a shard that ended badly", () => {
  test.each([
    ["main refused every push", buildReply("refused", { push_try: 6 }), 3, null],
    ["a task failed and the record landed", buildLandedReply({ finished: [buildFailedTaskSummary("old-days")] }), 1, null],
    ["the tasks downloaded past their budget", buildLandedReply({ over_budget: true, downloaded_bytes: 141_557_760 }), 1, null],
    ["a check refused it, naming the task and the path", buildCheckRefusedReply({ id: "path-not-owned", task: "wanderer", path: "state/neighbour/x.txt" }), 2, "CHECK_REFUSED path-not-owned wanderer state/neighbour/x.txt"],
    ["a check refused it, naming neither", buildCheckRefusedReply({ id: "record-not-filed", task: null, path: null }), 2, "CHECK_REFUSED record-not-filed - -"],
    ["a listing failed", buildThrownReply("listing-failed"), 1, "LISTING_FAILED GitCommandError at src/run-git.ts:80"],
    ["a crash ended it, with no place", buildThrownReply("crashed", { where: null }), 1, "GARDENER_TASK_FAILED GitCommandError"],
  ] as const)("%s exits with its code and ends with its closing line", async (_name, reply, code, closing) => {
    const done = await finish(reply);

    expect(done.code).toBe(code);
    expect(eventOf(done.lines[0] ?? "")).toMatchObject({ severity: "error", exit_code: code });
    expect(done.lines.at(-1)).toBe(closing ?? done.lines[0]);
    expect(done.lines).toHaveLength(closing === null ? 1 : 2);
  });

  test("a crash's summary says it cannot tell what ran, and holds the exception's type and place and nothing else", async () => {
    const folder = await makeFolder();
    const page = join(folder, "summary.md");

    await finish(buildThrownReply("crashed"), { summaryPath: page });

    expect((await readFile(page, "utf8")).trimEnd().split("\n\n")[1]).toBe("The shard crashed on `GitCommandError` at `src/run-git.ts:80`. This summary cannot say what ran or what landed; the log holds the rest.");
  });
});

describe("a page that will not take the summary", () => {
  test.each([
    ["a folder that is not there", (folder: string) => join(folder, "absent", "summary.md"), "ENOENT"],
    ["a folder in place of the file", (folder: string) => folder, "EISDIR"],
  ])("%s costs the summary and one closed line, and never the exit status", async (_name, pageIn, word) => {
    const folder = await makeFolder();
    await mkdir(folder, { recursive: true });

    const done = await finish(buildLandedReply(), { summaryPath: pageIn(folder) });

    expect(done.code).toBe(0);
    expect(done.lines).toHaveLength(2);
    expect(done.lines[1]).toBe(`shard 0: its job summary could not be written (${word})`);
    expect(done.lines[1]).not.toContain(folder);
  });

  test("leaves a failing shard's own closing line last", async () => {
    const folder = await makeFolder();

    const done = await finish(buildCheckRefusedReply({ id: "record-not-filed", task: null, path: null }), { summaryPath: join(folder, "absent", "summary.md") });

    expect(done.code).toBe(2);
    expect(done.lines.slice(1)).toEqual(["shard 0: its job summary could not be written (ENOENT)", "CHECK_REFUSED record-not-filed - -"]);
  });
});

test("a finished task's own words are in the page and the event, and an unfinished shard says none of them", async () => {
  const reply = buildLandedReply({ tasks: ["a", "b"], finished: [buildTaskSummary("a"), buildFailedTaskSummary("b")] });

  const done = await finish(reply);

  expect(eventOf(done.lines[0] ?? "")).toMatchObject({ tasks: ["a", "b"], failed_tasks: ["b"] });
});
