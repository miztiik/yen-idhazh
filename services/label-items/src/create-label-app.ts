/** Which loopback routes let a person draw, judge and record labels, and run the reference tools? */
import { join } from "node:path";
import { Hono } from "hono";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { z } from "zod";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import {
  HEALTH_PATH, HealthResponseSchema, ITEM_PATH, ItemRequestSchema, ItemResponseSchema, LABEL_API_VERSION, QUEUE_PATH,
  QueueRequestSchema, QueueResponseSchema, RECORD_PATH, RecordRequestSchema, RecordResponseSchema, REFERENCE_PATH,
  ReferenceRequestSchema, ReferenceResponseSchema, RefusalSchema,
} from "./declare-label-api";
import type { RefusalCodeSchema } from "./declare-label-api";
import type { LabelSettings } from "./declare-label-settings";
import type { DrawnRow } from "./draw-label-queue";
import { RefusedError } from "./format-report";
import { openLabelQueue } from "./open-label-queue";
import type { LabelQueue } from "./open-label-queue";
import { isRecorded, labelFor, LABELS_PATH, readRecordedLabels, recordLabel } from "./record-label";
import { runReferenceCommand } from "./run-reference-command";

type Route = Context<{ Bindings: ApiBindings }>;
type Served = { row: DrawnRow; drawId: string; at: number };
const headers = { "Cache-Control": "no-store" };

class Refusal extends Error {
  constructor(readonly code: z.infer<typeof RefusalCodeSchema>, readonly status: ContentfulStatusCode, message = "") {
    super(message);
  }
}

export function createLabelApp(input: { root: string; settings: LabelSettings }): ApiApplication {
  const { root, settings } = input;
  const labelsPath = join(root, LABELS_PATH);
  // One item per labeller at a time, so a row is recorded only for an item shown, and its time is measured here.
  const served = new Map<string, Served>();
  let sitting: { key: string; queue: Promise<LabelQueue> } | undefined;
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });

  function open(draw_id: string | undefined, evidence: string | undefined): Promise<LabelQueue> {
    const key = JSON.stringify([draw_id ?? "", evidence ?? ""]);
    if (sitting?.key !== key) sitting = { key, queue: openLabelQueue({ root, drawId: draw_id, evidence }) };
    const held = sitting;
    held.queue.catch(() => {
      if (sitting === held) sitting = undefined;
    });
    return held.queue;
  }

  async function body<Schema extends z.ZodType>(c: Route, schema: Schema): Promise<z.infer<Schema>> {
    c.env?.disableIdleTimeout?.();
    let raw: unknown;
    try {
      raw = await readOperatorCommand(c.req.raw, settings.max_body_bytes, {
        ms: settings.body_read_timeout_ms, onCleanupError: () => {},
      });
    } catch (error) {
      if (error instanceof CommandBodyError) {
        throw new Refusal(error.status === 413 ? "BODY_TOO_LARGE" : "INVALID_REQUEST", error.status);
      }
      if (error instanceof SyntaxError) throw new Refusal("INVALID_REQUEST", 400);
      throw error;
    }
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw new Refusal("INVALID_REQUEST", 422);
    return parsed.data;
  }

  app.get(HEALTH_PATH, c => c.json(HealthResponseSchema.parse({ version: LABEL_API_VERSION, status: "ok" }), 200, headers));

  app.post(QUEUE_PATH, async c => {
    const request = await body(c, QueueRequestSchema);
    const queue = await open(request.draw_id, request.evidence);
    return c.json(QueueResponseSchema.parse({
      version: LABEL_API_VERSION, draw_id: queue.drawId, scorer_version: queue.scorer, queued: queue.queue.length,
      lines: queue.lines,
    }), 200, headers);
  });

  app.post(ITEM_PATH, async c => {
    const request = await body(c, ItemRequestSchema);
    const queue = await open(request.draw_id, request.evidence);
    if (!queue.labellers.includes(request.labeller)) throw new Refusal("UNKNOWN_LABELLER", 422);
    const done = await readRecordedLabels(labelsPath);
    const index = queue.queue.findIndex(row => !isRecorded(done, row.label_id, request.labeller)
      && !request.skip.includes(row.label_id) && queue.evidence.get(row.label_id)!.item !== null);
    const row = queue.queue[index];
    if (row === undefined) served.delete(request.labeller);
    else served.set(request.labeller, { row, drawId: queue.drawId, at: performance.now() });
    const found = row === undefined ? null : queue.evidence.get(row.label_id)!.item!;
    return c.json(ItemResponseSchema.parse({
      version: LABEL_API_VERSION, draw_id: queue.drawId,
      item: row === undefined ? null : {
        label_id: row.label_id, position: index + 1, total: queue.queue.length, date: row.date,
        source_url: row.source_url, title: row.title, premise: found!.premise, summary: found!.summary,
      },
    }), 200, headers);
  });

  app.post(RECORD_PATH, async c => {
    const request = await body(c, RecordRequestSchema);
    const held = served.get(request.labeller);
    if (held?.row.label_id !== request.label_id) throw new Refusal("NOT_SERVED", 409);
    served.delete(request.labeller);
    const written = await recordLabel(labelsPath, labelFor(held.row, {
      drawId: held.drawId, labeller: request.labeller, tag: request.tag, note: request.note,
      seconds: (performance.now() - held.at) / 1000,
    }));
    return c.json(RecordResponseSchema.parse({ version: LABEL_API_VERSION, written }), 200, headers);
  });

  app.post(REFERENCE_PATH, async c => {
    const command = await body(c, ReferenceRequestSchema);
    const answer = await runReferenceCommand(command, root);
    return c.json(ReferenceResponseSchema.parse({ version: LABEL_API_VERSION, ...answer }), 200, headers);
  });

  const refuse = (c: Route, refusal: Refusal) => c.json(RefusalSchema.parse({
    version: LABEL_API_VERSION, code: refusal.code, message: refusal.message || undefined,
  }), refusal.status, headers);
  app.notFound(c => refuse(c, new Refusal("NOT_FOUND", 404)));
  app.onError((error, c) => {
    if (error instanceof Refusal) return refuse(c, error);
    if (error instanceof RefusedError) return refuse(c, new Refusal("REFUSED", 422, error.message));
    writeEventLine({ event: "label_api_operation_failed", reason: error.message.slice(0, 300) });
    return refuse(c, new Refusal("OPERATION_FAILED", 500));
  });

  return {
    maxRequestBodyBytes: settings.max_body_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings ?? {}),
    close: async () => served.clear(),
  };
}
