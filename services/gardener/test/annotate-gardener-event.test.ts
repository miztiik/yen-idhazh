/** Which workflow commands does GitHub read beside each Gardener event, and does each stay on its line? */
import { describe, expect, test } from "bun:test";
import { escapeWorkflowData, escapeWorkflowProperty } from "@idhazh/common-contracts";
import type { GardenerCloudEvent, GardenerEventName } from "@idhazh/common-contracts";
import { annotateGardenerEvent } from "../src/annotate-gardener-event";
import type { GardenerEventInput } from "../src/declare-gardener-event-sink";
import { buildFailedTask, buildFinishedTask, buildPlannedTask, buildPublishedShard } from "./build-gardener-event-data";
import { recordGardenerEvents } from "./record-gardener-events";

// The one real event a writer wrote and a reader read, so the annotation is applied to what a forwarder would hold.
function said<Name extends GardenerEventName>(name: Name, data: GardenerEventInput<Name>): GardenerCloudEvent {
  const { emit, events } = recordGardenerEvents();
  emit(name, data);
  const [event] = events();
  if (event === undefined) throw new Error("no event was written");
  return event;
}

describe("a task's lines", () => {
  test("fold into one group named for the task and its kind", () => {
    const planned = said("TaskPlanned", buildPlannedTask());
    const done = said("TaskFinished", buildFinishedTask({ outcome: "done", stopped_because: "exhausted", resume_from: null }));

    expect(annotateGardenerEvent(planned)).toEqual({ before: ["::group::compact-gardener (compaction)"], after: [] });
    expect(annotateGardenerEvent(done)).toEqual({ before: [], after: ["::endgroup::"] });
  });

  test("a failed task adds one error after its group, naming its fault and its place, ending with the event's own next", () => {
    const { after } = annotateGardenerEvent(said("TaskFinished", buildFailedTask()));

    expect(after).toEqual([
      "::endgroup::",
      "::error title=defect::raised while it worked on 2026-09-20 (KeyError at src/run-shard.ts:302): a code defect stopped it, and the log names the error",
    ]);
  });

  test.each([
    ["no resume point and no place", { resume_from: null, where: null }, "::error title=defect::raised (KeyError): a code defect stopped it, and the log names the error"],
    [
      "a manual action by name",
      { task: "compact-gardener", fault: "manual-action", error: "ManualActionError", where: "src/absent-indexes.ts:111", next: "a known refusal needs a person's action before the next wake can continue" },
      "::error title=compact-gardener::manual-action while it worked on 2026-09-20 (ManualActionError at src/absent-indexes.ts:111): a known refusal needs a person's action before the next wake can continue",
    ],
    ["no fault, no error, no place", { fault: null, error: null, where: null }, "::error title=defect::failed while it worked on 2026-09-20: a code defect stopped it, and the log names the error"],
  ] as const)("the error line for %s", (_label, changes, line) => {
    expect(annotateGardenerEvent(said("TaskFinished", buildFailedTask(changes))).after[1]).toBe(line);
  });

  test("an error line escapes percent, CR and LF, so nothing in it starts a command of its own", () => {
    const { after } = annotateGardenerEvent(said("TaskFinished", buildFailedTask({ next: "100% done\r\n::warning::not ours" })));
    const line = after[1] ?? "";

    expect(line).not.toMatch(/[\r\n]/);
    expect(line.endsWith(": 100%25 done%0D%0A::warning::not ours")).toBe(true);
    expect(escapeWorkflowData("a:b,c%\r\n")).toBe("a:b,c%25%0D%0A");
    expect(escapeWorkflowProperty("a:b,c%\r\n")).toBe("a%3Ab%2Cc%25%0D%0A");
  });

  test("a deferred task closes its group and adds nothing", () => {
    const deferred = said("TaskFinished", buildFailedTask({ outcome: "deferred", stopped_because: "deferred", fault: "api-unavailable" }));

    expect(annotateGardenerEvent(deferred)).toEqual({ before: [], after: ["::endgroup::"] });
  });
});

describe("a shard", () => {
  test("main moved past warns, and a shard that landed or was refused does not", () => {
    const stale = said("ShardPublished", buildPublishedShard("stale", { push_try: 1, stale_paths: ["state/a", "state/b"] }));
    const alone = said("ShardPublished", buildPublishedShard("stale", { push_try: 1, stale_paths: ["state/a"] }));
    const lost = said("ShardPublished", buildPublishedShard("lost"));
    const landed = said("ShardPublished", buildPublishedShard("landed", { push_try: 1 }));
    const refused = said("ShardPublished", buildPublishedShard("refused", { exit_code: 3, means: "main refused the push" }));

    expect(annotateGardenerEvent(stale).after).toEqual([
      "::warning title=shard 0::stale - main changed state/a and 1 more after the commit this shard ran on, so nothing landed. The next wake does the work again",
    ]);
    expect(annotateGardenerEvent(alone).after[0]).toStartWith("::warning title=shard 0::stale - main changed state/a after the commit");
    expect(annotateGardenerEvent(lost).after).toEqual([
      "::warning title=shard 0::lost - all 6 tries failed, and main changed during the last one, so other writers were landing first. Nothing landed; the next wake does the work again",
    ]);
    expect(annotateGardenerEvent(landed)).toEqual({ before: [], after: [] });
    expect(annotateGardenerEvent(refused)).toEqual({ before: [], after: [] });
  });

  test("a shard that counts its stale paths says how many more than the first one there were", () => {
    const first20 = Array.from({ length: 20 }, (_, index) => `state/a/${String(index).padStart(2, "0")}.txt`);
    const counted = said("ShardPublished", buildPublishedShard("stale", { push_try: 1, stale_paths: first20, stale_count: 25 }));
    const one = said("ShardPublished", buildPublishedShard("stale", { push_try: 1, stale_paths: ["state/a"], stale_count: 1 }));

    expect(annotateGardenerEvent(counted).after[0]).toStartWith("::warning title=shard 0::stale - main changed state/a/00.txt and 24 more after the commit");
    expect(annotateGardenerEvent(one).after[0]).toStartWith("::warning title=shard 0::stale - main changed state/a after the commit");
  });

  test("a shard that stopped before it could land adds no command", () => {
    const stopped = said("ShardPublished", buildPublishedShard("landed", {
      landing: null, stopped_because: "check-refused", push_try: null, record: null, exit_code: 2, means: "ownership or integrity",
    }));

    expect(annotateGardenerEvent(stopped)).toEqual({ before: [], after: [] });
  });
});

test("an event of another kind adds no command", () => {
  expect(annotateGardenerEvent(said("RawFileSkipped", { severity: "warning", path: "state/raw/x/notes.txt" }))).toEqual({ before: [], after: [] });
});
