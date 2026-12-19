/** Does Top stories time belong only to the owned grouping request that triggered it? */
import { expect, test } from "bun:test";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { observeStoryOperations } from "../src/observe-story-operations";

test("selection is filed only on a fresh trace reserved for an assembly request", async () => {
  const context = createRootContext();
  const entries: [string, number][] = [];
  const observation = observeStoryOperations({
    context,
    observe(task, value) { entries.push([task, value.elapsed_ms]); },
  });
  await observation.timeRequest("assemble-story-day", true, undefined, async (headers, receive) => {
    const request = readTraceContext(headers)!;
    const reply = createChildContext(request);
    const selection = createChildContext(reply);
    observation.recordSelection({ operation: createChildContext(context), outcome: "success", elapsed_ms: 98 });
    observation.recordSelection({ operation: selection, outcome: "success", elapsed_ms: 5 });
    observation.recordSelection({ operation: selection, outcome: "success", elapsed_ms: 5 });
    receive(new Response(null, { headers: writeTraceContext(reply) }));
  });
  await observation.timeRequest("record-story-clusters", false, undefined, async (headers, receive) => {
    const request = readTraceContext(headers)!;
    observation.recordSelection({ operation: createChildContext(request), outcome: "success", elapsed_ms: 99 });
    receive(new Response(null, { headers: writeTraceContext(createRootContext()) }));
  });
  expect(entries).toEqual([["select-top-stories", 5], ["assemble-story-day", expect.any(Number)]]);
});
