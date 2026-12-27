import { expect, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";
import {
  analyzeDigestArticle,
  createDigestTextAnalysisRequest,
  readDigestTextAnalysisResponse,
  readDigestTextAnalysisSettings,
} from "../src/analyze-digest-article";

const settings = {
  base_url: "http://127.0.0.1:3020",
  language: "en" as const,
  request_timeout_seconds: 1,
  max_response_bytes: 4096,
};

async function writeSettings(root: string, baseUrl = "http://127.0.0.1:3020", maxResponseBytes = 4096): Promise<void> {
  await mkdir(join(root, "config"), { recursive: true });
  await writeFile(
    join(root, "config", "idhazh.json"),
    JSON.stringify({
      text_analysis: {
        base_url: baseUrl,
        language: "en",
        request_timeout_seconds: 15,
        max_response_bytes: maxResponseBytes,
      },
    }),
  );
}

function analysisResult(mentions: unknown[], sentences: unknown[]) {
  return {
    status: "complete",
    language: "en",
    model: {
      profile: "lg",
      package: "en_core_web_lg",
      model_version: "3.8.0",
      spacy_version: "3.8.18",
    },
    features: [
      {
        feature: "entities",
        status: "complete",
        data: { mentions },
        error: null,
      },
      {
        feature: "sentences",
        status: "complete",
        data: { sentences },
        error: null,
      },
    ],
  };
}

test("text-analysis request uses the committed loopback destination and requested features", async () => {
  const root = join(tmpdir(), `digest-worker-text-analysis-${crypto.randomUUID()}`);
  try {
    await writeSettings(root);
    const settings = await readDigestTextAnalysisSettings(root);
    const request = createDigestTextAnalysisRequest(
      settings,
      "A sanitized article.",
      new AbortController().signal,
    );
    expect(request.url.hostname).toBe("127.0.0.1");
    expect(request.url.pathname).toBe("/api/2026-11-08/run-ner-spacy");
    expect(request.init.method).toBe("POST");
    expect(request.init.redirect).toBe("error");
    expect(request.init.proxy).toBe("");
    expect(JSON.parse(request.init.body)).toEqual({
      text: "A sanitized article.",
      language: "en",
      features: ["entities", "sentences", "relations", "linguistic_tokens"],
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("worker's copied route and feature list remain aligned with the spaCy wire contract", async () => {
  const source = await readFile(
    new URL("../../../tools/text-analysis-caller/src/contracts/spacy-wire.schema.ts", import.meta.url),
    "utf8",
  );
  expect(source).toContain(
    'export const SPACY_ANALYZE_PATH = "/api/2026-11-08/run-ner-spacy" as const;',
  );
  for (const feature of ["entities", "sentences", "relations", "linguistic_tokens"]) {
    expect(source).toContain(`if (item.feature === "${feature}")`);
  }
});

test("text-analysis destination rejects a non-loopback committed URL", async () => {
  const root = join(tmpdir(), `digest-worker-text-analysis-${crypto.randomUUID()}`);
  try {
    await writeSettings(root, "http://analysis.example.test");
    await expect(readDigestTextAnalysisSettings(root)).rejects.toThrow(
      "Digest text-analysis destination must be a committed loopback address",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("text-analysis rejects an invalid response byte limit", async () => {
  const root = join(tmpdir(), `digest-worker-text-analysis-${crypto.randomUUID()}`);
  try {
    await writeSettings(root, "http://127.0.0.1:3020", 0);
    await expect(readDigestTextAnalysisSettings(root)).rejects.toThrow("settings are invalid");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a refused loopback connection degrades text analysis", async () => {
  const socket = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const base_url = `http://127.0.0.1:${socket.port}`;
  socket.stop(true);

  expect(await analyzeDigestArticle({
    settings: { ...settings, base_url },
    text: "A sanitized article.",
    signal: new AbortController().signal,
  })).toMatchObject({ outcome: "unreachable", mentions: [], sentences: [], http_status: null });
});

test("text analysis preserves unexpected errors and caller cancellation", async () => {
  const unexpected = Object.assign(new Error("Unexpected transport failure"), { code: "EACCES" });
  const controller = new AbortController();
  const input = { settings, text: "A sanitized article.", signal: controller.signal };
  await expect(analyzeDigestArticle({
    ...input, transport: async () => { throw unexpected; },
  })).rejects.toBe(unexpected);

  const observerError = new TypeError("Response observer failed");
  await expect(analyzeDigestArticle({
    ...input, transport: async () => new Response(null),
    onResponse: () => { throw observerError; },
  })).rejects.toBe(observerError);

  const cancelled = new Error("Cancelled by caller");
  await expect(analyzeDigestArticle({
    ...input,
    transport: async () => {
      controller.abort(cancelled);
      throw Object.assign(new Error("Recorded refusal"), { code: "ConnectionRefused" });
    },
  })).rejects.toBe(cancelled);
});

test("response spans bind to source code points and malformed siblings do not erase valid mentions", () => {
  const text = "😀 Ada met Acme.";
  const recorded = analysisResult(
    [
      { text: "Ada", start_char: 2, end_char: 5, sentence_index: 0, label: "PERSON" },
      { text: "not met", start_char: 6, end_char: 9, sentence_index: 0, label: "ORG" },
    ],
    [{ text, start_char: 0, end_char: 15, sentence_index: 0 }],
  );
  const result = readDigestTextAnalysisResponse(text, recorded, 7, 200);
  expect(result.mentions).toEqual([{ label: "PERSON", start_char: 2, end_char: 5 }]);
  expect(result.sentences).toEqual([{ text, start_char: 0, end_char: 15 }]);
  expect(result.dropped_mentions).toBe(1);
  expect(result.outcome).toBe("ok");

  const malformedSibling = {
    features: [
      recorded.features[0],
      {
        feature: "sentences",
        status: "complete",
        data: { sentences: [{ text, start_char: "0", end_char: 15 }] },
      },
    ],
  };
  const partial = readDigestTextAnalysisResponse(text, malformedSibling, 8, 200);
  expect(partial.mentions).toEqual([{ label: "PERSON", start_char: 2, end_char: 5 }]);
  expect(partial.sentences).toEqual([]);
  expect(partial.dropped_sentences).toBe(1);
  expect(partial.outcome).toBe("malformed");
});

test("tokens and relations are kept only when they cut the source, without changing the entity outcome", () => {
  const text = "\u{1F600} Ada met Acme.";
  const token = (word: string, start_char: number, dependency: string, head_index: number) => ({
    text: word, start_char, end_char: start_char + Array.from(word).length, sentence_index: 0, lemma: word,
    part_of_speech: "PROPN", dependency, head_index, morphology: null,
  });
  const tokens = [token("\u{1F600}", 0, "punct", 2), token("Ada", 2, "nsubj", 2), token("met", 6, "ROOT", 2),
    token("Acme", 10, "dobj", 2), token(".", 14, "punct", 2)];
  const span = (word: string, start_char: number) =>
    ({ text: word, start_char, end_char: start_char + word.length, sentence_index: 0 });
  const relation = { sentence_index: 0, action: span("met", 6), actors: [span("Ada", 2)], objects: [span("Acme", 10)],
    times: [], places: [] };
  const answered = analysisResult([], [{ text, start_char: 0, end_char: 15, sentence_index: 0 }]);
  const reply = (tokenRows: unknown[], relationRows: unknown[]) => ({ features: [
    ...answered.features,
    { feature: "relations", status: "complete", data: { relations: relationRows } },
    { feature: "linguistic_tokens", status: "complete", data: { tokens: tokenRows } },
  ] });
  const kept = readDigestTextAnalysisResponse(
    text, reply(tokens, [relation, { ...relation, action: span("saw", 6) }]), 1, 200,
  );
  expect(kept.grammar?.tokens.map(row => row.head_index)).toEqual([2, 2, 2, 2, 2]);
  expect(kept.grammar?.relations).toEqual([{ action: { start_char: 6, end_char: 9 },
    actors: [{ start_char: 2, end_char: 5 }], objects: [{ start_char: 10, end_char: 14 }] }]);

  for (const broken of [
    reply([...tokens.slice(0, 4), token("!", 14, "punct", 2)], [relation]),
    reply([...tokens.slice(0, 4), token(".", 14, "punct", 9)], [relation]),
    { features: [...answered.features, reply(tokens, []).features[2], {
      feature: "linguistic_tokens", status: "failed", data: null }] },
  ]) {
    const result = readDigestTextAnalysisResponse(text, broken, 1, 200);
    expect(result.grammar).toBeUndefined();
    expect(result.outcome).toBe("ok");
    expect(result.sentences).toHaveLength(1);
  }
});

test("the reply for an article at the extraction cap stays within the committed byte limit", async () => {
  const root = resolve(import.meta.dir, "../../..");
  const config = await Bun.file(join(root, "config", "idhazh.json")).json();
  const words = wordsAtTokenCap(config.extract.truncation_cap_tokens);
  // The densest plausible prose: short sentences, a comma every few words and the longest annotations.
  const sentences = Array.from({ length: Math.ceil(words / 12) }, (_, index) =>
    `Reuters said on Tuesday, in Berlin, that Acme Holdings will ${index % 2 ? "acquire" : "divest"} units.`);
  const text = sentences.join(" ");
  const tokens: object[] = [];
  const relations: object[] = [];
  const sentenceRows: object[] = [];
  const mentions: object[] = [];
  let offset = 0;
  for (const [sentence_index, sentence] of sentences.entries()) {
    const from = tokens.length;
    for (const match of sentence.matchAll(/\w+|[^\w\s]/g)) {
      tokens.push({ text: match[0], start_char: offset + match.index, end_char: offset + match.index + match[0].length,
        sentence_index, lemma: match[0].toLowerCase(), part_of_speech: "PROPN", dependency: "compound",
        head_index: from, morphology: "Number=Sing|Person=3|Tense=Pres|VerbForm=Fin" });
    }
    const at = (word: string) => {
      const start_char = offset + sentence.indexOf(word);
      return { text: word, start_char, end_char: start_char + word.length, sentence_index };
    };
    for (const action of ["said", sentence_index % 2 ? "acquire" : "divest"]) {
      relations.push({ sentence_index, action: at(action), actors: [at("Acme Holdings")], objects: [at(sentence)],
        times: [at("Tuesday")], places: [at("Berlin")] });
    }
    for (const [word, label] of [["Reuters", "ORG"], ["Tuesday", "DATE"], ["Berlin", "GPE"], ["Acme Holdings", "ORG"]]) {
      mentions.push({ ...at(word!), label });
    }
    sentenceRows.push({ text: sentence, start_char: offset, end_char: offset + sentence.length, sentence_index });
    offset += sentence.length + 1;
  }
  const answered = analysisResult(mentions, sentenceRows);
  const body = JSON.stringify({ ...answered, features: [
    ...answered.features,
    { feature: "relations", status: "complete", data: { relations }, error: null },
    { feature: "linguistic_tokens", status: "complete", data: { tokens }, error: null },
  ] });
  const settings = await readDigestTextAnalysisSettings(root);
  expect(Buffer.byteLength(body)).toBeLessThan(settings.max_response_bytes);
  const result = await analyzeDigestArticle({
    settings, text, signal: new AbortController().signal,
    transport: async () => new Response(body, { headers: { "Content-Type": "application/json" } }),
  });
  expect(result.outcome).toBe("ok");
  expect(result.grammar?.tokens).toHaveLength(tokens.length);
});
