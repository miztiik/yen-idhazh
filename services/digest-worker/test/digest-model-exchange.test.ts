import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import type { ModelTransport } from "@idhazh/model-guardrails/model-runtime";
import { extractDigestVisualElements } from "@idhazh/visuals";
import {
  buildDigestSummaryRequest,
  buildDigestVisualRequest,
  buildDigestStaticRequestDefinitions,
  createDigestModelExchange,
  digestCachePrompt,
  requestDigestSummary,
} from "../src/digest-model-exchange";
import type { DigestModelReply } from "../src/digest-model-exchange";
import { prepareDigestVisualCandidates } from "../src/prepare-digest-visual-candidates";
import { buildDigestVisualDecision } from "../src/build-digest-visual-decision";
import { addDigestVisualCall, buildDigestSummary } from "../src/build-digest-summary";
import { measureDigestModelCalls } from "../src/measure-digest-model-calls";
import { createDigestWorkEvents } from "../src/record-digest-work-events";
import { serializeVisualData, VisualsConfigSchema } from "@idhazh/visuals";
import { VisualDataSchema } from "@idhazh/common-contracts/schemas/visual-data";

const root = resolve(import.meta.dir, "../../../");

function articleOf(text: string) {
  const canonical_url = "https://example.test/wind";
  const url_key = deriveUrlKey(canonical_url);
  return ArticleSchema.parse({
    item_id: deriveDigestItemId(url_key),
    url_key,
    source_url: canonical_url,
    canonical_url,
    source_id: "feed-a",
    tier: 1,
    section_id: null,
    tags: [],
    rank_score: 1,
    title: "Wind output rises",
    title_source: "feed",
    text,
    word_count: text.split(/\s+/u).length,
    source_word_count: text.split(/\s+/u).length,
    token_count: 20,
    fetched_at: "2026-12-18T12:00:00Z",
    status: "ok",
    extractor_version: "extract-v1",
    sanitizer_version: "sanitize-v1",
  });
}

function modelReply(content: unknown): Record<string, unknown> {
  return {
    choices: [{
      finish_reason: "stop",
      message: { content: JSON.stringify(content), reasoning_content: null },
    }],
    usage: { prompt_tokens: 90, completion_tokens: 42 },
    timings: { prompt_ms: 20, predicted_ms: 30, cache_n: 25 },
  };
}

test("summary request keeps article text untrusted and constrains current classification", async () => {
  const exchange = await createDigestModelExchange(root);
  const article = articleOf("Wind output reached 1,000 MW in 2023 and 1,200 MW in 2024.");
  const payload = buildDigestSummaryRequest({ exchange, article });
  const messages = payload.messages as { role: string; content: string }[];
  const format = payload.response_format as {
    json_schema: { name: string; strict: boolean; schema: Record<string, unknown> };
  };
  const schema = format.json_schema.schema;

  expect(payload.model).toBe(exchange.runtime.modelId);
  expect(messages[1]!.content).toContain("<<<UNTRUSTED_SOURCE_TEXT>>>");
  expect(messages[1]!.content).toContain(article.text!);
  expect(format.json_schema.name).toBe("digest_summary");
  expect(format.json_schema.strict).toBe(true);
  expect(schema).toHaveProperty("properties.classification");
  expect(payload.cache_prompt).toBe(exchange.runtime.cachePrompt);
});

test("static request definitions describe both configured turns without article evidence", async () => {
  const exchange = await createDigestModelExchange(root);
  const definitions = buildDigestStaticRequestDefinitions(exchange);
  expect(definitions.promptVariants[0]![0]!.content).toBe(exchange.summarySystem);
  expect(definitions.schemas[0]).toHaveProperty("properties.classification");
  if (exchange.visuals.enabled_kinds.includes("chart") && exchange.visuals.enabled_types.length > 0) {
    expect(definitions.promptVariants).toHaveLength(2);
    expect(definitions.schemas[1]).toHaveProperty("properties.visual");
    expect(JSON.stringify(definitions)).not.toContain("Wind output reached");
  }
});

test("summary reply is parsed through the configured model boundary", async () => {
  let stanceAxes: { id: string; decline_id: string }[] = [];
  let articleKind = "";
  let sentiment = "";
  let observedUrl = "";
  let observedTimeout = 0;
  const transport: ModelTransport = async (url, _payload, timeoutMs) => {
    observedUrl = url;
    observedTimeout = timeoutMs;
    return modelReply({
      title: "Wind output rises",
      summary: "Wind output reached 1,000 MW in 2023 and 1,200 MW in 2024.",
      classification: {
        article_kind: articleKind,
        sentiment,
        stances: Object.fromEntries(stanceAxes.map(axis => [
          axis.id,
          axis.decline_id,
        ])),
      },
    });

  };
  const exchange = await createDigestModelExchange(root, transport);
  stanceAxes = exchange.taxonomy.stance_axes;
  articleKind = exchange.taxonomy.article_kinds[0]!.id;
  sentiment = exchange.taxonomy.sentiments[0]!.id;
  const article = articleOf("Wind output reached 1,000 MW in 2023 and 1,200 MW in 2024.");
  const result = await requestDigestSummary({
    exchange,
    article,
    signal: new AbortController().signal,
  });

  expect(observedUrl).toBe(`${exchange.runtime.baseUrl}/v1/chat/completions`);
  expect(observedTimeout).toBe(exchange.runtime.timeoutMs);
  expect(result.reply.prompt_tokens).toBe(90);
  expect(result.reply.cached_tokens).toBe(25);
  expect(result.draft).toMatchObject({
    title: "Wind output rises",
    classification: { article_kind: "report", sentiment: "positive" },
  });
});

test("Work counts received completions, including refused content, without counting missing replies or counters", async () => {
  const measured = measureDigestModelCalls();
  const signal = new AbortController().signal;
  const article = articleOf("Measured wind output rose in both years.");
  const reply = modelReply({ title: "Wind rises", summary: "Text will not be admitted." });
  const exchange = await createDigestModelExchange(root, async () => {
    throw new DOMException("No result", "TimeoutError");
  });
  exchange.observeModelCall = measured.observe;
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "model_timed_out" });
  exchange.transport = async () => ({ ...reply, model: "foreign-model" });
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toThrow("identity differs");
  expect(measured.totals()).toEqual({});

  exchange.transport = async () => ({
    ...reply, choices: [{ finish_reason: "length", message: { content: "Incomplete JSON" } }],
  });
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "output_truncated" });
  expect(measured.totals()).toEqual({ model_calls: 1, tokens_in: 90, tokens_out: 42, model_seconds: 0.05 });
  exchange.transport = async () => ({
    ...reply, usage: { prompt_tokens: 11 }, timings: { prompt_ms: 0, predicted_ms: 2 },
  });
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "bad_shape" });
  expect(measured.totals()).toEqual({ model_calls: 2, tokens_in: 101, tokens_out: null, model_seconds: 0.052 });
  exchange.transport = async () => ({ choices: reply.choices, usage: { prompt_tokens: 0, completion_tokens: 0 } });
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "bad_shape" });
  expect(measured.totals()).toEqual({ model_calls: 3, tokens_in: 101, tokens_out: null, model_seconds: null });
});

test("a waiting record names the in-flight call and stops when it settles on cancellation", async () => {
  const article = articleOf("This source text must not reach the Work log.");
  const { promise: waiting, resolve: sawWait } = Promise.withResolvers<void>();
  const lines: string[] = [];
  const events = createDigestWorkEvents({
    runId: "2026-12-18-1", shard: 0, item_lines: false, stage_lines: true, waiting_heartbeat_seconds: 1,
    write: line => {
      lines.push(line);
      if (JSON.parse(line).name === "model.waiting") sawWait();
    },
  });
  const cancellation = new AbortController();
  const signal = cancellation.signal;
  const costs = measureDigestModelCalls();
  const exchange = await createDigestModelExchange(root, async () => {
    await Promise.race([waiting, new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    })]);
    cancellation.abort();
    return modelReply({ title: "Unsettled", summary: "This reply also stays private." });
  });
  const address = { item_id: article.item_id, item_index: 0 };
  exchange.observeModelCall = costs.observe;
  exchange.startModelCall = call => events.startCall(address, call, signal);
  exchange.reportModelCall = (observation, capture) => events.callDone(address, observation, capture);
  const guard = setTimeout(() => cancellation.abort(new Error("Work heartbeat did not fire")), 20_000);
  try {
    await expect(requestDigestSummary({ exchange, article, signal })).rejects.toThrow();
    await Bun.sleep(1100);
  } finally {
    clearTimeout(guard);
  }
  const records = lines.map(line => JSON.parse(line));
  expect(records.map(record => record.name)).toEqual(["model.waiting", "stage.done"]);
  expect(records[0]).toMatchObject({ v: "1", src: "summarize", call: "summary", ...address });
  expect(records[1]).toMatchObject({ call: "summary", summary_input_tokens: 90, ...address });
  expect(lines.join("")).not.toContain(article.text!);
  expect(lines.join("")).not.toContain("This reply also stays private.");
  expect(costs.totals()).toMatchObject({ model_calls: 1, model_seconds: 0.05 });
});

test("moving the configured loopback model address moves the Worker request", async () => {
  const checkout = await mkdtemp(join(tmpdir(), "digest-model-config-"));
  try {
    const config = join(checkout, "config");
    const source = join(root, "config");
    const app = await Bun.file(join(source, "idhazh.json")).json();
    const names: string[] = ["taxonomy.json", app.models_file, app.prompt_files.write_digest_summary,
      app.prompt_files.classify_digest_editorial, app.prompt_files.plan_visual];
    await Promise.all(names.map(async name => {
      const path = join(config, name);
      await mkdir(dirname(path), { recursive: true });
      await copyFile(join(source, name), path);
    }));
    const observed: string[] = [];
    for (const base of ["http://127.0.0.1:18880", "http://127.0.0.1:18881"]) {
      await writeFile(join(config, "idhazh.json"), JSON.stringify({ ...app, model_server: { base_url: base } }));
      const exchange = await createDigestModelExchange(checkout, async url => {
        observed.push(url);
        throw new Error("Model server returned HTTP 503");
      });
      const result = await buildDigestSummary({
        exchange, article: articleOf("Measured wind output rose in both years."), attempt: 1,
        generatedAt: "2026-12-18T12:00:00Z", signal: new AbortController().signal,
      });
      expect(result.summary.failure_code).toBe("model_refused");
    }
    expect(observed).toEqual([
      "http://127.0.0.1:18880/v1/chat/completions", "http://127.0.0.1:18881/v1/chat/completions",
    ]);
  } finally { await rm(checkout, { recursive: true, force: true }); }
});

test("a recorded summary retains the completed call costs and output identity", async () => {
  const initial = await createDigestModelExchange(root);
  const response = {
    title: "Wind output rises",
    summary: "Wind output increased over two years, with the largest reported figure reached in 2024.",
    classification: {
      article_kind: initial.taxonomy.article_kinds[0]!.id,
      sentiment: initial.taxonomy.sentiments[0]!.id,
      stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
    },
  };
  const exchange = { ...initial, transport: async () => modelReply(response) };
  const article = articleOf("Wind output reached 1,000 MW in 2023 and 1,200 MW in 2024.");
  const result = await buildDigestSummary({
    article, exchange, attempt: 1, generatedAt: "2026-12-18T12:10:00Z",
    signal: new AbortController().signal,
  });
  expect(result.summary).toMatchObject({
    item_id: article.item_id, status: "ok", title: response.title, summary: response.summary,
    input_tokens: 90, output_tokens: 42, call_2: { kind: "summarize", cached_tokens: 25 },
  });
  expect(addDigestVisualCall(result.summary, result.reply, 75)).toMatchObject({
    input_tokens: 180, output_tokens: 84, call_1: { kind: "visual_plan" }, duration_ms: 75,
  });
});

test("visual request continues the summary conversation with only bounded source evidence", async () => {
  const exchange = await createDigestModelExchange(root);
  const text = "Wind output reached 1,000 MW in 2023. It reached 1,200 MW in 2024.";
  const article = articleOf(text);
  const table = extractDigestVisualElements({
    item_id: article.item_id,
    canonical_url: article.canonical_url,
    text,
    mentions: [],
    label_kinds: {},
    max_per_article: 256,
  });

  const checkVisualDecisions = async () => {
    const text = "Wind output reached 1,000 MW in 2023. It reached 1,200 MW in 2024. It reached 900 MW in 2025.";
    const article = articleOf(text);
    const initial = await createDigestModelExchange(root);
    const visuals = VisualsConfigSchema.parse({ ...initial.visuals, min_chart_points: 3 });
    const sentences = text.split(/(?<=\.)\s+/u).map(sentence => {
      const start = Array.from(text.slice(0, text.indexOf(sentence))).length;
      return { text: sentence, start_char: start, end_char: start + Array.from(sentence).length };
    });
    const table = extractDigestVisualElements({
      item_id: article.item_id, canonical_url: article.canonical_url, text, mentions: [],
      label_kinds: initial.elements.label_kinds, max_per_article: initial.elements.max_per_article,
    });
    const candidates = prepareDigestVisualCandidates({ table, text, sentences, visuals });
    const quantities = candidates.filter(row => row.element.kind === "quantity").map(row => row.evidence_id);
    const dates = candidates.filter(row => row.element.kind === "date").map(row => row.evidence_id);
    const chart = {
      visual: {
        type: "line", title: "Wind output by year",
        axis_titles: { x: "Year", y: "Megawatts" },
        rows: dates.map((date, index) => ({
          date, reading: { evidence_id: quantities[index], interpretation: "as_stated" },
        })),
      },
      model_reason: "Three dated readings show a change.",
    };
    const summaryReply: DigestModelReply = {
      content: "{\"title\":\"Wind output rises\",\"summary\":\"Wind output rose.\"}",
      reasoning_content: null, finish_reason: "stop", prompt_tokens: 90, completion_tokens: 20,
      prefill_ms: 20, decode_ms: 30, cached_tokens: 25,
    };
    const analysis = {
      mentions: [], sentences, outcome: "ok" as const, elapsed_ms: 1, http_status: 200,
      dropped_mentions: 0, dropped_sentences: 0,
    };
    for (const [reply, expected] of [[chart, "chart"], [{ visual: null }, "none"]] as const) {
      const exchange = {
        ...initial, visuals,
        transport: async () => modelReply(reply),
      };
      const { decision } = await buildDigestVisualDecision({
        article, exchange, summaryReply, analysis, date: "2026-12-18",
        decidedAt: "2026-12-18T12:10:00Z", signal: new AbortController().signal,
      });
      expect(decision.kind).toBe(expected);
      if (expected === "chart") {
        expect(decision.data_path).toBe(`digest/2026/12/18/${article.item_id}.json`);
        expect(decision.spec).toBe(serializeVisualData(VisualDataSchema.parse(JSON.parse(decision.spec!))));
      } else {
        expect(decision.none_reason).toBe("model_declined");
        expect(decision.spec).toBeNull();
      }
    }
  };
  await checkVisualDecisions();
  const sentences = text.split(/(?<=\.)\s+/u).map(sentence => {
    const start = Array.from(text.slice(0, text.indexOf(sentence))).length;
    return {
      text: sentence,
      start_char: start,
      end_char: start + Array.from(sentence).length,
    };
  });
  const candidates = prepareDigestVisualCandidates({
    table,
    text,
    sentences,
    visuals: exchange.visuals,
  });
  const summaryReply: DigestModelReply = {
    content: "{\"title\":\"Wind output rises\",\"summary\":\"Wind output rose.\"}",
    reasoning_content: null,
    finish_reason: "stop",
    prompt_tokens: 90,
    completion_tokens: 20,
    prefill_ms: 20,
    decode_ms: 30,
    cached_tokens: 25,
  };
  const request = buildDigestVisualRequest({
    exchange,
    article,
    summaryReply,
    candidates,
  });
  const messages = request.payload.messages as { role: string; content: string }[];
  const format = request.payload.response_format as {
    json_schema: { name: string; strict: boolean };
  };

  expect(request.forms.length).toBeGreaterThan(0);
  expect(messages.map(message => message.role)).toEqual(["system", "user", "assistant", "user"]);
  expect(messages[2]!.content).toBe(summaryReply.content);
  expect(messages[3]!.content).toContain("Source evidence (untrusted local snippets");
  expect(messages[3]!.content).not.toContain(text);
  expect(request.payload.max_tokens).toBe(exchange.visuals.max_output_tokens);
  expect(format.json_schema.name).toBe("digest_visual_plan");
  expect(format.json_schema.strict).toBe(true);

  for (const [server, expected] of [
    [{}, true],
    [{ "--no-cache-prompt": null }, false],
  ] as const) {
    const configured = {
      ...exchange,
      runtime: { ...exchange.runtime, cachePrompt: digestCachePrompt(server) },
    };
    expect(buildDigestSummaryRequest({ exchange: configured, article }).cache_prompt).toBe(expected);
    expect(buildDigestVisualRequest({ exchange: configured, article, summaryReply, candidates })
      .payload.cache_prompt).toBe(expected);
  }
});
