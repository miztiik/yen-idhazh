/** Does every Gardener event come out as one line of ASCII JSON that its own reader reads, and nothing else read as one? */
import { describe, expect, test } from "bun:test";
import {
  GARDENER_EVENT_DATA_SCHEMAS, GARDENER_EVENT_TYPES, createChildContext, createRootContext, readCloudEvent, readTraceContext,
} from "@idhazh/common-contracts";
import { createGardenerEvent } from "../src/create-gardener-event";
import { readGardenerEventLine } from "../src/read-gardener-event";
import { createGardenerEventEmitter, writeGardenerEvent } from "../src/write-gardener-event";
import { buildFinishedTask } from "./build-gardener-event-data";
import { dataOf, recordGardenerEvents } from "./record-gardener-events";

describe("one event, one line", () => {
  test("is a CloudEvent of the closed type for its name, stamped in UTC, with the data its schema keeps", () => {
    const { emit, lines, events } = recordGardenerEvents();

    emit("TaskFinished", buildFinishedTask());

    expect(lines).toHaveLength(1);
    const line = lines[0] ?? "";
    expect(line).toMatch(/^\{"specversion":"1\.0"/);
    expect(/[^\x20-\x7e]/.test(line)).toBe(false);
    const said = JSON.parse(line) as Record<string, unknown>;
    expect(said.type).toBe(GARDENER_EVENT_TYPES.TaskFinished);
    expect(said.source).toBe("/services/gardener");
    expect(said.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    // A field the schema defaults is filled in on the way out, and a field the schema never had is not there.
    expect((said.data as Record<string, unknown>).fault).toBeNull();
    expect(Object.keys(said.data as object)).not.toContain("level");
    // The shared reader of every CloudEvent reads the line too, with the event's own data schema.
    const read = readCloudEvent(said, value => GARDENER_EVENT_DATA_SCHEMAS.TaskFinished.parse(value));
    expect([read.type, read.data.task, read.specversion]).toEqual([GARDENER_EVENT_TYPES.TaskFinished, "compact-visual-prunes", "1.0"]);
    expect(dataOf(events(), "gardener_task_finished").bytes_freed).toBe(1200);
  });

  test("rides in the context it was said in: a task's child shares the run's trace and has a span of its own", () => {
    const root = createRootContext();
    const task = createChildContext(root);
    const lines: string[] = [];

    writeGardenerEvent("RawFileSkipped", { severity: "warning", path: "state/raw/x/notes.txt" }, { context: root, write: line => lines.push(line) });
    writeGardenerEvent("RawFileSkipped", { severity: "warning", path: "state/raw/x/notes.txt" }, { context: task, write: line => lines.push(line) });

    const [first, second] = lines.map(line => readTraceContext({ traceparent: (JSON.parse(line) as { traceparent: string }).traceparent }));
    expect(first?.traceId).toBe(root.traceId);
    expect(second?.traceId).toBe(root.traceId);
    expect(first?.spanId).toBe(root.spanId);
    expect(second?.spanId).toBe(task.spanId);
    expect(task.spanId).not.toBe(root.spanId);
  });

  test("keeps a line break, a percent and a letter outside ASCII on one ASCII line, and the value comes back whole", () => {
    const path = "state/raw/caf\u00e9/first line\nsecond\r line, 100% done \u{1f600}";
    const { emit, lines, events } = recordGardenerEvents();

    emit("RawFileSkipped", { severity: "warning", path });

    expect(lines[0]).not.toMatch(/[\r\n]/);
    expect(/[^\x20-\x7e]/.test(lines[0] ?? "")).toBe(false);
    expect(dataOf(events(), "gardener_raw_file_skipped").path).toBe(path);
  });

  test("is refused before it is written when its data breaks its schema", () => {
    const { emit, lines } = recordGardenerEvents();

    expect(() => emit("RawFileSkipped", { severity: "debug" as "info", path: "x" })).toThrow();
    expect(() => emit("RawFileSkipped", { severity: "info", path: "x", at: "now" } as never)).toThrow();
    expect(() => emit("TaskFinished", { ...buildFinishedTask(), bytes_freed: -1 })).toThrow();
    expect(lines).toEqual([]);
  });

  test("goes to the standard error unless a writer is handed in", () => {
    const written: string[] = [];
    const original = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string | Uint8Array) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
    try {
      createGardenerEventEmitter({ context: createRootContext() })("RawFileSkipped", { severity: "info", path: "state/x" });
    } finally {
      process.stderr.write = original;
    }

    expect(written).toHaveLength(1);
    expect(written[0]?.endsWith("}\n")).toBe(true);
  });
});

describe("a line that is read", () => {
  const good = createGardenerEvent("RawFileSkipped", { severity: "warning", path: "state/raw/x/notes.txt" }, createRootContext());
  const line = (changes: Record<string, unknown>) => JSON.stringify({ ...good, ...changes });

  test("is the event it says when its type is in the closed table and its data keeps that schema", () => {
    const read = readGardenerEventLine(JSON.stringify(good));

    expect(read.kind).toBe("event");
    expect(read.kind === "event" && read.event.type).toBe("gardener_raw_file_skipped");
  });

  test.each([
    ["a type outside the closed table", line({ type: "gardener_unknown" })],
    ["the type of another event, whose data this one does not match", line({ type: GARDENER_EVENT_TYPES.TaskPlanned })],
    ["data with a field the schema does not have", line({ data: { ...good.data, extra: 1 } })],
    ["data of the wrong shape", line({ data: { severity: "warning" } })],
    ["an envelope that is not a CloudEvent", line({ specversion: "0.3" })],
    ["a JSON value that is not an event", "[1,2]"],
    ["text that is not JSON", "a line a library wrote\n"],
    ["an empty line", ""],
  ])("%s is invalid", (_label, text) => {
    expect(readGardenerEventLine(text)).toEqual({ kind: "invalid" });
  });
});
