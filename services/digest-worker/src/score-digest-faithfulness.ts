/** Score digest summaries against capped and full source windows. */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeTraceContext } from "@idhazh/common-contracts";
import type { OperationMetadata } from "@idhazh/common-contracts";
import {
  BINDING_ENV,
  Binding,
  GROUP,
  LEASE_HEADER,
  SCORE_PATH,
  ScoreRequest,
  ScoreResult,
} from "@idhazh/faithfulness-scorer";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { z } from "zod";
import { measureDigestOperations } from "./measure-digest-operations";
import { observeDigestFaithfulness } from "./observe-digest-faithfulness";
import { createDigestTrace } from "./record-digest-trace";

const DigestScorerResponseSettingsSchema = z.object({
  evaluation: z.object({ max_window_response_bytes: z.int().positive() }),
});
const DigestEvaluationSettingsSchema = z.looseObject({
  evaluation: z.looseObject({
    chunk_words: z.int().positive(),
    chunk_overlap_words: z.int().nonnegative(),
  }).superRefine((settings, context) => {
    if (settings.chunk_overlap_words >= settings.chunk_words) {
      context.addIssue({
        code: "custom",
        path: ["chunk_overlap_words"],
        message: "Must be smaller than chunk_words",
      });
    }
  }),
});

export type DigestEvaluationSettings = z.infer<typeof DigestEvaluationSettingsSchema>["evaluation"];

export interface DigestFaithfulnessScorer {
  score(sourceText: string, summaryText: string, signal: AbortSignal, itemId?: string): Promise<number>;
}

export class DigestFaithfulnessUnavailable extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = "DigestFaithfulnessUnavailable";
  }
}

export function createDigestFaithfulnessRequest(
  origin: string,
  binding: z.infer<typeof Binding>,
  sourceText: string,
  summaryText: string,
  signal: AbortSignal,
  operation?: OperationMetadata,
) {
  const body = ScoreRequest.parse({ source_text: sourceText, summary_text: summaryText });
  return {
    url: new URL(SCORE_PATH, origin),
    init: {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "identity",
        [LEASE_HEADER]: binding.lease,
        ...(operation === undefined ? {} : writeTraceContext(operation)),
      },
      body: JSON.stringify(body),
      redirect: "error" as const,
      proxy: "",
      signal: AbortSignal.any([
        signal,
        AbortSignal.timeout(binding.request_timeout_ms),
      ]),
    },
  };
}

export async function readDigestFaithfulnessResponse(
  response: Response,
  signal: AbortSignal,
  maxResponseBytes: number,
  timing?: { now?: () => number; onBodyDuration: (elapsedMs: number) => void },
): Promise<number> {
  if (response.status !== 200) {
    throw new DigestFaithfulnessUnavailable(
      `Faithfulness scoring returned HTTP ${response.status}`,
    );
  }
  try {
    const now = timing?.now ?? (() => performance.now());
    const bodyStarted = now();
    const payload = await readOwnedResponse(response, maxResponseBytes, () => {
      timing?.onBodyDuration(Math.max(0, now() - bodyStarted));
    });
    const result = ScoreResult.parse(payload);
    return result.score;
  } catch (error) {
    signal.throwIfAborted();
    throw new DigestFaithfulnessUnavailable(
      "Faithfulness scoring returned an invalid response",
      error,
    );
  }
}

export async function requestDigestFaithfulness(input: {
  request: ReturnType<typeof createDigestFaithfulnessRequest>;
  signal: AbortSignal;
  maxResponseBytes: number;
  transport?: DigestFaithfulnessTransport;
  onResponse?: (response: Response) => void;
  onHttpDuration?: (elapsedMs: number) => void;
  now?: () => number;
}): Promise<number> {
  const now = input.now ?? (() => performance.now());
  const started = now();
  let response: Response;
  let fetchMs: number;
  try {
    response = await (input.transport ?? fetch)(input.request.url, input.request.init);
    fetchMs = Math.max(0, now() - started);
    input.onResponse?.(response);
  } catch (error) {
    input.signal.throwIfAborted();
    throw new DigestFaithfulnessUnavailable(
      `Faithfulness scoring did not answer (${error instanceof Error ? error.name : "error"})`, error,
    );
  }
  if (response.status !== 200) {
    input.onHttpDuration?.(fetchMs);
    return readDigestFaithfulnessResponse(response, input.signal, input.maxResponseBytes);
  }
  return readDigestFaithfulnessResponse(response, input.signal, input.maxResponseBytes, {
    now, onBodyDuration: bodyMs => input.onHttpDuration?.(fetchMs + bodyMs),
  });
}

export type DigestFaithfulnessTransport = (
  url: URL, init: ReturnType<typeof createDigestFaithfulnessRequest>["init"],
) => Promise<Response>;

export async function readDigestEvaluationSettings(root: string): Promise<DigestEvaluationSettings> {
  const raw = JSON.parse(await readFile(join(root, "config", "idhazh.json"), "utf8")) as unknown;
  const parsed = DigestEvaluationSettingsSchema.safeParse(raw);
  if (!parsed.success) throw new Error("Committed digest evaluation settings are invalid");
  return parsed.data.evaluation;
}

function parseBinding(raw: string): z.infer<typeof Binding> {
  const parsed = Binding.safeParse(JSON.parse(raw) as unknown);
  if (!parsed.success) {
    const fields = parsed.error.issues.map(issue => issue.path.join(".") || "binding").join(", ");
    throw new Error(`${BINDING_ENV} is invalid: ${fields}`);
  }
  return parsed.data;
}

export async function createDigestFaithfulnessScorer(
  root: string,
  rawBinding: string | undefined,
  operation?: OperationMetadata,
  onUnmeasuredScore?: () => void,
  observations?: ReturnType<typeof measureDigestOperations>,
  trace?: ReturnType<typeof createDigestTrace>,
  transport?: DigestFaithfulnessTransport,
): Promise<DigestFaithfulnessScorer | undefined> {
  if (rawBinding === undefined) return undefined;
  const binding = parseBinding(rawBinding);
  const rawSettings = JSON.parse(await readFile(join(root, "config", "idhazh.json"), "utf8")) as unknown;
  const maxResponseBytes = DigestScorerResponseSettingsSchema.parse(rawSettings).evaluation.max_window_response_bytes;
  const listener = await loadHonoSettings(root, GROUP);
  const origin = apiOrigin(listener);
  return {
    async score(sourceText, summaryText, signal, itemId) {
      signal.throwIfAborted();
      const execute = async (
        requestOperation: OperationMetadata | undefined, received?: (response: Response) => void,
        onHttpDuration?: (elapsedMs: number) => void,
      ) => {
        const request = createDigestFaithfulnessRequest(origin, binding, sourceText, summaryText, signal, requestOperation);
        return requestDigestFaithfulness({ request, signal, maxResponseBytes, onResponse: received, onHttpDuration, transport });
      };
      if (operation === undefined || observations === undefined) {
        onUnmeasuredScore?.();
        if (trace !== undefined) {
          const result = await trace.run(async requestOperation => ({
            value: await execute(requestOperation), outcome: "ok",
          }), signal, "score", itemId);
          return result.value;
        }
        return execute(operation);
      }
      return observeDigestFaithfulness({ operation, observations, signal, execute, trace, itemId });
    },
  };
}

function splitFaithfulnessWords(text: string): string[] {
  return text.split(/[\p{White_Space}\u001c-\u001f]+/u).filter(Boolean);
}

export function planDigestFaithfulnessWindows(
  text: string,
  chunkWords: number,
  overlapWords: number,
): string[] {
  if (
    !Number.isSafeInteger(chunkWords)
    || chunkWords < 1
    || !Number.isSafeInteger(overlapWords)
    || overlapWords < 0
    || overlapWords >= chunkWords
  ) throw new Error("Digest faithfulness window settings are invalid");

  const words = splitFaithfulnessWords(text);
  if (words.length === 0) return [];
  if (words.length <= chunkWords) return [text];
  const step = chunkWords - overlapWords;
  const lastStart = words.length - chunkWords;
  const starts: number[] = [];
  for (let start = 0; start <= lastStart; start += step) starts.push(start);
  if (starts[starts.length - 1] !== lastStart) starts.push(lastStart);
  return starts.map(start => words.slice(start, start + chunkWords).join(" "));
}

async function scoreOverDigestWindows(
  scorer: DigestFaithfulnessScorer,
  sourceText: string,
  summaryText: string,
  settings: DigestEvaluationSettings,
  signal: AbortSignal,
  itemId?: string,
): Promise<number> {
  const windows = planDigestFaithfulnessWindows(
    sourceText,
    settings.chunk_words,
    settings.chunk_overlap_words,
  );
  if (windows.length === 0) return 0;
  let maximum = 0;
  for (const window of windows) {
    signal.throwIfAborted();
    maximum = Math.max(maximum, await scorer.score(window, summaryText, signal, itemId));
  }
  return maximum;
}

export async function scoreDigestFaithfulness(input: {
  scorer: DigestFaithfulnessScorer;
  seenText: string;
  fullText: string;
  summaryText: string;
  settings: DigestEvaluationSettings;
  signal: AbortSignal;
  itemId?: string;
}): Promise<readonly [number, number]> {
  const seen = await scoreOverDigestWindows(
    input.scorer,
    input.seenText,
    input.summaryText,
    input.settings,
    input.signal,
    input.itemId,
  );
  if (input.seenText === input.fullText) return [seen, seen];
  const full = await scoreOverDigestWindows(
    input.scorer,
    input.fullText,
    input.summaryText,
    input.settings,
    input.signal,
    input.itemId,
  );
  return [seen, full];
}
