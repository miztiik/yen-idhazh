/** Does the owner forward only the lines its own child can write, and refuse every other as invalid? */
import { describe, expect, test } from "bun:test";
import { createChildContext, createCloudEvent, createRootContext, GARDENER_EVENT_TYPES } from "@idhazh/common-contracts";
import { createProbeCompletionEvent } from "@idhazh/host-probes/diagnostic";
import { SERVER_LIFECYCLE_EVENT_TYPE, ServerEventDataSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ApiGroup } from "@idhazh/serve-pipeline-apis/evidence";
import { createGardenerEvent } from "../src/create-gardener-event";
import { loadGardenerDiagnosticDecoder } from "../src/decode-gardener-diagnostic";
import type { GardenerEventInput } from "../src/declare-gardener-event-sink";
import { readGardenerEvent } from "../src/read-gardener-event";

const decodeGardenerDiagnostic = await loadGardenerDiagnosticDecoder();
const context = createRootContext();
const TASK_FINISHED: GardenerEventInput<"TaskFinished"> = {
  severity: "info", task: "traces", outcome: "done", dry_run: false, seen: 3, selected: 2, taken: [], written: [],
  bytes_freed: 0, stopped_because: "exhausted", recovered: [], next: "Nothing is due.", duration_ms: 5,
};

// What the owner receives is the text of a line, so every event is sent through JSON as a child would send it.
const asLine = (value: unknown): unknown => JSON.parse(JSON.stringify(value));
const finished = () => asLine(createGardenerEvent("TaskFinished", TASK_FINISHED, createChildContext(context))) as Record<string, unknown>;

// What the child's nested machine listener writes to the child's stderr.
const lifecycle = (group: ApiGroup) => asLine(createCloudEvent({
  source: "/services/serve-pipeline-apis", type: SERVER_LIFECYCLE_EVENT_TYPE, context: createChildContext(context),
  data: {
    server_name: "hono-server", group, run_id: "2026-12-22-17", attempt: 1, severity: "info", phase: "ready",
    duration_ms: 5, exit_code: null, code: null,
  },
  parseData: value => ServerEventDataSchema.parse(value),
})) as Record<string, unknown>;
// Another trace than the run's, as the listener's own lifetime events have.
const probed = () => asLine(createProbeCompletionEvent({
  context: createRootContext(), operation: "record-task-performance", outcome: "written",
})) as Record<string, unknown>;

describe("an event line from the child", () => {
  test("is forwarded unchanged when its type is in the closed table, its data keeps its contract and its trace is the run's", () => {
    const line = finished();

    const decoded = decodeGardenerDiagnostic(line, context);

    expect(decoded.kind).toBe("native_event");
    if (decoded.kind !== "native_event") throw new Error("not forwarded");
    const event = decoded.createEvent("/services/serve-pipeline-apis");
    expect(event).toMatchObject({ id: line.id, type: GARDENER_EVENT_TYPES.TaskFinished, source: "/services/gardener", data: { task: "traces" } });
  });

  test.each([
    ["a type outside the closed table", (line: Record<string, unknown>) => ({ ...line, type: "gardener_task_exploded" })],
    ["another producer", (line: Record<string, unknown>) => ({ ...line, source: "/services/digest-publisher" })],
    ["data that breaks its contract", (line: Record<string, unknown>) => ({ ...line, data: { ...TASK_FINISHED, outcome: "mostly-done" } })],
    ["data with a key it does not declare", (line: Record<string, unknown>) => ({ ...line, data: { ...TASK_FINISHED, path: "state/x" } })],
    ["an envelope that is not CloudEvents", (line: Record<string, unknown>) => ({ ...line, specversion: "0.3" })],
  ])("with %s is invalid", (_name, change) => {
    expect(decodeGardenerDiagnostic(change(finished()), context)).toEqual({ kind: "invalid" });
  });

  test("on another trace is invalid: it was not written by the child this owner started", () => {
    expect(decodeGardenerDiagnostic(finished(), createRootContext())).toEqual({ kind: "invalid" });
  });

  test("creating an event refuses data that breaks the contract of its type", () => {
    expect(() => createGardenerEvent("TaskFinished", { ...TASK_FINISHED, outcome: "mostly-done" } as never, context)).toThrow();
  });

  test("reads back as the type the table names for it, and no other type reads at all", () => {
    expect(readGardenerEvent(finished())).toMatchObject({ kind: "event", event: { type: "gardener_task_finished" } });
    expect(readGardenerEvent({ ...finished(), type: "task-finished" })).toEqual({ kind: "invalid" });
  });
});

describe("a line from the child's machine listener", () => {
  test.each([
    ["its lifecycle", () => lifecycle("machine")],
    ["its own event, on its own trace", probed],
  ])("is forwarded unchanged: %s", (_name, build) => {
    const line = build();

    const decoded = decodeGardenerDiagnostic(line, context);

    if (decoded.kind !== "native_event") throw new Error("not forwarded");
    expect(asLine(decoded.createEvent("/services/serve-pipeline-apis"))).toEqual(line);
  });

  test.each([
    ["another listener's lifecycle", () => lifecycle("gardener")],
    ["a lifecycle event with a key it does not declare", () => {
      const line = lifecycle("machine");
      return { ...line, data: { ...(line.data as object), path: "state/x" } };
    }],
    ["a probe event from another producer", () => ({ ...probed(), source: "/services/digest-publisher" })],
  ])("%s is invalid", (_name, build) => {
    expect(decodeGardenerDiagnostic(build(), context)).toEqual({ kind: "invalid" });
  });
});

describe("a runner without the machine packages", () => {
  test("still forwards the child's events, and admits no machine listener line", async () => {
    const decode = await loadGardenerDiagnosticDecoder(() => Promise.reject(new Error("not installed")));

    expect(decode(finished(), context).kind).toBe("native_event");
    expect(decode(lifecycle("machine"), context)).toEqual({ kind: "invalid" });
  });
});

describe("a code-only line from the child", () => {
  test.each([
    ["GARDENER_REFUSED_INPUT", "warning"],
    ["GARDENER_REFUSED_CONFIG_REFUSED", "warning"],
    ["GARDENER_REFUSED_UNCONFIRMED", "warning"],
    ["GARDENER_BODY_CLEANUP_FAILED", "error"],
    ["GARDENER_MEASURE_FAILED", "warning"],
    ["GARDENER_FINGERPRINT_FAILED", "warning"],
    ["GARDENER_PROFILE_FAILED", "warning"],
    ["GARDENER_RETAIN_FAILED", "warning"],
  ] as const)("%s becomes one lifecycle event at severity %s", (code, severity) => {
    expect(decodeGardenerDiagnostic({ code }, context)).toEqual({
      kind: "event", data: { phase: "module_failed", code, severity },
    });
  });

  test.each([
    ["a code of a refusal that does not exist", { code: "GARDENER_REFUSED_NOPE" }],
    ["a code another service writes", { code: "PUBLISHER_BODY_CLEANUP_FAILED" }],
    ["a measurement code that does not exist", { code: "GARDENER_EXPLODE_FAILED" }],
    ["text beside the code", { code: "GARDENER_REFUSED_INPUT", detail: "path /etc" }],
    ["no code", {}],
    ["a string", "GARDENER_REFUSED_INPUT"],
    ["null", null],
    ["a list", [{ code: "GARDENER_REFUSED_INPUT" }]],
    // What the machine listener's own recorder writes when an opening fingerprint fails: a reason in free text.
    ["the machine recorder's own free-text line", {
      event: "machine_telemetry_host_fingerprint_failed", run_id: "2026-12-22-17", task_name: "plan", reason: "ENOENT: /proc/4242/stat",
    }],
  ])("%s is invalid", (_name, raw) => {
    expect(decodeGardenerDiagnostic(raw, context)).toEqual({ kind: "invalid" });
  });
});
