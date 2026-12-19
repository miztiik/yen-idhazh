/** Start and verify one owned Publisher, submit once, and reconcile a lost reply without replaying it. */
import { randomBytes, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { writeTraceContext } from "@idhazh/common-contracts";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import type { ApiDiagnostic } from "@idhazh/serve-pipeline-apis/events";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { z } from "zod";
import {
  capturePublisherFailure, PublisherDiagnosticSchema, PublisherStartupFailureSchema, PublisherTaskError,
} from "./capture-publisher-failure";
import { readPublisherEvent } from "./create-publisher-event";
import type { PublisherEventSchema } from "./create-publisher-event";
import {
  DIGEST_PUBLISH_HEALTH_PATH, DIGEST_PUBLISH_PATH, PUBLISHER_LEASE_BYTES, PUBLISHER_LEASE_HEADER,
  PublishDigestReplySchema, PublishDigestRequestSchema, PublisherHealthSchema, publisherRefusalStatus,
} from "./declare-publisher-contracts";
import type { PublishDigestReply, PublishDigestRequest } from "./declare-publisher-contracts";
import type { loadDigestPublisherSettings } from "./read-digest-publisher-settings";
import { PublisherListenerStartupSchema, readPublisherApiIdentity } from "./read-publisher-startup";
import type { PublisherStartup } from "./read-publisher-startup";
import { readPublisherPerformanceTailMs } from "./record-publisher-performance";
import { readPublisherReply, waitForPublisherReply } from "./record-publisher-reply";
import { resolvePublisherEvidence } from "./resolve-publisher-workspace";

function decodeDiagnostic(raw: unknown): ApiDiagnostic<never, z.infer<typeof PublisherEventSchema>["data"]> {
  const diagnostic = PublisherDiagnosticSchema.safeParse(raw);
  if (diagnostic.success) return { kind: "event", data: { phase: "module_failed", code: diagnostic.data.code, severity: "error" } };
  try {
    const event = readPublisherEvent(raw);
    return { kind: "native_event", createEvent: () => event };
  } catch (error) {
    if (error instanceof z.ZodError) return { kind: "invalid" };
    throw error;
  }
}

async function readJson(response: Response, maximumBytes: number) {
  if (response.headers.get("cache-control") !== "no-store"
    || response.headers.get("content-type")?.split(";", 1)[0] !== "application/json"
    || (response.headers.get("content-encoding") ?? "identity") !== "identity") {
    await response.body?.cancel();
    throw new PublisherTaskError("PUBLISHER_RESPONSE_TRANSPORT");
  }
  return readOwnedResponse(response, maximumBytes);
}

function verifyReply(reply: PublishDigestReply, request: PublishDigestRequest, startup: PublisherStartup) {
  if (reply.status === "refused") return reply;
  if ((reply.status === "checked-only") !== (request.mode === "check-only")
    || (request.source === "retained" ? reply.source_run_id !== request.source_run_id
      : reply.source_run_id !== startup.run.run_id || reply.source_attempt !== startup.run.attempt
        || reply.source_revision !== startup.revision)) {
    throw new PublisherTaskError("PUBLISHER_RESPONSE_IDENTITY");
  }
  return reply;
}

export function publisherCommandBudgetMs(settings: Awaited<ReturnType<typeof loadDigestPublisherSettings>>) {
  const seconds = settings.retry.deadline_seconds.assemble ?? settings.retry.deadline_seconds.default;
  if (seconds === undefined) throw new PublisherTaskError("INPUT");
  return seconds * 1000;
}

export async function supervisePublisherTask(input: {
  root: string;
  startup: Omit<PublisherStartup, "nonce">;
  settings: Awaited<ReturnType<typeof loadDigestPublisherSettings>>;
  request: PublishDigestRequest;
  signal: AbortSignal;
}): Promise<PublishDigestReply> {
  const { root, settings, signal } = input;
  signal.throwIfAborted();
  const lease = randomBytes(PUBLISHER_LEASE_BYTES).toString("hex");
  const startup = PublisherListenerStartupSchema.parse({ ...input.startup, nonce: randomUUID(), lease });
  const command = PublishDigestRequestSchema.parse(input.request);
  const encoded = JSON.stringify(command);
  const { http } = settings;
  if (!isDeepStrictEqual(settings.server, startup.server) || Buffer.byteLength(encoded) > http.max_request_bytes
    || Buffer.byteLength(JSON.stringify(startup)) > http.max_response_bytes) throw new PublisherTaskError("INPUT");
  const { directory } = await resolvePublisherEvidence(root, startup);
  if (await readPublisherReply(directory, http.max_response_bytes) !== undefined) {
    throw new PublisherTaskError("PUBLISHER_STALE_RESULT");
  }
  const failure = capturePublisherFailure();
  let timeout = publisherCommandBudgetMs(settings) + http.body_timeout_ms + startup.server.supervision.forced_exit_timeout_ms;
  try {
    timeout += await readPublisherPerformanceTailMs(root);
  } catch {
    console.error(JSON.stringify({ code: "PUBLISHER_PERFORMANCE_TIMEOUT_UNAVAILABLE" }));
  }
  const headers = {
    ...writeTraceContext(startup.run.context),
    [PUBLISHER_LEASE_HEADER]: lease,
    "Accept-Encoding": "identity",
  };
  let submitted = false;
  let received: PublishDigestReply | undefined;
  try {
    return await superviseApiTask({
      root, startup, signal, kind: "TYPESCRIPT_API", failure,
      serverEntry: fileURLToPath(new URL("./serve-digest-publisher.ts", import.meta.url)),
      supervision: startup.server.supervision, maxControlBytes: http.max_response_bytes,
      evidenceSchema: createServerEvidenceSchema(z.never()), decodeDiagnostic,
      async ready(message, pid, readySignal) {
        const refused = PublisherStartupFailureSchema.safeParse(message);
        if (refused.success) throw new PublisherTaskError(refused.data.code);
        const ready = await readApiReadiness({
          message, signal: readySignal, server: startup.server, kind: "TYPESCRIPT_API", failure,
          expected: readPublisherApiIdentity(startup, pid), context: startup.run.context,
        });
        const response = await fetch(new URL(DIGEST_PUBLISH_HEALTH_PATH, ready.origin), {
          signal: readySignal, redirect: "error", proxy: "", headers,
        });
        const health = PublisherHealthSchema.parse(await readJson(response, http.max_response_bytes));
        if (response.status !== 200 || health.pid !== pid || health.command_accepted) {
          throw new PublisherTaskError("PUBLISHER_READY_IDENTITY");
        }
        return ready;
      },
      async request(origin, ownerSignal) {
        ownerSignal.throwIfAborted();
        const callSignal = AbortSignal.any([ownerSignal, AbortSignal.timeout(timeout)]);
        submitted = true;
        try {
          const response = await fetch(new URL(DIGEST_PUBLISH_PATH, origin), {
            method: "POST", redirect: "error", proxy: "", timeout: false, signal: callSignal,
            headers: { ...headers, "Content-Type": "application/json" }, body: encoded,
          });
          const reply = verifyReply(PublishDigestReplySchema.parse(await readJson(response, http.max_response_bytes)), command, startup);
          const expected = reply.status === "refused" ? publisherRefusalStatus(reply.code) : 200;
          if (response.status !== expected && !(reply.status === "refused" && reply.code === "INPUT"
            && [403, 409, 413].includes(response.status))) {
            throw new PublisherTaskError("PUBLISHER_RESPONSE_STATUS");
          }
          received = reply;
          return reply;
        } catch (error) {
          callSignal.throwIfAborted();
          // Leave the owner pipe open so the admitted command can finish Git verification.
          const recorded = await waitForPublisherReply(directory, http.max_response_bytes, callSignal);
          const reply = verifyReply(recorded, command, startup);
          console.error(JSON.stringify({ code: "PUBLISHER_HTTP_RESULT_LOST", supervisor: failure.capture(error).code }));
          received = reply;
          return reply;
        }
      },
    });
  } catch (error) {
    if (!submitted || received !== undefined) throw error;
    let recorded: PublishDigestReply | undefined;
    try {
      recorded = await readPublisherReply(directory, http.max_response_bytes);
      if (recorded !== undefined) recorded = verifyReply(recorded, command, startup);
    } catch (evidenceError) {
      throw new PublisherTaskError("PUBLISHER_RESULT_UNAVAILABLE", new AggregateError([error, evidenceError]));
    }
    if (recorded === undefined) throw new PublisherTaskError("PUBLISHER_RESULT_UNAVAILABLE", error);
    console.error(JSON.stringify({ code: "PUBLISHER_HTTP_RESULT_LOST", supervisor: failure.capture(error).code }));
    return recorded;
  }
}
