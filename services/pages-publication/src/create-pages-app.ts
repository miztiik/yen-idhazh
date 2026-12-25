/** Which routes does the publication listener mount? */
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { answerCommand, NO_STORE } from "./answer-command";
import { answerDecidePublication } from "./answer-decide-publication";
import { answerRecordPublication } from "./answer-record-publication";
import type { GitRun } from "./compare-published-code";
import type { GhRun } from "./create-gh-evidence-source";
import { writePagesEvent } from "./create-pages-event";
import type { PagesDiagnosticEvent } from "./create-pages-event";
import {
  DECIDE_PUBLICATION_PATH, GET_PAGES_HEALTH_PATH, GET_PAGES_SCHEMA_PATH, RECORD_PUBLICATION_PATH,
} from "./declare-api-paths";
import {
  DecidePublicationRequestSchema, DecidePublicationResultSchema, PAGES_CONTRACT_VERSION, PagesHealthSchema,
  PagesRefusalSchema, RecordPublicationRequestSchema, RecordPublicationResultSchema,
} from "./declare-publication-contracts";
import type { PagesConfig } from "./load-pages-config";
import type { RecordTarget } from "./record-publication";

export type PagesAppInputs = {
  config: PagesConfig;
  gh: GhRun;
  git: GitRun;
  record: Omit<RecordTarget, "git">;
  writeEvent?: (event: PagesDiagnosticEvent) => void;
};

export function createPagesApp(input: PagesAppInputs): ApiApplication {
  const { config } = input;
  const write = input.writeEvent ?? writeEventLine;
  const emit = (event: PagesDiagnosticEvent) => writePagesEvent(config.logging, write, event);
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const notAllowed = (c: Context) => c.json({ error: "Method not allowed" }, 405, { Allow: "GET", ...NO_STORE });

  app.all(GET_PAGES_HEALTH_PATH, c => c.req.method !== "GET" ? notAllowed(c) : c.json(PagesHealthSchema.parse({
    version: PAGES_CONTRACT_VERSION, status: "ok",
    limits: { max_request_bytes: config.max_request_bytes, body_read_timeout_ms: config.body_read_timeout_ms },
  }), 200, NO_STORE));

  app.all(GET_PAGES_SCHEMA_PATH, c => c.req.method !== "GET" ? notAllowed(c) : c.json({
    version: PAGES_CONTRACT_VERSION,
    decide: {
      request: z.toJSONSchema(DecidePublicationRequestSchema),
      result: z.toJSONSchema(DecidePublicationResultSchema),
    },
    record: {
      request: z.toJSONSchema(RecordPublicationRequestSchema),
      result: z.toJSONSchema(RecordPublicationResultSchema),
    },
    refusal: z.toJSONSchema(PagesRefusalSchema),
  }, 200, NO_STORE));

  app.all(DECIDE_PUBLICATION_PATH, answerCommand({
    config, emit, request: DecidePublicationRequestSchema, failure: "PAGES_DECISION_FAILED",
    handle: answerDecidePublication(input),
  }));

  app.all(RECORD_PUBLICATION_PATH, answerCommand({
    config, emit, request: RecordPublicationRequestSchema, failure: "PAGES_RECORD_FAILED",
    handle: answerRecordPublication({ ...input.record, git: input.git }),
  }));

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, NO_STORE));
  app.onError(error => { throw error; });

  return {
    maxRequestBodyBytes: config.max_request_bytes,
    idleTimeoutMode: "per_request_opt_out",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}
