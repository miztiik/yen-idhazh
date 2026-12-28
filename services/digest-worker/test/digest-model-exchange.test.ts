import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { deriveSummaryOutputDigest } from "@idhazh/common-contracts/schemas/summary";
import { ServingApiError } from "@idhazh/llama-serving/contracts";
import { extractDigestVisualElements } from "@idhazh/visuals";
import {
  buildDigestSummaryRequest,
  buildDigestVisualRequest,
  buildDigestStaticRequestDefinitions,
  requestDigestSummary,
} from "../src/digest-model-exchange";
import { prepareDigestVisualCandidates } from "../src/prepare-digest-visual-candidates";
import { buildDigestVisualDecision } from "../src/build-digest-visual-decision";
import { addDigestVisualCall, buildDigestSummary } from "../src/build-digest-summary";
import { measureDigestModelCalls } from "../src/measure-digest-model-calls";
import { createDigestWorkEvents } from "../src/record-digest-work-events";
import { VisualsConfigSchema } from "@idhazh/visuals";
import { recordedDigestExchange, recordedModelClient, type RecordedDigestTransport } from "./recorded-digest-serving";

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

function windAnalysis(text: string) {
  const sentences = text.split(/(?<=\.)\s+/u).map(sentence => {
    const start = Array.from(text.slice(0, text.indexOf(sentence))).length;
    return { text: sentence, start_char: start, end_char: start + Array.from(sentence).length };
  });
  return {
    mentions: [], sentences, outcome: "ok" as const, elapsed_ms: 1, http_status: 200,
    dropped_mentions: 0, dropped_sentences: 0,
  };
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

function countingTransport(completion: RecordedDigestTransport): RecordedDigestTransport {
  return async (url, payload, timeout, signal) => {
    if (url.endsWith("/apply-template")) return { prompt: "recorded prompt" };
    if (url.endsWith("/tokenize")) return { tokens: Array(90).fill(1) };
    return completion(url, payload, timeout, signal);
  };
}

const countingClient = (completion: RecordedDigestTransport) => recordedModelClient(countingTransport(completion));

test("counts the exact summary messages and sends the unchanged payload when it fits", async () => {
  const article = articleOf("The reported result remains in the source.");
  const calls: { url: string; payload: Record<string, unknown> }[] = [];
  const diagnostics: { reported: number | null; warning: boolean }[] = [];
  const initial = await recordedDigestExchange(root);
  const draft = {
    title: "Reported result",
    summary: "The report describes a result supported by the source and explains the final caveat alongside the reported finding.",
    classification: {
      article_kind: initial.taxonomy.article_kinds[0]!.id,
      sentiment: initial.taxonomy.sentiments[0]!.id,
      stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
    },
  };
  const exchange = { ...initial, contextWindowTokens: 32768,
    reportPromptCount: (entry: { reported_prompt_tokens: number | null }, warning: boolean) => {
      diagnostics.push({ reported: entry.reported_prompt_tokens, warning });
    },
    client: recordedModelClient(async (url, payload) => {
    calls.push({ url, payload });
    if (url.endsWith("/apply-template")) return { prompt: "rendered" };
    if (url.endsWith("/tokenize")) return { tokens: [1, 2, 3] };
    return modelReply(draft);
  }) };
  const payload = buildDigestSummaryRequest({ exchange, article });
  await requestDigestSummary({ exchange, article, signal: new AbortController().signal });
  expect(calls.map(call => new URL(call.url).pathname)).toEqual([
    "/apply-template", "/tokenize", "/v1/chat/completions",
  ]);
  expect(calls[0]!.payload).toEqual({
    messages: payload.messages, add_generation_prompt: true, chat_template_kwargs: payload.chat_template_kwargs,
  });
  expect(calls[1]!.payload).toEqual({ content: "rendered", add_special: true, parse_special: true });
  expect(calls[2]!.payload).toEqual(payload);
  expect(diagnostics).toEqual([{ reported: 90, warning: true }]);
});

test("summary admission uses every positive token of live room without changing the article", async () => {
  const initial = await recordedDigestExchange(root);
  const article = articleOf("The complete prepared article and its final caveat remain together.");
  const draft = {
    title: "Reported result",
    summary: "The report describes a result supported by the source and explains the final caveat alongside the reported finding.",
    classification: {
      article_kind: initial.taxonomy.article_kinds[0]!.id,
      sentiment: initial.taxonomy.sentiments[0]!.id,
      stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
    },
  };
  const window = 32768;
  for (const [tokens, thinking, expectedLimit] of [
    [24575, false, 8192], [24576, false, 8192], [24577, false, 8191],
    [32767, false, 1], [32768, false, null], [32769, false, null],
    [32769, true, 8192],
  ] as const) {
    const sent: Record<string, unknown>[] = [];
    const exchange = {
      ...initial,
      runtime: { ...initial.runtime, thinkingEnabled: thinking, sampling: { ...initial.runtime.sampling, max_tokens: 8192 } },
      contextWindowTokens: window,
      reportPromptCount: () => {},
      client: recordedModelClient(async (url, payload) => {
        if (url.endsWith("/apply-template")) return { prompt: "rendered" };
        if (url.endsWith("/tokenize")) return { tokens: Array(tokens).fill(1) };
        sent.push(payload);
        return { ...modelReply(draft), usage: { prompt_tokens: tokens, completion_tokens: 42 } };
      }),
    };
    const original = buildDigestSummaryRequest({ exchange, article });
    const result = await buildDigestSummary({
      exchange, article, attempt: 1, generatedAt: "2026-12-18T12:00:00Z",
      signal: new AbortController().signal,
    });
    if (expectedLimit === null) {
      expect(sent).toEqual([]);
      expect(result.summary).toMatchObject({
        status: "failed", failure_code: "context_exceeded",
        failure_detail: `refuser=worker; counted_prompt_tokens=${tokens}; window_tokens=${window}; room_tokens=${window - tokens}`,
      });
    } else {
      expect(result.summary.status).toBe("ok");
      expect(sent).toEqual([{ ...original, max_tokens: expectedLimit }]);
      expect(JSON.stringify(sent[0]!.messages)).toContain(article.text!);
    }
  }
});

test("a clamped summary stopped at the limit is not published", async () => {
  const initial = await recordedDigestExchange(root);
  const article = articleOf("The source remains complete.");
  const sent: Record<string, unknown>[] = [];
  const exchange = {
    ...initial,
    runtime: { ...initial.runtime, thinkingEnabled: false },
    contextWindowTokens: 91,
    reportPromptCount: () => {},
    client: countingClient(async (_url, payload) => {
      sent.push(payload);
      return {
        ...modelReply({ title: "Complete title", summary: "This complete-looking reply must still be refused." }),
        choices: [{ finish_reason: "length", message: { content: '{"title":"Complete title","summary":"This complete-looking reply must still be refused."}' } }],
      };
    }),
  };
  const result = await buildDigestSummary({
    exchange, article, attempt: 1, generatedAt: "2026-12-18T12:00:00Z",
    signal: new AbortController().signal,
  });
  expect(sent[0]!.max_tokens).toBe(1);
  expect(result.summary).toMatchObject({ status: "failed", failure_code: "output_truncated", summary: null });
});

test("a native context refusal reaches the failed summary without server text", async () => {
  const initial = await recordedDigestExchange(root);
  const article = articleOf("A reported result.");
  const refusal = new ServingApiError("CONTEXT_EXCEEDED", 9310, 8192);
  const exchange = { ...initial, contextWindowTokens: 8192, client: countingClient(async () => { throw refusal; }) };
  const result = await buildDigestSummary({
    exchange, article, attempt: 1, generatedAt: "2026-12-18T12:00:00Z", signal: new AbortController().signal,
  });
  expect(result.summary).toMatchObject({
    status: "failed", failure_code: "context_exceeded",
    failure_detail: "refuser=server; counted_prompt_tokens=90; window_tokens=8192; server_prompt_tokens=9310; server_window_tokens=8192",
  });
  for (const [serving, digest] of [["NOT_READY", "model_unreachable"], ["MODEL_REFUSED", "model_refused"]] as const) {
    const rejected = await buildDigestSummary({
      exchange: { ...exchange, client: countingClient(async () => { throw new ServingApiError(serving); }) },
      article, attempt: 1, generatedAt: "2026-12-18T12:00:00Z", signal: new AbortController().signal,
    });
    expect(rejected.summary.failure_code).toBe(digest);
  }
});

test("token count errors use model failure codes without sending a completion", async () => {
  const initial = await recordedDigestExchange(root);
  const article = articleOf("A reported result.");
  for (const [result, code] of [
    [{ prompt: "" }, "bad_shape"],
    [new DOMException("timeout", "TimeoutError"), "model_timed_out"],
    [new TypeError("disconnected"), "model_unreachable"],
    [new ServingApiError("MODEL_REFUSED"), "model_refused"],
  ] as const) {
    let calls = 0;
    const exchange = { ...initial, contextWindowTokens: 8192, client: recordedModelClient(async () => {
      calls += 1;
      if (result instanceof Error) throw result;
      return result;
    }) };
    await expect(requestDigestSummary({ exchange, article, signal: new AbortController().signal }))
      .rejects.toMatchObject({ code });
    expect(calls).toBe(1);
  }
  let calls = 0;
  const invalidTokens = { ...initial, contextWindowTokens: 8192, client: recordedModelClient(async () => {
    calls += 1;
    return calls === 1 ? { prompt: "rendered" } : { tokens: ["invalid"] };
  }) };
  await expect(requestDigestSummary({ exchange: invalidTokens, article, signal: new AbortController().signal }))
    .rejects.toMatchObject({ code: "bad_shape" });
  expect(calls).toBe(2);
  const controller = new AbortController();
  const reason = new Error("cancelled");
  controller.abort(reason);
  await expect(requestDigestSummary({ exchange: invalidTokens, article, signal: controller.signal }))
    .rejects.toBe(reason);
  expect(calls).toBe(2);
});

test("summary request keeps article text untrusted and constrains current classification", async () => {
  const exchange = await recordedDigestExchange(root);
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

test("the length line asks for a share that tapers toward the ceiling", async () => {
  const exchange = await recordedDigestExchange(root);
  for (const [sourceWords, words, paragraphs] of [[200, 36, 1], [800, 110, 2], [1500, 155, 3], [9500, 200, 3]] as const) {
    const text = Array(sourceWords).fill("wind").join(" ");
    const payload = buildDigestSummaryRequest({ exchange, article: { title: "Wind output rises", text } });
    expect(payload.messages[1]!.content).toContain(
      `\n\nWrite the summary in about ${words} words: ${paragraphs} paragraph(s)`,
    );
  }
});

test("every length setting changes the stamped summary prompt", async () => {
  const exchange = await recordedDigestExchange(root);
  const stamp = (summarize: typeof exchange.summarize) =>
    JSON.stringify(buildDigestStaticRequestDefinitions({ ...exchange, summarize }).promptVariants[0]);
  const committed = stamp(exchange.summarize);
  for (const change of [
    { summary_share_of_source: 0.25 }, { summary_words_ceiling: 250 }, { words_per_paragraph: 65 },
  ]) expect(stamp({ ...exchange.summarize, ...change }), JSON.stringify(change)).not.toBe(committed);
});

test("static request definitions describe both configured turns without article evidence", async () => {
  const exchange = await recordedDigestExchange(root);
  const definitions = buildDigestStaticRequestDefinitions(exchange);
  expect(definitions.promptVariants[0]![0]!.content).toBe(exchange.summarySystem);
  expect(definitions.schemas[0]).toHaveProperty("properties.classification");
  if (exchange.visuals.enabled_kinds.includes("chart") && exchange.visuals.enabled_types.length > 0) {
    expect(definitions.promptVariants).toHaveLength(2);
    expect(definitions.schemas[1]).toHaveProperty("properties.visual");
    const [summary, chart] = definitions.promptVariants;
    expect(chart!.map(message => message.role)).toEqual(["system", "user"]);
    expect(chart![0]).toEqual(summary![0]);
    const summaryTurn = summary![1]!.content;
    const articleTurn = summaryTurn.slice(0, summaryTurn.lastIndexOf("\n\n"));
    expect(chart![1]!.content).toStartWith(`${articleTurn}\n\n`);
    expect(chart![1]!.content).toContain("Source evidence (untrusted local snippets");
    expect(JSON.stringify(definitions)).not.toContain("Wind output reached");
  }
});

test("summary reply is parsed through the configured model boundary", async () => {
  let stanceAxes: { id: string; decline_id: string }[] = [];
  let articleKind = "";
  let sentiment = "";
  const transport: RecordedDigestTransport = async () => {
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
  const exchange = await recordedDigestExchange(root, countingTransport(transport));
  exchange.contextWindowTokens = 32768;
  const warnings: boolean[] = [];
  exchange.reportPromptCount = (_entry, warning) => warnings.push(warning);
  stanceAxes = exchange.taxonomy.stance_axes;
  articleKind = exchange.taxonomy.article_kinds[0]!.id;
  sentiment = exchange.taxonomy.sentiments[0]!.id;
  const article = articleOf("Wind output reached 1,000 MW in 2023 and 1,200 MW in 2024.");
  const result = await requestDigestSummary({
    exchange,
    article,
    signal: new AbortController().signal,
  });

  expect(result.reply.prompt_tokens).toBe(90);
  expect(result.reply.cached_tokens).toBe(25);
  expect(warnings).toEqual([false]);
  expect(result.draft).toMatchObject({
    title: "Wind output rises",
    classification: { article_kind: "report", sentiment: "positive" },
  });
});

test("a completed Digest summary needs prose and the sent prompt asks for a grounded opening", async () => {
  const initial = await recordedDigestExchange(root);
  const draft = {
    title: "Wind output rises",
    classification: {
      article_kind: initial.taxonomy.article_kinds[0]!.id,
      sentiment: initial.taxonomy.sentiments[0]!.id,
      stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
    },
  };
  let replySummary = "...";
  let sentMessages: unknown;
  const exchange = {
    ...initial, contextWindowTokens: 32768,
    client: countingClient(async (_url, payload) => {
      sentMessages = payload.messages;
      return modelReply({ ...draft, summary: replySummary });
    }),
  };
  const input = {
    exchange,
    article: articleOf("Wind farms generated 1,200 MW in 2024 against 1,000 MW in 2023. The figures exclude offshore wind."),
    attempt: 1, generatedAt: "2026-12-18T12:00:00Z", signal: new AbortController().signal,
  };

  const refused = await buildDigestSummary(input);
  expect(refused.summary).toMatchObject({
    status: "failed", failure_code: "bad_shape", summary: null,
    failure_detail: "The summary has no publishable prose after normalization.",
  });

  replySummary = "Wind output rose from 1,000 MW in 2023 to 1,200 MW in 2024, excluding offshore wind.";
  const accepted = await buildDigestSummary(input);
  expect(accepted.summary).toMatchObject({ status: "ok", summary: replySummary });
  expect(sentMessages).toContainEqual({
    role: "system",
    content: expect.stringContaining(
      "Do not repeat the title. Open with the most important fact the title leaves out.",
    ),
  });
});

async function editorialSummaryReply() {
  const initial = await recordedDigestExchange(root);
  const kind = initial.taxonomy.article_kinds.find(entry => entry.opens_stance_gate)!;
  const axis = initial.taxonomy.stance_axes[0]!;
  const classification = {
    article_kind: kind.id,
    sentiment: initial.taxonomy.sentiments[0]!.id,
    stances: Object.fromEntries(initial.taxonomy.stance_axes.map(entry => [
      entry.id, entry === axis ? axis.poles[0]!.id : entry.decline_id,
    ])),
  };
  const title = "Wind output rises";
  const prose = "Wind output reached a new high.\n\nThe report also records public sentiment: most respondents supported the expansion.";
  const labelBlock = [
    `article_kind: ${classification.article_kind}`,
    `sentiment: ${classification.sentiment}`,
    `${axis.id}: ${classification.stances[axis.id]}`,
  ].join("\r\n");
  return {
    title, prose, classification, labelBlock,
    otherSentiment: initial.taxonomy.sentiments[1]!.id,
    summarize: (fields: Partial<{ title: string; summary: string }>) => buildDigestSummary({
      article: articleOf(prose),
      exchange: {
        ...initial, contextWindowTokens: 32768,
        client: countingClient(async () => modelReply({ title, summary: prose, ...fields, classification })),
      },
      attempt: 1, generatedAt: "2026-12-18T12:00:00Z", signal: new AbortController().signal,
    }),
  };
}

test("exact trailing editorial labels leave the same prose, classification, and digest as an ordinary reply", async () => {
  const { title, prose, classification, labelBlock, summarize } = await editorialSummaryReply();
  for (const suffix of ["", `\r\n\r\n${labelBlock}\r\n`]) {
    const result = await summarize({ summary: prose.replaceAll("\n", "\r\n") + suffix });
    expect(result.summary).toMatchObject({
      status: "ok", title, summary: prose, output_digest: deriveSummaryOutputDigest(prose, title),
      article_kind: classification.article_kind, sentiment: classification.sentiment,
      raw_stances: classification.stances, stances: classification.stances, stance_gate_open: true,
    });
  }
});

test("editorial assignments that cannot safely be removed fail without recording reply text", async () => {
  const { prose, classification, labelBlock, otherSentiment, summarize } = await editorialSummaryReply();
  const cases = [
    ["unmatched label", { summary: `${prose}\nsentiment: ${otherSentiment}` }],
    ["heading above exact labels", { summary: `${prose}\nclassification:\n${labelBlock}` }],
    ["quoted heading above exact labels", { summary: `${prose}\n"classification":\n${labelBlock}` }],
    ["control-prefixed heading", { summary: `${prose}\n\u001b"classification":\n${labelBlock}` }],
    ["control-altered label value", { summary: `${prose}\nsentiment: \u001b${classification.sentiment}` }],
    ["title assignment", { title: `Wind output rises\r\narticle_kind: ${classification.article_kind}` }],
    ["embedded exact labels", { summary: `${prose}\n${labelBlock}\nThe report includes the full figures.` }],
    ["metadata alone", { summary: labelBlock }],
  ] as const;
  for (const [name, fields] of cases) {
    const result = await summarize(fields);
    expect(result.summary, name).toMatchObject({
      status: "failed", failure_code: "bad_shape", title: null, summary: null,
      failure_detail: "The title or summary contains classification metadata.",
      output_digest: deriveSummaryOutputDigest(null),
    });
  }
});

test("missing completion usage warns without changing a valid reply", async () => {
  const initial = await recordedDigestExchange(root);
  const warnings: boolean[] = [];
  const draft = {
    title: "Reported result", summary: "The report describes a result supported by the source.",
    classification: {
      article_kind: initial.taxonomy.article_kinds[0]!.id,
      sentiment: initial.taxonomy.sentiments[0]!.id,
      stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
    },
  };
  const reply = modelReply(draft);
  delete reply.usage;
  const exchange = {
    ...initial, contextWindowTokens: 32768, client: countingClient(async () => reply),
    reportPromptCount: (_entry: unknown, warning: boolean) => warnings.push(warning),
  };
  const result = await requestDigestSummary({
    exchange, article: articleOf("A reported result."), signal: new AbortController().signal,
  });
  expect(result.draft).toEqual(draft);
  expect(warnings).toEqual([true]);
});

test("Work counts received completions, including refused content, without counting missing replies or counters", async () => {
  const measured = measureDigestModelCalls();
  const signal = new AbortController().signal;
  const article = articleOf("Measured wind output rose in both years.");
  const reply = modelReply({ title: "Wind rises", summary: "Text will not be admitted." });
  const exchange = await recordedDigestExchange(root, countingTransport(async () => {
    throw new DOMException("No result", "TimeoutError");
  }));
  exchange.contextWindowTokens = 32768;
  exchange.observeModelCall = measured.observe;
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "model_timed_out" });
  exchange.client = countingClient(async () => ({ ...reply, model: "foreign-model" }));
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "bad_shape" });
  expect(measured.totals()).toEqual({});

  exchange.client = countingClient(async () => ({
    ...reply, choices: [{ finish_reason: "length", message: { content: "Incomplete JSON" } }],
  }));
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "output_truncated" });
  expect(measured.totals()).toEqual({ model_calls: 1, tokens_in: 90, tokens_out: 42, model_seconds: 0.05 });
  exchange.client = countingClient(async () => ({
    ...reply, usage: { prompt_tokens: 11 }, timings: { prompt_ms: 0, predicted_ms: 2 },
  }));
  await expect(requestDigestSummary({ exchange, article, signal })).rejects.toMatchObject({ code: "bad_shape" });
  expect(measured.totals()).toEqual({ model_calls: 2, tokens_in: 101, tokens_out: null, model_seconds: 0.052 });
  exchange.client = countingClient(async () => ({ choices: reply.choices, usage: { prompt_tokens: 0, completion_tokens: 0 } }));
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
  const exchange = await recordedDigestExchange(root, countingTransport(async () => {
    await Promise.race([waiting, new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    })]);
    cancellation.abort();
    return modelReply({ title: "Unsettled", summary: "This reply also stays private." });
  }));
  exchange.contextWindowTokens = 32768;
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
  expect(records[1]).toMatchObject({ call: "summary", summary_input_tokens: null, ...address });
  expect(lines.join("")).not.toContain(article.text!);
  expect(lines.join("")).not.toContain("This reply also stays private.");
  expect(costs.totals()).toEqual({});
});

test("a recorded summary retains the completed call costs and output identity", async () => {
  const initial = await recordedDigestExchange(root);
  const response = {
    title: "Wind output rises",
    summary: "Wind output increased over two years, with the largest reported figure reached in 2024.",
    classification: {
      article_kind: initial.taxonomy.article_kinds[0]!.id,
      sentiment: initial.taxonomy.sentiments[0]!.id,
      stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
    },
  };
  const exchange = { ...initial, contextWindowTokens: 32768, client: countingClient(async () => modelReply(response)) };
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
  exchange.client = countingClient(async () => ({
    ...modelReply(response),
    choices: [{ finish_reason: "length", message: { content: JSON.stringify(response) } }],
  }));
  const cut = await buildDigestSummary({
    article, exchange, attempt: 1, generatedAt: "2026-12-18T12:10:00Z", signal: new AbortController().signal,
  });
  expect(cut.summary).toMatchObject({
    status: "failed", failure_code: "output_truncated", summary: null, call_2: { output_tokens: 42 },
  });
});

test("chart requests reuse the fenced article and admit only the addendum bytes and their own reply", async () => {
  const initial = await recordedDigestExchange(root);
  const text = "Wind in Rh\u00f4ne reached 1,000 MW in 2023. It reached 1,200 MW in 2024. It reached 900 MW in 2025.";
  const article = articleOf(text);
  const visuals = VisualsConfigSchema.parse({ ...initial.visuals, min_chart_points: 3 });
  const stamp = "2026-12-18T12:10:00Z";
  const signal = new AbortController().signal;
  const analysis = windAnalysis(text);
  const table = extractDigestVisualElements({
    item_id: article.item_id, canonical_url: article.canonical_url, text, mentions: [],
    label_kinds: initial.elements.label_kinds, max_per_article: initial.elements.max_per_article,
  });
  const candidates = prepareDigestVisualCandidates({ table, text, sentences: analysis.sentences, visuals });
  const prose = "The report describes several years of changes in wind generation and notes that the region's peak occurred in the middle year.";
  const draft = {
    title: "Wind output varies",
    summary: prose,
    classification: {
      article_kind: initial.taxonomy.article_kinds[0]!.id,
      sentiment: initial.taxonomy.sentiments[0]!.id,
      stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
    },
  };
  const replyLimit = 1024;
  const runtime = { ...initial.runtime, sampling: { ...initial.runtime.sampling, max_tokens: replyLimit } };
  const exchange = { ...initial, visuals, runtime, contextWindowTokens: 32768 };
  const summaryRequest = buildDigestSummaryRequest({ exchange, article });
  const request = buildDigestVisualRequest({ exchange, article, candidates });
  if (request === undefined) throw new Error("The recorded wind evidence must be eligible");
  const summaryTurn = summaryRequest.messages[1]!.content;
  const articleTurn = summaryTurn.slice(0, summaryTurn.lastIndexOf("\n\n"));
  const addendum = request.payload.messages[1]!.content.slice(articleTurn.length);
  const bytes = Buffer.byteLength(addendum, "utf8");
  expect(bytes).toBeGreaterThan(addendum.length);

  // The retained estimate for a 20-token article is 2198 tokens before the chart addendum.
  for (const [reported, summaryTokens, summaryWindow] of [
    [4000, 4000, 32768], [undefined, 2198, 32768], [4000, 4000, 91],
  ] as const) {
    const sent: Record<string, unknown>[] = [];
    const recorded = { ...exchange, contextWindowTokens: summaryWindow, client: countingClient(async (_url, payload) => {
      sent.push(payload);
      return sent.length === 1
        ? { ...modelReply(draft), usage: { prompt_tokens: reported, completion_tokens: 900 } }
        : modelReply({ visual: null });
    }) };
    const result = await buildDigestSummary({ article, exchange: recorded, attempt: 1, generatedAt: stamp, signal });
    expect(result.summary.status).toBe("ok");
    const decide = (contextTokens: number) => buildDigestVisualDecision({
      article, exchange: recorded, summaryPromptTokens: result.reply!.prompt_tokens, contextTokens,
      analysis, date: "2026-12-18", decidedAt: stamp, signal,
    });
    const refused = await decide(summaryTokens + addendum.length + replyLimit);
    expect(refused.decision).toMatchObject({ none_reason: "not_reachable", asked_the_model: true });
    expect(refused.decision.rationale).toContain("did not fit");
    expect(sent).toEqual([{ ...summaryRequest, max_tokens: Math.min(replyLimit, summaryWindow - 90) }]);

    const admitted = await decide(summaryTokens + bytes + replyLimit);
    expect(admitted.decision).toMatchObject({ none_reason: "model_declined", asked_the_model: true });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(request.payload);
    const { messages, max_tokens, response_format } = request.payload;
    expect(messages.map(message => message.role)).toEqual(["system", "user"]);
    expect(messages[0]).toEqual(summaryRequest.messages[0]);
    expect(messages[1]!.content).toStartWith(`${articleTurn}\n\n`);
    expect(messages[1]!.content).not.toContain(summaryTurn.slice(articleTurn.length + 2));
    expect(addendum).toContain("Available chart types:");
    expect(addendum).toContain("<<<UNTRUSTED_SOURCE_TEXT>>>\nSource evidence");
    expect(addendum).toContain("ev1:");
    expect(addendum).not.toContain(text);
    expect(JSON.stringify(messages)).not.toContain(prose);
    expect(max_tokens).toBe(replyLimit);
    expect(response_format?.type === "json_schema" && response_format.json_schema)
      .toMatchObject({ name: "digest_visual_plan", strict: true });
  }
  for (const expected of [true, false]) {
    const configured = {
      ...exchange,
      runtime: { ...exchange.runtime, cachePrompt: expected },
    };
    expect(buildDigestSummaryRequest({ exchange: configured, article }).cache_prompt).toBe(expected);
    expect(buildDigestVisualRequest({ exchange: configured, article, candidates })?.payload.cache_prompt).toBe(expected);
  }
  const refusal = new ServingApiError("CONTEXT_EXCEEDED", 9310, 8192);
  const rejected = await buildDigestVisualDecision({
    article, exchange: { ...exchange, client: recordedModelClient(async () => { throw refusal; }) },
    summaryPromptTokens: 90, contextTokens: 32768, analysis, date: "2026-12-18", decidedAt: stamp, signal,
  });
  expect(rejected.decision).toMatchObject({
    none_reason: "validation_failed", rationale: "The visual model did not provide a usable plan: model_refused.",
  });
});

test("chart length stops preserve complete visual values and refuse other broken replies", async () => {
  const initial = await recordedDigestExchange(root);
  const text = "Wind reached 1,000 MW in 2023. It reached 1,200 MW in 2024. It reached 900 MW in 2025.";
  const article = articleOf(text);
  const analysis = windAnalysis(text);
  const contextTokens = 32_768;
  const decide = async (content: string, finishReason = "length", promptTokens = 90) => {
    const transport: RecordedDigestTransport = async () => {
      if (finishReason === "timeout") throw new DOMException("The recorded call timed out", "TimeoutError");
      return {
        ...modelReply(null),
        choices: [{ finish_reason: finishReason, message: { content } }],
        usage: { prompt_tokens: promptTokens, completion_tokens: 42 },
      };
    };
    return buildDigestVisualDecision({
      article, exchange: { ...initial, client: recordedModelClient(transport) }, analysis, contextTokens, summaryPromptTokens: 90,
      date: "2026-12-18", decidedAt: "2026-12-18T12:10:00Z", signal: new AbortController().signal,
    });
  };
  const complete = '{"visual":null,"model_reason":"The article does not need a chart."}';
  for (const [raw, reason] of [
    [complete, "The article does not need a chart."],
    [complete.slice(0, -1), "The article does not need a chart."],
    ['{"visual":null,"model_reason":"model_reason"', "model_reason"],
    ['{"visual":null', null],
    ['{"visual":null, "model_rea', null],
    [String.raw`{"visual":null, "model_reason":"This begins with \u12`, null],
  ] as const) {
    const { decision, reply } = await decide(raw);
    expect(decision).toMatchObject({ kind: "none", none_reason: "model_declined", model_reason: reason });
    expect(reply).toMatchObject({ content: raw, finish_reason: "length", completion_tokens: 42 });
  }
  const incomplete = '{"visual":{"type":"line","rows":[';
  for (const raw of [
    incomplete, '{"visual":nul', '{"visual":null,"other":"cut',
    '{"visual":null,"visual":null,"model_reason":"cut',
    '{"visual":null,"model_reason":"Complete","other":"cut',
    String.raw`{"visual":null,"model_reason":"An invalid \q escape`,
    '{"summary":"Legacy reply","visual":null}',
  ]) {
    const { decision } = await decide(raw);
    expect(decision).toMatchObject({ kind: "none", none_reason: "output_budget_cut", spec: null });
  }
  const { candidates } = await decide(complete);
  const dates = candidates.filter(candidate => candidate.element.kind === "date");
  const quantities = candidates.filter(candidate => candidate.element.kind === "quantity");
  const rejectedChart = {
    type: "line", title: "A result with [link]", axis_titles: { x: "Year", y: "Megawatts" },
    rows: dates.map((date, index) => ({
      date: date.evidence_id, reading: { evidence_id: quantities[index]!.evidence_id, interpretation: "as_stated" },
    })),
  };
  const rejected = await decide(`{"visual":${JSON.stringify(rejectedChart)},"model_reason":"Unfinished`);
  expect(rejected.decision).toMatchObject({
    kind: "none", none_reason: "output_budget_cut", rationale: "The visual model did not provide a usable plan: bad_shape.",
  });
  expect((await decide(incomplete, "length", contextTokens)).decision.none_reason).toBe("window_exhausted");
  expect((await decide(incomplete, "stop")).decision.none_reason).toBe("validation_failed");
  const timedOut = await decide("", "timeout");
  expect(timedOut.decision).toMatchObject({
    none_reason: "window_exhausted", rationale: "The visual model did not provide a usable plan: model_timed_out.",
  });
  expect(timedOut.reply).toBeUndefined();
});
