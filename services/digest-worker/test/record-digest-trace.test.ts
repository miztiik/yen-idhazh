/** Verify native closed spans use the existing committed trace shape. */
import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createChildContext, createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { createDigestTrace, verifyDigestTraceFile } from "@idhazh/digest-worker/trace";
import { measureDigestOperations } from "../src/measure-digest-operations";
import { observeDigestFaithfulness } from "../src/observe-digest-faithfulness";
import { readDigestTracingEnabled } from "../src/record-digest-trace";

test("records closed W3C spans at the existing trace path and verifies their bytes", async () => {
  const directory = join(process.cwd(), `.digest-trace-${randomUUID()}`);
  const writer = {
    run_id: "2026-12-18-123", attempt: 2, job: "work", pipeline_name: "digest",
    task_name: "work", shard: 3, git_sha: "a".repeat(40), producer: "stages.work",
  };
  const parent = createRootContext();
  const itemId = "digest-01";
  const assignedItemIds = new Set([itemId]);
  const errors: unknown[] = [];
  const trace = createDigestTrace({
    writer, directory, parent, enabled: true, assignedItemIds, reportError: error => errors.push(error),
  });
  try {
    expect(await trace.receipt()).toBeUndefined();
    let spanId = "";
    expect(await trace.run(async operation => {
      expect(operation.traceId).toBe(parent.traceId);
      expect(operation.parentSpanId).toBe(parent.spanId);
      spanId = operation.spanId;
      return { outcome: "ok" as const };
    }, new AbortController().signal, "analyze", itemId)).toEqual({ outcome: "ok" });
    await expect(trace.run(async () => { throw new Error("failed"); }, new AbortController().signal, "score"))
      .rejects.toThrow("failed");
    const observations = measureDigestOperations(parent);
    let scoreSpan = "";
    expect(await observeDigestFaithfulness({
      operation: parent, observations, trace, signal: new AbortController().signal, itemId,
      execute: async (operation, received, onHttpDuration) => {
        scoreSpan = operation.spanId;
        received(Response.json({}, { headers: writeTraceContext(createChildContext(operation)) }));
        onHttpDuration(5);
        return 0.7;
      },
    })).toBe(0.7);
    expect(observations.closeAvailable().totals[0]?.measurement.outcome).toBe("success");
    const receipt = await verifyDigestTraceFile({ writer, directory, assignedItemIds });
    expect(receipt?.source_path).toBe("traces/2026/12/18/2026-12-18-123-2-work-03.jsonl");
    expect(receipt?.target_path).toBe("state/traces/2026/12/18/2026-12-18-123-2-work-03.jsonl");
    const path = join(directory, ...receipt!.source_path.split("/"));
    const bytes = await readFile(path);
    expect(receipt?.file_sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    const rows = bytes.toString().trimEnd().split("\n").map(line => JSON.parse(line));
    expect(rows).toHaveLength(3);
    expect(Object.keys(rows[0]).sort()).toEqual([
      "attributes", "duration_ms", "kind", "name", "parent_id", "span_id", "started_at", "trace_id",
    ]);
    expect(Number.isInteger(rows[0].duration_ms)).toBe(true);
    expect(rows[0].duration_ms).toBeGreaterThanOrEqual(0);
    expect(rows[0]).toMatchObject({
      trace_id: parent.traceId, span_id: spanId, parent_id: parent.spanId, name: "analyze", kind: "span",
      attributes: { run_id: writer.run_id, shard: writer.shard, outcome: "ok", item_id: itemId },
    });

    expect(rows[1].attributes.outcome).toBe("error");
    expect(rows[1].name).toBe("score");
    expect(rows[2]).toMatchObject({
      name: "score", span_id: scoreSpan, parent_id: parent.spanId, attributes: { item_id: itemId },
    });
    await expect(verifyDigestTraceFile({ writer, directory, assignedItemIds: new Set(["digest-02"]) }))
      .rejects.toThrow("conflicting span evidence");
    expect(errors).toEqual([]);
    await writeFile(path, `${JSON.stringify({ ...rows[0], span_id: "0".repeat(16) })}\n`);
    await expect(trace.receipt()).rejects.toThrow();
    await writeFile(path, "corrupt\n");
    await trace.run(async () => ({ outcome: "ok" }), new AbortController().signal);
    expect(errors).toHaveLength(1);
    expect(await readFile(path, "utf8")).toBe("corrupt\n");
    await expect(trace.receipt()).rejects.toThrow();
    const disabled = createDigestTrace({
      writer, directory: join(directory, "disabled"), parent, enabled: false, reportError: error => errors.push(error),
    });
    await disabled.run(async () => ({ outcome: "ok" }), new AbortController().signal);
    expect(await disabled.receipt()).toBeUndefined();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test.each(["paused", "retired"] as const)("a %s trace ledger cannot collect new Work spans", async status => {
  const directory = join(process.cwd(), `.digest-trace-${randomUUID()}`);
  const config = join(directory, "config");
  await mkdir(config, { recursive: true });
  try {
    await writeFile(join(config, "ledgers.json"), JSON.stringify({ families: [{
      name: "traces", lifecycle_status: status, description: "Short-lived Work traces", onboarded: "2026-12-18",
      ledgers: [{ name: "traces", grain: "tree", prefix: ["traces"], publish_to_data_explorer: false, suffix: null }],
    }] }));
    const trace = createDigestTrace({
      directory, parent: createRootContext(), enabled: await readDigestTracingEnabled(config, true),
      writer: { run_id: "2026-12-18-1", attempt: 1, job: "work", pipeline_name: "digest",
        task_name: "work", shard: 0, git_sha: "a".repeat(40), producer: "stages.work" },
      reportError: error => { throw error; },
    });
    expect(await trace.run(async () => ({ outcome: "ok" }), new AbortController().signal)).toEqual({ outcome: "ok" });
    await trace.seal();
    expect(await trace.receipt()).toBeUndefined();
    expect(await Bun.file(join(directory, "trace-receipt.json")).exists()).toBe(false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
