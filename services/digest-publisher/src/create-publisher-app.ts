/** Admit at most one leased command to the real Publisher under the owned child lifetime. */
import { timingSafeEqual } from "node:crypto";
import { createChildContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { PreparedBatchDeliveryError } from "@idhazh/data-delivery";
import type { ApiApplication } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { apiOrigin } from "@idhazh/serve-pipeline-apis/settings";
import {
  describeDigestPublisherRoutes, DIGEST_PUBLISH_HEALTH_PATH, DIGEST_PUBLISH_PATH, DIGEST_PUBLISH_SCHEMA_PATH,
  DIGEST_PUBLISH_VERSION, PUBLISHER_LEASE_HEADER, publisherRefusalStatus, PublishDigestRefusalSchema, PublishDigestRequestSchema,
  PublishDigestResultSchema, PublisherHealthSchema,
} from "./declare-publisher-contracts";
import type { PublishDigestRefusal } from "./declare-publisher-contracts";
import { createPublisherCompletedEvent, createPublisherFailedEvent } from "./create-publisher-event";
import { executePublisherCommand, PublisherCommandError } from "./execute-publisher-command";
import { readDeliveryRefusal } from "./read-delivery-refusal";
import type { PublisherHttpSettings } from "./read-digest-publisher-settings";
import type { preparePublisherStartup } from "./prepare-publisher-startup";
import { recordPublisherReply } from "./record-publisher-reply";

const methods = new Map([
  [DIGEST_PUBLISH_HEALTH_PATH, "GET"],
  [DIGEST_PUBLISH_SCHEMA_PATH, "GET"],
  [DIGEST_PUBLISH_PATH, "POST"],
]);

function terminalRefusal(error: unknown, signal: AbortSignal): PublishDigestRefusal {
  if (error instanceof PreparedBatchDeliveryError) {
    return readDeliveryRefusal(error) ?? PublishDigestRefusalSchema.parse({
      version: DIGEST_PUBLISH_VERSION, status: "refused", code: "DELIVERY",
    });
  }
  // A typed delivery error wins over cancellation, including uncertain results after a push.
  if (signal.aborted && (error === signal.reason || (error instanceof Error && error.name === "AbortError"))) {
    return { version: DIGEST_PUBLISH_VERSION, status: "refused", code: "CANCELLED" };
  }
  if (error instanceof PublisherCommandError) {
    return { version: DIGEST_PUBLISH_VERSION, status: "refused", code: error.code };
  }
  throw error;
}

export function createPublisherApp(input: {
  prepared: Awaited<ReturnType<typeof preparePublisherStartup>>;
  lease: string;
  settings: PublisherHttpSettings;
  signal: AbortSignal;
}): ApiApplication {
  const { prepared, settings, signal } = input;
  const { startup } = prepared;
  const lease = Buffer.from(input.lease, "ascii");
  const host = new URL(apiOrigin(startup.server)).host;
  const schema = JSON.stringify(describeDigestPublisherRoutes());
  if (Buffer.byteLength(schema) > settings.max_response_bytes) {
    throw new Error("Publisher schema exceeds its response bound");
  }
  let reading = false;
  let accepted = false;
  return {
    maxRequestBodyBytes: settings.max_request_bytes,
    idleTimeoutMode: "per_request_opt_out",
    async fetch(request, bindings) {
      const since = performance.now();
      const parent = readTraceContext({
        traceparent: request.headers.get("traceparent") ?? undefined,
        tracestate: request.headers.get("tracestate") ?? undefined,
      });
      let context = createChildContext(parent ?? startup.run.context);
      const headers = { "Cache-Control": "no-store", "Content-Type": "application/json", ...writeTraceContext(context) };
      const codeOnly = (code: PublishDigestRefusal["code"]): PublishDigestRefusal =>
        ({ version: DIGEST_PUBLISH_VERSION, status: "refused", code });
      function refuse(status: number, extra?: Record<string, string>) {
        writeEventLine(createPublisherFailedEvent({ context, code: "INPUT", duration_ms: performance.now() - since }));
        return Response.json(codeOnly("INPUT"), { status, headers: { ...headers, ...extra } });
      }
      const supplied = Buffer.from(request.headers.get(PUBLISHER_LEASE_HEADER) ?? "");
      if (request.headers.get("host") !== host || request.headers.has("origin")
        || supplied.length !== lease.length || !timingSafeEqual(lease, supplied)) return refuse(403);
      const url = new URL(request.url);
      const method = methods.get(url.pathname);
      if (method === undefined || url.search !== "") return refuse(404);
      if (request.method !== method) return refuse(405, { Allow: method });
      if (url.pathname === DIGEST_PUBLISH_SCHEMA_PATH) return new Response(schema, { headers });
      if (url.pathname === DIGEST_PUBLISH_HEALTH_PATH) {
        return Response.json(PublisherHealthSchema.parse({
          version: DIGEST_PUBLISH_VERSION, status: "ready", command_accepted: accepted, pid: prepared.identity.pid,
        }), { headers });
      }
      if (reading || accepted) return refuse(409);

      let body: unknown;
      reading = true;
      try {
        body = await readOperatorCommand(request, settings.max_request_bytes, {
          ms: settings.body_timeout_ms,
          onCleanupError: () => writeEventLine({ code: "PUBLISHER_BODY_CLEANUP_FAILED" }),
        });
      } catch (error) {
        if (error instanceof CommandBodyError) return refuse(error.status === 413 ? 413 : 422);
        if (error instanceof SyntaxError) return refuse(422);
        throw error;
      } finally {
        reading = false;
      }
      const parsed = PublishDigestRequestSchema.safeParse(body);
      if (!parsed.success) return refuse(422);
      if (request.signal.aborted) return refuse(422);
      const command = parsed.data;
      if (command.mode === "publish" && !startup.writesAllowed) return refuse(403);
      const bound = command.source === "current" ? prepared.currentSelection !== undefined
        : command.source === "retained" ? prepared.retainedRepository !== undefined && command.source_run_id !== startup.run.run_id
        : prepared.openHandoffArtifacts !== undefined && command.work.run_id !== startup.run.run_id
          && command.plan.run_id !== startup.run.run_id;
      if (!bound) return refuse(422);
      accepted = true;
      bindings?.disableIdleTimeout?.();

      // Closing an HTTP connection is not permission to interrupt push verification.
      const reply = await (async () => {
        try {
          return PublishDigestResultSchema.parse(await executePublisherCommand({
            prepared, request: command, signal, context, onLinked: linked => { context = linked; },
          }));
        } catch (error) {
          return terminalRefusal(error, signal);
        }
      })();
      const encoded = Buffer.from(JSON.stringify(reply));
      if (encoded.byteLength > settings.max_response_bytes) throw new Error("Publisher reply exceeds its response bound");
      try {
        await recordPublisherReply(prepared.directory, encoded);
      } catch {
        // A lost evidence file cannot reverse a checked or already confirmed result.
        writeEventLine({ code: "PUBLISHER_TERMINAL_WRITE_FAILED" });
      }
      const duration_ms = performance.now() - since;
      const event = reply.status === "refused"
        ? createPublisherFailedEvent({ context, code: reply.code, duration_ms })
        : createPublisherCompletedEvent({ context, result: reply, duration_ms });
      writeEventLine(event);
      return new Response(encoded, { headers, status: reply.status === "refused" ? publisherRefusalStatus(reply.code) : 200 });
    },
    close: async () => {},
  };
}
