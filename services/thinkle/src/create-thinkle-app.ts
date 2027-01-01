/** Which routes does the Thinkle listener mount, and how is each command answered or refused? */
import { randomInt } from "node:crypto";
import { Hono } from "hono";
import type { Context } from "hono";
import { z } from "zod";
import { createChildContext, createRootContext, readTraceContext, writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import type { ApiApplication, ApiBindings } from "@idhazh/serve-pipeline-apis/app";
import { CommandBodyError, readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { createThinkleEvent, type ThinkleEvent } from "./create-thinkle-event";
import {
  GET_THINKLE_HEALTH_PATH, JUDGE_THINKLES_PATH, PICK_THINKLE_PATH, RANK_CANDIDATES_PATH, SCREEN_THINKLES_PATH,
  WRITE_THINKLES_PATH,
} from "./declare-api-paths";
import {
  JudgeThinklesRequestSchema, PickThinkleRequestSchema, RankThinkleRequestSchema, ReplyRefused, ScreenThinkleRequestSchema,
  THINKLE_API_VERSION, THINKLE_REFUSALS, ThinkleDraftSchema, ThinkleHealthSchema, ThinkleJudgementSchema,
  ThinklePickSchema, ThinkleRankingSchema, ThinkleRefusalSchema, ThinkleScreenSchema, WriteThinklesRequestSchema,
  type ThinkleRefusalCode,
} from "./declare-thinkle-contracts";
import type { Generate } from "./generate-thinkle-reply";
import { checkKnownAnswers, judgeThinkle, refusedDraft } from "./judge-thinkles";
import type { ThinkleConfig } from "./load-thinkle-config";
import { pickByCode, pickThinkle, shuffle as randomShuffle, type Shuffle } from "./pick-thinkle";
import { rankThinkleCandidates } from "./rank-thinkle-candidates";
import { readDayStories, readHotList, readRecentPicks } from "./read-thinkle-inputs";
import { screenThinkles } from "./screen-thinkles";
import { buildWriterInstructions, writeThinkle } from "./write-thinkles";

export type ThinkleAppInputs = {
  root: string;
  config: ThinkleConfig;
  /** Null when the job holds no model server. */
  generate: Generate | null;
  now?: () => number;
  shuffle?: Shuffle;
  writeEvent?: (event: ThinkleEvent) => void;
};

class ModelUnavailable extends Error {}

const NO_STORE = { "Cache-Control": "no-store" } as const;

function operationContext(request: Request): OperationMetadata {
  const parent = readTraceContext({
    traceparent: request.headers.get("traceparent") ?? undefined,
    tracestate: request.headers.get("tracestate") ?? undefined,
  });
  return parent === undefined ? createRootContext() : createChildContext(parent);
}

function refusalCode(error: unknown): ThinkleRefusalCode {
  if (error instanceof CommandBodyError) return error.status === 413 ? "THINKLE_BODY_TOO_LARGE" : "THINKLE_INVALID_REQUEST";
  if (error instanceof ModelUnavailable) return "THINKLE_MODEL_UNAVAILABLE";
  if (error instanceof ReplyRefused || error instanceof SyntaxError) return "THINKLE_REPLY_REFUSED";
  return "THINKLE_OPERATION_FAILED";
}

const causeOf = (error: unknown): string[] => [error instanceof Error ? error.name.slice(0, 80) : "Unknown"];

export function createThinkleApp(input: ThinkleAppInputs): ApiApplication {
  const { root, config, generate } = input;
  const { settings, prompts, examples } = config;
  const now = input.now ?? Date.now;
  const shuffle = input.shuffle ?? randomShuffle;
  const emit = input.writeEvent ?? writeEventLine;
  const app = new Hono<{ Bindings: ApiBindings }>({ strict: true });
  const notAllowed = (c: Context, allow: string) =>
    c.json({ error: "Method not allowed" }, 405, { Allow: allow, ...NO_STORE });

  function answerCommand<Command>(
    path: string, request: z.ZodType<Command>, result: z.ZodType,
    handle: (command: Command, operation: OperationMetadata, signal: AbortSignal) => Promise<unknown>,
  ) {
    app.all(path, async c => {
      if (c.req.method !== "POST") return notAllowed(c, "POST");
      const started = performance.now();
      const operation = operationContext(c.req.raw);
      const headers = { ...NO_STORE, ...writeTraceContext(operation) };
      const refuse = (code: ThinkleRefusalCode, error: unknown) => {
        emit(createThinkleEvent("thinkle_failed", operation, {
          code, cause: causeOf(error), duration_ms: performance.now() - started,
        }));
        const refusal = ThinkleRefusalSchema.parse({ version: THINKLE_API_VERSION, status: "refused", code });
        return c.json(refusal, THINKLE_REFUSALS[code], headers);
      };
      let command: Command;
      try {
        command = request.parse(await readOperatorCommand(c.req.raw, settings.api.max_request_bytes, {
          ms: settings.api.body_read_timeout_ms, onCleanupError: () => {},
        }));
      } catch (error) {
        const invalid = error instanceof SyntaxError || error instanceof z.ZodError;
        return refuse(invalid ? "THINKLE_INVALID_REQUEST" : refusalCode(error), error);
      }
      try {
        return c.json(result.parse(await handle(command, operation, c.req.raw.signal)) as object, 200, headers);
      } catch (error) {
        return refuse(refusalCode(error), error);
      }
    });
  }

  answerCommand(RANK_CANDIDATES_PATH, RankThinkleRequestSchema, ThinkleRankingSchema, async ({ date }, operation) => {
    const started = performance.now();
    const ranking = rankThinkleCandidates({
      date, settings, nowMs: now(),
      items: await readDayStories(root, date),
      hot: await readHotList(root),
      recentPicks: await readRecentPicks(root, date, settings.repeat_days),
    });
    emit(createThinkleEvent("thinkle_ranked", operation, {
      items_in_day: ranking.items_in_day, items_set_aside: ranking.items_set_aside,
      items_sent: ranking.candidates.length, duration_ms: performance.now() - started,
    }));
    return ranking;
  });

  answerCommand(SCREEN_THINKLES_PATH, ScreenThinkleRequestSchema, ThinkleScreenSchema, async ({ offers }, operation, signal) => {
    if (generate === null) throw new ModelUnavailable();
    const started = performance.now();
    const screen = await screenThinkles({ offers, prompt: prompts.screen, settings, generate, shuffle, signal });
    emit(createThinkleEvent("thinkle_screened", operation, {
      screened: screen.screened, kept: screen.kept.length, failed_batches: screen.failed_batches,
      duration_ms: performance.now() - started,
    }));
    return screen;
  });

  answerCommand(PICK_THINKLE_PATH, PickThinkleRequestSchema, ThinklePickSchema, async ({ items }, operation, signal) => {
    const started = performance.now();
    let pick;
    if (settings.pick_by === "model" && generate !== null) {
      try {
        pick = await pickThinkle({ items, prompt: prompts.pick, settings, generate, shuffle, signal });
      } catch (error) {
        if (signal.aborted) throw error;
        emit(createThinkleEvent("thinkle_failed", operation, {
          code: refusalCode(error), cause: causeOf(error), duration_ms: performance.now() - started,
        }));
      }
    }
    pick ??= pickByCode(items, settings.picks);
    emit(createThinkleEvent("thinkle_picked", operation, {
      picked_by: pick.picked_by, picks: pick.picks.length, duration_ms: performance.now() - started,
    }));
    return pick;
  });

  answerCommand(WRITE_THINKLES_PATH, WriteThinklesRequestSchema, ThinkleDraftSchema, async (command, operation, signal) => {
    if (generate === null) throw new ModelUnavailable();
    const started = performance.now();
    const example = examples[randomInt(examples.length)]!;
    const draft = await writeThinkle({
      request: command, system: buildWriterInstructions(prompts.world, prompts.write, example), settings, generate, signal,
    });
    emit(createThinkleEvent("thinkle_written", operation, {
      item_id: draft.item_id, reasoning: command.reasoning, rewrite: command.real_names.length > 0,
      duration_ms: performance.now() - started,
    }));
    return draft;
  });

  // Checked once a listener, before its first verdict is believed.
  let knownAnswers: Promise<boolean> | null = null;
  answerCommand(JUDGE_THINKLES_PATH, JudgeThinklesRequestSchema, ThinkleJudgementSchema, async (command, operation, signal) => {
    if (generate === null) throw new ModelUnavailable();
    const started = performance.now();
    const inputs = { prompts, settings, generate, signal };
    knownAnswers ??= checkKnownAnswers(inputs).catch(error => { knownAnswers = null; throw error; });
    const judgement = await knownAnswers
      ? await judgeThinkle(command, inputs) : refusedDraft("judge_failed", "known_answers");
    emit(createThinkleEvent("thinkle_judged", operation, {
      item_id: command.item.item_id, status: judgement.status, block_reason: judgement.block_reason,
      real_names: judgement.real_names.length, duration_ms: performance.now() - started,
    }));
    return judgement;
  });

  app.all(GET_THINKLE_HEALTH_PATH, c => c.req.method !== "GET" ? notAllowed(c, "GET")
    : c.json(ThinkleHealthSchema.parse({ version: THINKLE_API_VERSION, status: "ok", model_bound: generate !== null }),
      200, NO_STORE));

  app.notFound(c => c.json({ code: "NOT_FOUND" }, 404, NO_STORE));

  return {
    maxRequestBodyBytes: settings.api.max_request_bytes,
    idleTimeoutMode: "bounded",
    fetch: (request, bindings) => app.fetch(request, bindings),
    close: async () => undefined,
  };
}
