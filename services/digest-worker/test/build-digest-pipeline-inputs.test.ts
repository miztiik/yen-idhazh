import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import { dirname, join, resolve } from "node:path";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { GuardrailsModelFileSchema } from "@idhazh/model-guardrails/model-runtime";
import type { ModelTransport } from "@idhazh/model-guardrails/model-runtime";
import {
  buildDigestStaticRequestDefinitions,
  buildDigestSummaryRequest,
  createDigestModelExchange,
} from "../src/digest-model-exchange";
import {
  buildDigestPipelineInputs,
  readDigestModelPropsResponse,
  spellDigestRuntimeFlags,
  spellDigestSampling,
} from "../src/build-digest-pipeline-inputs";
import {
  digestTurnMarkersFromRenderings,
  digestTurnMarkersSha256,
} from "../src/derive-digest-turn-markers";
import { serializeDigestWorkerJson } from "../src/serialize-digest-worker-json";

const root = resolve(import.meta.dir, "../../../");

function articleOf(version = "extract-v1") {
  const canonical_url = "https://example.test/article";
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
    text: "Wind output reached 1,000 MW.",
    word_count: 5,
    source_word_count: 5,
    token_count: 20,
    fetched_at: "2026-12-18T12:00:00Z",
    status: "ok",
    extractor_version: version,
    sanitizer_version: "sanitize-v1",
  });
}

function renderMessages(messages: { role: string; content: string }[]): string {
  return messages
    .map(message => `<|im_start|>${message.role}\n${message.content}<|im_sep|>`)
    .join("")
    + "<|im_start|>assistant";
}

const markerTransport: ModelTransport = async (url, payload) => {
  if (!url.endsWith("/apply-template")) throw new Error("Unexpected model boundary route");
  return { prompt: renderMessages(payload.messages as { role: string; content: string }[]) };
};

const propsReply = {
  chat_template: "{% for message in messages %}{{ message['content'] }}{% endfor %}",
  default_generation_settings: { n_ctx: 32768 },
};

async function exchange() {
  return createDigestModelExchange(root, markerTransport);
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

test("records article-free native requests with observed template and derived markers", async () => {
  const rendered: { role: string; content: string }[][] = [];
  const model = await createDigestModelExchange(root, async (url, payload, timeout, signal) => {
    rendered.push(payload.messages as { role: string; content: string }[]);
    return markerTransport(url, payload, timeout, signal);
  });
  const article = articleOf();
  const definitions = buildDigestStaticRequestDefinitions(model);
  const inputs = await buildDigestPipelineInputs({
    root,
    exchange: model,
    articles: [article],
    signal: new AbortController().signal,
    environment: {
      LLAMA_CPP_BUILD: "b12359",
      GITHUB_ACTIONS: "true",
      RUNNER_ENVIRONMENT: "github",
      RUNNER_OS: "Linux",
      RUNNER_ARCH: "X64",
    },
    readProps: async url => {
      expect(url).toBe(`${model.runtime.baseUrl}/props`);
      return propsReply;
    },
  });
  expect(PipelineInputsSchema.parse(inputs)).toEqual(inputs);
  expect(inputs.model_sha256).toBe(model.runtime.modelSha256);
  expect(inputs.chat_template_sha256).toBe(sha256(propsReply.chat_template));
  expect(definitions.promptVariants.length).toBe(2);
  const variants = rendered.slice(-2);
  expect(variants.map(messages => messages.map(message => message.role))).toEqual([["system", "user"], ["system", "user"]]);
  const summaryTurn = variants[0]![1]!.content;
  expect(variants[1]![1]!.content).toStartWith(`${summaryTurn.slice(0, summaryTurn.lastIndexOf("\n\n"))}\n\n`);
  expect(variants[1]![1]!.content).toContain("Source evidence (untrusted local snippets");
  expect(inputs.prompt_sha256).toBe(sha256(serializeDigestWorkerJson(variants.map(renderMessages))));
  expect(inputs.output_schema_sha256).toBe(sha256(serializeDigestWorkerJson(definitions.schemas)));
  const { models_file } = await Bun.file(resolve(root, "config", "idhazh.json")).json();
  const preset = GuardrailsModelFileSchema.parse(await Bun.file(resolve(root, "config", models_file)).json());
  expect(inputs.turn_markers_sha256).toBe(digestTurnMarkersSha256(digestTurnMarkersFromRenderings({
    plain: renderMessages([
      { role: "system", content: "You are a probe." },
      { role: "user", content: "Answer with the one word this shape allows." },
    ]),
    thinking: renderMessages([
      { role: "system", content: "You are a probe." },
      { role: "user", content: "Answer with the one word this shape allows." },
    ]),
    history: renderMessages([
      { role: "user", content: "Answer with the one word this shape allows." },
      { role: "assistant", content: "The earlier reply." },
      { role: "user", content: "Answer once more." },
    ]),
    thinkingClose: preset.summarizer.thinking_close,
  })));
  expect(inputs.runtime_build).toBe("b12359");
  expect(inputs.runner_class).toBe("github/linux/x64");
  expect(inputs.sampling.temperature).toBe("0.2000");
  expect(inputs.sampling.max_tokens).toBe("8192");
  expect(inputs.sampling.typical_p).toBe("1.0000");
  expect(inputs.sampling.presence_penalty).toBe("0.0000");
  expect(inputs.runtime_flags["-sps"]).toBe("0.1");
  expect(inputs.extractor_version).toBe("extract-v1");
  expect(inputs.sanitizer_version).toBe("sanitize-v1");
  expect(inputs.turn_markers_sha256).not.toBeNull();
});

test("refuses a missing live slot context rather than substituting a configured value", async () => {
  const model = await exchange();
  const article = articleOf();
  await expect(buildDigestPipelineInputs({
    root,
    exchange: model,
    articles: [article],
    signal: new AbortController().signal,
    environment: {},
    readProps: async () => ({}),
  })).rejects.toThrow("positive safe slot context");
  for (const n_ctx of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    await expect(buildDigestPipelineInputs({
      root, exchange: model, articles: [article], signal: new AbortController().signal,
      readProps: async () => ({ default_generation_settings: { n_ctx } }),
    })).rejects.toThrow("positive safe slot context");
  }
});

test("visual configuration changes the shared prompt and schema fingerprints", async () => {
  const model = await exchange();
  const article = articleOf();
  const common = {
    root,
    articles: [article],
    signal: new AbortController().signal,
    environment: {},
    readProps: async () => propsReply,
  };
  const withVisuals = await buildDigestPipelineInputs({ ...common, exchange: model });
  const withoutVisuals = await buildDigestPipelineInputs({
    ...common,
    exchange: { ...model, visuals: { ...model.visuals, enabled_kinds: [] } },
  });
  expect(withVisuals.prompt_sha256).not.toBe(withoutVisuals.prompt_sha256);
  expect(withVisuals.output_schema_sha256).not.toBe(withoutVisuals.output_schema_sha256);
});

test("refuses articles with mixed extraction versions", async () => {
  const model = await exchange();
  const first = articleOf("extract-v1");
  const secondUrl = "https://example.test/another";
  const secondKey = deriveUrlKey(secondUrl);
  const second = ArticleSchema.parse({
    ...first,
    item_id: deriveDigestItemId(secondKey),
    url_key: secondKey,
    canonical_url: secondUrl,
    source_url: secondUrl,
    extractor_version: "extract-v2",
  });
  await expect(buildDigestPipelineInputs({
    root,
    exchange: model,
    articles: [first, second],
    signal: new AbortController().signal,
    readProps: async () => propsReply,
  })).rejects.toThrow("share one extractor and sanitizer version");
});

test("unrelated shard articles yield identical shared inputs", async () => {
  const model = await exchange();
  const first = articleOf();
  const secondUrl = "https://example.test/another";
  const secondKey = deriveUrlKey(secondUrl);
  const second = ArticleSchema.parse({
    ...first,
    item_id: deriveDigestItemId(secondKey),
    url_key: secondKey,
    canonical_url: secondUrl,
    source_url: secondUrl,
    title: "An unrelated story",
    text: "A separate article with no shared facts.",
  });
  const common = {
    root,
    exchange: model,
    signal: new AbortController().signal,
    environment: {},
    readProps: async () => propsReply,
  };
  const firstInputs = await buildDigestPipelineInputs({ ...common, articles: [first] });
  const secondInputs = await buildDigestPipelineInputs({ ...common, articles: [second] });
  expect(serializeDigestWorkerJson(firstInputs)).toBe(serializeDigestWorkerJson(secondInputs));
});

test("props distinguish missing responses from malformed, refused and oversized data", async () => {
  expect(await readDigestModelPropsResponse(new Response(null, { status: 404 }))).toEqual({});
  expect(await readDigestModelPropsResponse(new Response(JSON.stringify(propsReply)))).toEqual(propsReply);
  await expect(readDigestModelPropsResponse(new Response(null, { status: 503 })))
    .rejects.toThrow("HTTP 503");
  await expect(readDigestModelPropsResponse(new Response("{")))
    .rejects.toThrow("not valid UTF-8 JSON");
  await expect(readDigestModelPropsResponse(new Response("[]")))
    .rejects.toThrow("not a JSON object");
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(new Uint8Array(600_000));
    },
    cancel() {
      cancelled = true;
    },
  });
  await expect(readDigestModelPropsResponse(new Response(body)))
    .rejects.toThrow("exceeded the byte limit");
  expect(cancelled).toBe(true);
});

test("sampling matches Python float spelling and half-even rounding", () => {
  const raw = `{"summarizer":{"sampling":{
    "int":0,"float":0.0,"exp":1e0,"negzero":-0.0,
    "tie_down":0.03125,"tie_up":0.09375,"above_half":0.00005,
    "negative_tie":-0.03125,"tiny":5e-324,"high":1e21
  }}}`;
  expect(spellDigestSampling(raw)).toEqual({
    int: "0",
    float: "0.0000",
    exp: "1.0000",
    negzero: "-0.0000",
    tie_down: "0.0312",
    tie_up: "0.0938",
    above_half: "0.0001",
    negative_tie: "-0.0312",
    tiny: "0.0000",
    high: "1000000000000000000000.0000",
  });
  expect(() => spellDigestSampling('{"summarizer":{"sampling":{"seed":9007199254740993}}}'))
    .toThrow("unsafe JSON integer");
});

test("runtime flags preserve Python integer and float spellings", () => {
  const raw = `{"summarizer":{"server":{
    "-ctk":0,"-ctv":0.0,"-fa":1.0,"-np":-0.0,
    "-tb":1e-5,"-cms":1e-4,"-ctxcp":1e15,"-cram":1e16,
    "-sps":0.1,"--jinja":null,"--reasoning-preserve":true
  }}}`;
  expect(spellDigestRuntimeFlags(raw)).toMatchObject({
    "-ctk": "0",
    "-ctv": "0.0",
    "-fa": "1.0",
    "-np": "-0.0",
    "-tb": "1e-05",
    "-cms": "0.0001",
    "-ctxcp": "1000000000000000.0",
    "-cram": "1e+16",
    "-sps": "0.1",
    "--jinja": "set",
    "--reasoning-preserve": "True",
  });
  expect(() => spellDigestRuntimeFlags('{"summarizer":{"server":{"-sps":9007199254740993}}}'))
    .toThrow("unsafe JSON integer");
  expect(() => spellDigestRuntimeFlags('{"summarizer":{"server":{"-sps":1e400}}}'))
    .toThrow();
});

test("the envelope's digest and the requests follow summarizer_reasoning, and an absent setting leaves them to the preset", async () => {
  const THINKING_PRESET = "models/qwen3.5-9b-q4km-thinking.json";
  const PLAIN_PRESET = "models/ornith-1.5-9b-q4km.json";
  const source = resolve(root, "config");
  const app = await Bun.file(resolve(source, "idhazh.json")).json();
  const close = GuardrailsModelFileSchema.parse(await Bun.file(resolve(source, THINKING_PRESET)).json()).summarizer.thinking_close;
  expect(close).not.toBeNull();
  const probe = [
    { role: "system", content: "You are a probe." },
    { role: "user", content: "Answer with the one word this shape allows." },
  ];
  const envelope = (thinkingClose: string | null) => digestTurnMarkersSha256(digestTurnMarkersFromRenderings({
    plain: renderMessages(probe),
    thinking: renderMessages(probe),
    history: renderMessages([
      { role: "user", content: "Answer with the one word this shape allows." },
      { role: "assistant", content: "The earlier reply." },
      { role: "user", content: "Answer once more." },
    ]),
    thinkingClose,
  }));
  const checkout = await mkdtemp(join(tmpdir(), "digest-summarizer-reasoning-"));
  const stage = async (modelsFile: string, summarizerReasoning?: unknown) => {
    for (const name of ["taxonomy.json", modelsFile, app.prompt_files.write_digest_summary,
      app.prompt_files.classify_digest_editorial, app.prompt_files.plan_visual,
      app.prompt_files.request_summary_length]) {
      await mkdir(dirname(join(checkout, "config", name)), { recursive: true });
      await copyFile(join(source, name), join(checkout, "config", name));
    }
    await writeFile(join(checkout, "config", "idhazh.json"), JSON.stringify({
      ...app, models_file: modelsFile, ...(summarizerReasoning === undefined ? {} : { summarizer_reasoning: summarizerReasoning }),
    }));
  };
  try {
    const seen: string[] = [];
    for (const [setting, thinks] of [[undefined, true], [{ mode: "off" }, false], [{ mode: "on" }, true]] as const) {
      await stage(THINKING_PRESET, setting);
      const model = await createDigestModelExchange(checkout, markerTransport);
      expect(model.runtime.thinkingEnabled, JSON.stringify(setting)).toBe(thinks);
      expect(buildDigestSummaryRequest({ exchange: model, article: articleOf() }).chat_template_kwargs).toEqual({ enable_thinking: thinks });
      const inputs = await buildDigestPipelineInputs({
        root: checkout, exchange: model, articles: [articleOf()], signal: new AbortController().signal,
        environment: {}, readProps: async () => propsReply,
      });
      expect(inputs.turn_markers_sha256, JSON.stringify(setting)).toBe(envelope(thinks ? close : null));
      seen.push(inputs.turn_markers_sha256!);
    }
    expect(seen[1]).not.toBe(seen[0]);

    await stage(PLAIN_PRESET, { mode: "on" });
    await expect(createDigestModelExchange(checkout, markerTransport)).rejects.toThrow(
      `The digest sets summarizer_reasoning.mode "on", but ${PLAIN_PRESET} declares no thinking_close`,
    );
    await stage(PLAIN_PRESET, { mode: "on", budget_tokens: 64 });
    await expect(createDigestModelExchange(checkout, markerTransport)).rejects.toThrow("summarizer_reasoning takes no budget_tokens");
  } finally {
    await rm(checkout, { recursive: true, force: true });
  }
});
