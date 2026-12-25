import { expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { deriveDigestItemId, deriveUrlKey } from "@idhazh/common-contracts";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { deriveSummaryOutputDigest, SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import {
  Binding,
  GROUP,
  LEASE_HEADER,
  SCORE_PATH,
  VERSION,
} from "@idhazh/faithfulness-scorer";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import {
  createDigestFaithfulnessScorer,
  createDigestFaithfulnessRequest,
  DigestFaithfulnessUnavailable,
  planDigestFaithfulnessWindows,
  readDigestFaithfulnessResponse,
  scoreDigestFaithfulness,
} from "../src/score-digest-faithfulness";
import {
  buildDigestEvalRow, DigestEvaluationPolicySchema, digestScorerVersion, prepareDigestScoring,
} from "../src/build-digest-eval-row";

function binding() {
  return JSON.stringify({
    version: VERSION,
    lease: "a".repeat(64),
    revision: "b".repeat(40),
    weights_sha256: "c".repeat(64),
    graph_sha256: "d".repeat(64),
    tokenizer_sha256: "e".repeat(64),
    request_timeout_ms: 1000,
    runtime: { bun: "1.3.0", onnxruntime: "1.30.0", tokenizers: "1.0.0" },
  });
}

test("digest faithfulness windows match anchored max-over-windows scoring", async () => {
  expect(planDigestFaithfulnessWindows("  one two three four five six seven eight nine ", 4, 1))
    .toEqual(["one two three four", "four five six seven", "six seven eight nine"]);
  expect(planDigestFaithfulnessWindows("  one two ", 4, 1)).toEqual(["  one two "]);
  expect(planDigestFaithfulnessWindows("  ", 4, 1)).toEqual([]);
  expect(() => planDigestFaithfulnessWindows("one two", 2, 2)).toThrow(
    "Digest faithfulness window settings are invalid",
  );

  const calls: string[] = [];
  const scores = [0.2, 0.8, 0.1, 0.4, 0.9];
  const controller = new AbortController();
  const result = await scoreDigestFaithfulness({
    scorer: {
      async score(sourceText) {
        calls.push(sourceText);
        return scores[calls.length - 1]!;
      },
    },
    seenText: "a b c d",
    fullText: "a b c d e f g",
    summaryText: "A measured result.",
    settings: { chunk_words: 3, chunk_overlap_words: 1 },
    signal: controller.signal,
  });
  expect(result).toEqual([0.8, 0.9]);
  expect(calls).toEqual(["a b c", "b c d", "a b c", "c d e", "e f g"]);
});

test("equal capped and full text is scored once", async () => {
  let calls = 0;
  const result = await scoreDigestFaithfulness({
    scorer: {
      async score() {
        calls += 1;
        return 0.73;
      },
    },
    seenText: "a b c",
    fullText: "a b c",
    summaryText: "A result.",
    settings: { chunk_words: 3, chunk_overlap_words: 1 },
    signal: new AbortController().signal,
  });
  expect(result).toEqual([0.73, 0.73]);
  expect(calls).toBe(1);
});

test("owned scorer request uses the committed listener and validates recorded replies", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-worker-faithfulness-"));
  try {
    const committed = await Bun.file(new URL("../../../config/hono-server.json", import.meta.url)).json();
    await mkdir(join(root, "config"), { recursive: true });
    await writeFile(join(root, "config", "hono-server.json"), JSON.stringify(committed));

    expect(await createDigestFaithfulnessScorer(root, undefined)).toBeUndefined();
    const configPath = join(root, "config", "idhazh.json");
    await writeFile(configPath, JSON.stringify({ evaluation: { max_window_response_bytes: 1024 } }));
    expect(await createDigestFaithfulnessScorer(root, binding())).toBeDefined();
    await writeFile(configPath, JSON.stringify({ evaluation: { max_window_response_bytes: 0 } }));
    await expect(createDigestFaithfulnessScorer(root, binding())).rejects.toThrow();
    const listener = await loadHonoSettings(root, GROUP);
    const parsedBinding = Binding.parse(JSON.parse(binding()));
    const controller = new AbortController();
    const request = createDigestFaithfulnessRequest(
      apiOrigin(listener),
      parsedBinding,
      "source words",
      "summary words",
      controller.signal,
    );
    expect(request.url.pathname).toBe(SCORE_PATH);
    expect(request.init.headers[LEASE_HEADER]).toBe("a".repeat(64));
    expect(JSON.parse(request.init.body)).toEqual({
      source_text: "source words",
      summary_text: "summary words",
    });
    expect(await readDigestFaithfulnessResponse(
      Response.json({ version: VERSION, score: 0.73 }),
      controller.signal,
      1024,
    )).toBe(0.73);
    await expect(readDigestFaithfulnessResponse(
      Response.json({ error: "unavailable" }, { status: 503 }),
      controller.signal,
      1024,
    )).rejects.toBeInstanceOf(DigestFaithfulnessUnavailable);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test.each([
  ["enabled and drawn", true, true, "2026-12-18-3", true],
  ["disabled but drawn", false, true, "2026-12-18-3", false],
  ["enabled but not drawn", true, true, "2026-12-18-1", false],
  ["drawn but opted out", true, false, "2026-12-18-3", false],
] as const)("Work opens its bound scorer only when evaluation is %s", async (
  _case, enabled, requested, runId, expected,
) => {
  const root = resolve(import.meta.dir, "../../..");
  // Python's half-rate draw admits run 3 and leaves out run 1 on this date.
  const observability = DigestEvaluationPolicySchema.parse({ evaluation_enabled: enabled, sample_rate: 0.5 });
  let calls = 0;
  const scoring = await prepareDigestScoring({
    root, observability, requested, runId, rawBinding: binding(),
    transport: async (url, init) => {
      expect(url.pathname).toBe(SCORE_PATH);
      expect(init.headers[LEASE_HEADER]).toBe("a".repeat(64));
      calls += 1;
      return Response.json({ version: VERSION, score: 0.73 });
    },
  });
  expect(await scoring?.scorer.score("source", "summary", new AbortController().signal)).toBe(expected ? 0.73 : undefined);
  expect(calls).toBe(expected ? 1 : 0);
});

test("evaluation records capped and full scores with the bound scorer identity", async () => {
      const url = "https://example.test/recorded";
      const urlKey = deriveUrlKey(url);
      const article = ArticleSchema.parse({
        item_id: deriveDigestItemId(urlKey), url_key: urlKey, canonical_url: url, source_id: "feed-a",
        tier: 1, rank_score: 1, title: "Wind report", title_source: "feed",
        text: "a b c d", word_count: 4, source_word_count: 7, token_count: 5,
        truncated: true, truncated_at_tokens: 5, fetched_at: "2026-12-18T12:00:00Z",
        status: "ok", extractor_version: "extract-v1", sanitizer_version: "sanitize-v1",
        section_id: null, tags: [],
      });
      const text = "Wind output grew.";
      const summary = SummarySchema.parse({
        item_id: article.item_id, url_key: urlKey, title: "Wind output", summary: text,
        output_digest: deriveSummaryOutputDigest(text, "Wind output"), model_id: "digest-model",
        generated_at: "2026-12-18T12:10:00Z", status: "ok",
      });
      const evaluation = { chunk_words: 3, chunk_overlap_words: 1 };
      const bandThresholds = { band_high_min: 0.8, band_medium_min: 0.5 };
      const identity = digestScorerVersion({ binding: Binding.parse(JSON.parse(binding())), evaluation, bandThresholds });
      const scores = [0.2, 0.8, 0.1, 0.4, 0.9];
      const seen: string[] = [];
      const row = await buildDigestEvalRow({
        article, summary, fullText: "a b c d e f g", date: "2026-12-18", runId: "2026-12-18-1",
        scorer: { async score(source) { seen.push(source); return scores[seen.length - 1]!; } },
        scorerVersion: identity, evaluation, bandThresholds, signal: new AbortController().signal,
      });
      expect(seen).toEqual(["a b c", "b c d", "a b c", "c d e", "e f g"]);
      expect(row).toMatchObject({
        item_id: article.item_id, output_digest: summary.output_digest, hhem: 0.8,
        hhem_full: 0.9, hhem_delta: -0.1, band: "high", summary_words: 3,
        source_words: 4, source_words_before_cap: 7, truncation_flagged: true,
        source_digest: createHash("sha256").update(article.text!).digest("hex"),
        scorer_version: identity,
      });
      expect(identity).toBe(
        "hhem-2.1-open@bbbbbbbb;weights-cccccccc;inference-f02bc81a;"
        + "metrics-6;window=3/1/anchored;bands=0.80/0.50",
      );
      expect(digestScorerVersion({
        binding: Binding.parse(JSON.parse(binding())),
        evaluation,
        bandThresholds: { band_high_min: 0.125, band_medium_min: 0.375 },
      })).toEndWith("bands=0.12/0.38");
});
