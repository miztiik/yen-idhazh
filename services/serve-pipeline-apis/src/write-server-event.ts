/** Mirror brief accepted server events live without making an optional file a work deadline. */
import { appendFileSync, closeSync, openSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { createChildContext, createCloudEvent } from "@idhazh/common-contracts";
import type { CloudEvent, OperationMetadata } from "@idhazh/common-contracts";
import { SERVER_LIFECYCLE_EVENT_TYPE, ServerEventDataSchema, ServerLifecycleEventSchema, serverLogFilename } from "./server-evidence";
import type { ApiGroup, ServerRun } from "./server-evidence";
import { RequestFailureEventSchema } from "./create-request-failure-event";
import { REQUEST_COMPLETION_EVENT_TYPE, RequestCompletionEventSchema } from "./create-request-completion-event";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";

const HOSTING_EVENTS = new Map<string, z.ZodType<CloudEvent<unknown>>>([
  ["typescript_api_request_failed", RequestFailureEventSchema],
  [REQUEST_COMPLETION_EVENT_TYPE, RequestCompletionEventSchema],
  [SERVER_LIFECYCLE_EVENT_TYPE, ServerLifecycleEventSchema],
]);

export type ServerEventInput = Pick<z.infer<typeof ServerEventDataSchema>, "phase">
  & Partial<Pick<z.infer<typeof ServerEventDataSchema>, "severity" | "duration_ms" | "exit_code" | "code">>;
export type ApiDiagnostic<Profile, NativeData = never> =
  | { kind: "ignored" | "invalid" }
  | { kind: "event"; data: ServerEventInput }
  | { kind: "native_event"; createEvent: (source: string) => CloudEvent<NativeData> }
  | { kind: "profile"; profile: Profile; operation: Pick<OperationMetadata, "traceId" | "spanId"> };

// The lines a runner reads beside an event's own line: a caller that runs on one writes them around the events it
// relays, and never mirrors them into the log file, which holds events only.
export type EventAnnotation = Readonly<{ before: readonly string[]; after: readonly string[] }>;

export function createServerEventWriter<Profile, NativeData = never>(input: {
  directory: string; source: string; group: ApiGroup; run: ServerRun;
  decode: (raw: unknown) => ApiDiagnostic<Profile, NativeData>;
  // Opt-in, for the groups whose callers run on a runner that reads commands from a step's output. Only a native
  // event is annotated; no group that omits this writes a line it did not write before.
  annotate?: (event: CloudEvent<NativeData>) => EventAnnotation;
}) {
  const context = createChildContext(input.run.context);
  const filename = serverLogFilename(input.group, input.run);
  let descriptor: number | undefined;
  let available = true;
  const profiles = new Map<string, Profile>();
  function publish<Data>(event: CloudEvent<Data>, mirror = true, annotation?: EventAnnotation) {
    const line = `${JSON.stringify(event)}\n`;
    const shown = recordEventLine(event, line.slice(0, -1));
    writeLogLine(annotation === undefined ? shown : [...annotation.before, shown, ...annotation.after].join("\n"));
    if (mirror && available && descriptor !== undefined) {
      try { appendFileSync(descriptor, line, "utf8"); }
      catch { unavailable(); }
    }
  }
  function record(data: ServerEventInput, mirror = true) {
    const event = createCloudEvent({
      source: input.source, type: SERVER_LIFECYCLE_EVENT_TYPE, context,
      data: {
        server_name: "hono-server", group: input.group, run_id: input.run.run_id, attempt: input.run.attempt,
        severity: data.severity ?? "info",
        duration_ms: data.duration_ms ?? null, exit_code: data.exit_code ?? null, code: data.code ?? null,
        phase: data.phase,
      },
      parseData: value => ServerEventDataSchema.parse(value),
    });
    publish(event, mirror);
  }
  function unavailable() {
    if (!available) return;
    available = false;
    record({ phase: "log_unavailable", severity: "warning", code: "LOG_FILE_UNAVAILABLE" }, false);
  }
  function invalidDiagnostic() {
    record({ phase: "module_failed", severity: "warning", code: "CHILD_DIAGNOSTIC_INVALID" });
  }
  try { descriptor = openSync(join(input.directory, filename), "a"); }
  catch { unavailable(); }
  return {
    filename,
    get available() { return available; },
    get reportedProfiles(): Profile[] { return [...profiles.values()]; },
    write: record,
    acceptModuleLine(line: string) {
      if (line.trim() === "") return;
      let raw: unknown;
      try { raw = JSON.parse(line); }
      catch {
        invalidDiagnostic();
        return;
      }
      if (raw !== null && typeof raw === "object" && !Array.isArray(raw) && "type" in raw) {
        // Events every group admits: the hosting layer's own, and those of a server the child itself runs, since a
        // server never writes its own lifecycle to stderr.
        const hosting = typeof raw.type === "string" ? HOSTING_EVENTS.get(raw.type) : undefined;
        if (hosting !== undefined) {
          const event = hosting.safeParse(raw);
          if (event.success) publish(event.data);
          else invalidDiagnostic();
          return;
        }
      }
      const diagnostic = input.decode(raw);
      if (diagnostic.kind === "invalid") {
        invalidDiagnostic();
      } else if (diagnostic.kind === "profile") {
        profiles.set(`${diagnostic.operation.traceId}:${diagnostic.operation.spanId}`, diagnostic.profile);
      } else if (diagnostic.kind === "event") {
        record(diagnostic.data);
      } else if (diagnostic.kind === "native_event") {
        const event = diagnostic.createEvent(input.source);
        publish(event, true, input.annotate?.(event));
      }
    },
    close() {
      if (descriptor === undefined) return;
      try { closeSync(descriptor); }
      catch { unavailable(); }
      finally { descriptor = undefined; }
    },
  };
}
