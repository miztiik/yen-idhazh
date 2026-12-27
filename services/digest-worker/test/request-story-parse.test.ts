import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { wordsAtTokenCap } from "@idhazh/common-contracts/words-at-token-cap";
import { readDigestTextAnalysisSettings } from "../src/analyze-digest-article";
import { readStoryParse, requestStoryParse } from "../src/request-story-parse";

const REPOSITORY = resolve(import.meta.dir, "../../..");
const settings = await readDigestTextAnalysisSettings(REPOSITORY);
const reply = (tokens: unknown[], status = "complete", mentions: unknown[] = [], sentences: unknown[] = []) => ({
  features: [
    { feature: "entities", status: "complete", data: { mentions } },
    { feature: "sentences", status: "complete", data: { sentences } },
    { feature: "linguistic_tokens", status, data: status === "complete" ? { tokens } : null },
  ],
});

test("a parse is kept only when every token cuts the source and every head names one", () => {
  const text = "\u{1F600} Ada met Acme.";
  const token = (word: string, start_char: number, head_index: number) => ({
    text: word, start_char, end_char: start_char + Array.from(word).length, sentence_index: 0, lemma: word,
    part_of_speech: "PROPN", dependency: "dep", head_index, morphology: null,
  });
  const tokens = [token("\u{1F600}", 0, 2), token("Ada", 2, 2), token("met", 6, 2), token("Acme", 10, 2),
    token(".", 14, 2)];
  expect(readStoryParse(text, reply(tokens))?.map(row => [row.start_char, row.head_index]))
    .toEqual([[0, 2], [2, 2], [6, 2], [10, 2], [14, 2]]);
  for (const broken of [
    reply([...tokens.slice(0, 4), token("!", 14, 2)]),
    reply([...tokens.slice(0, 4), token(".", 14, 9)]),
    reply(tokens, "failed"),
  ]) {
    expect(readStoryParse(text, broken)).toBeUndefined();
  }
});

test("the parse asks for names, sentences and tokens, within its own limit, and every failure is an outcome", async () => {
  const asked: unknown[] = [];
  const ask = (transport: (signal: AbortSignal) => Promise<Response>, signal = new AbortController().signal) =>
    requestStoryParse({
      settings, timeoutSeconds: 0.05, text: "Ada met Acme.", signal,
      transport: async (_url, init) => {
        asked.push((JSON.parse(init.body) as { features: string[] }).features);
        return transport(init.signal);
      },
    });
  const never = (signal: AbortSignal) => new Promise<Response>((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  expect(await ask(never)).toEqual({ outcome: "timed_out" });
  expect(await ask(async () => new Response(null, { status: 429 }))).toEqual({ outcome: "refused" });
  expect(await ask(async () => new Response("not json"))).toEqual({ outcome: "malformed" });
  expect(await ask(async () => { throw new TypeError("connection refused"); })).toEqual({ outcome: "unreachable" });
  expect(asked).toEqual(Array(4).fill(["entities", "sentences", "linguistic_tokens"]));
  const cancelled = new AbortController();
  cancelled.abort(new Error("shard stopped"));
  await expect(ask(never, cancelled.signal)).rejects.toThrow("shard stopped");
});

test("the parse of an article at the extraction cap stays within the committed byte limit", async () => {
  const config = await Bun.file(join(REPOSITORY, "config", "idhazh.json")).json();
  const words = wordsAtTokenCap(config.extract.truncation_cap_tokens);
  // The densest plausible prose: short sentences, a comma every few words and the longest annotations.
  const sentences = Array.from({ length: Math.ceil(words / 12) }, (_, index) =>
    `Reuters said on Tuesday, in Berlin, that Acme Holdings will ${index % 2 ? "acquire" : "divest"} units.`);
  const text = sentences.join(" ");
  const tokens: object[] = [];
  const mentions: object[] = [];
  const sentenceRows: object[] = [];
  let offset = 0;
  for (const [sentence_index, sentence] of sentences.entries()) {
    const from = tokens.length;
    for (const match of sentence.matchAll(/\w+|[^\w\s]/g)) {
      tokens.push({ text: match[0], start_char: offset + match.index, end_char: offset + match.index + match[0].length,
        sentence_index, lemma: match[0].toLowerCase(), part_of_speech: "PROPN", dependency: "compound",
        head_index: from, morphology: "Number=Sing|Person=3|Tense=Pres|VerbForm=Fin" });
    }
    for (const [word, label] of [["Reuters", "ORG"], ["Tuesday", "DATE"], ["Berlin", "GPE"], ["Acme Holdings", "ORG"]]) {
      const start_char = offset + sentence.indexOf(word!);
      mentions.push({ text: word, start_char, end_char: start_char + word!.length, sentence_index, label });
    }
    sentenceRows.push({ text: sentence, start_char: offset, end_char: offset + sentence.length, sentence_index });
    offset += sentence.length + 1;
  }
  const body = JSON.stringify(reply(tokens, "complete", mentions, sentenceRows));
  const parse = await requestStoryParse({
    settings, timeoutSeconds: 10, text, signal: new AbortController().signal,
    transport: async () => new Response(body, { headers: { "Content-Type": "application/json" } }),
  });
  expect(Buffer.byteLength(body)).toBeLessThan(settings.max_response_bytes);
  expect(parse).toMatchObject({ outcome: "ok" });
  expect(parse).toHaveProperty("mentions.length", mentions.length);
});

test("the parse's feature stays aligned with the spaCy wire contract", async () => {
  const source = await readFile(
    new URL("../../../tools/text-analysis-caller/src/contracts/spacy-wire.schema.ts", import.meta.url),
    "utf8",
  );
  expect(source).toContain('if (item.feature === "linguistic_tokens")');
});
