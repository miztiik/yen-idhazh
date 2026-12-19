import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deriveSummaryOutputDigest } from "@idhazh/common-contracts/schemas/summary";
import { ModelUseSchema } from "../../../packages/common-contracts/src/schemas/digest-run-manifest.schema";
import { PublicationInventoryDefaults } from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import {
  deriveDigestItemId,
} from "../../../packages/common-contracts/src/schemas/primitives";
import type { DigestWorkerMembers } from "../src/read-digest-worker-items";

export const DATE = "2026-12-18";
export const RUN_ID = `${DATE}-17`;
export const AT = `${DATE}T08:30:00Z`;

export interface SelectedInput {
  item_id: string;
  url_key: string;
  canonical_url: string;
  feed_id: string;
  worker_assignment: number;
  occurrence_id: string;
  title: string;
}

export function selectedArticle(
  number: number,
  options: { url?: string; worker?: number } = {},
): SelectedInput & Record<string, unknown> {
  const canonical_url = options.url ?? `https://example.test/story?edition=${number}`;
  const url_key = createHash("sha256").update(canonical_url, "utf8").digest("hex");
  return {
    item_id: deriveDigestItemId(url_key),
    url_key,
    canonical_url,
    feed_id: "daily-wire",
    tier: 1,
    publisher_id: null,
    title: `Source headline ${number}`,
    categories: [],
    author: null,
    published_at: AT,
    published_at_source: "source",
    weight: 0.5,
    word_count: 120,
    substance_word_count: 100,
    editorial_rank: number,
    estimated_work: 10,
    worker_assignment: options.worker ?? 0,
    ratings: {
      base_article_score: 0.7,
      marginal_score: 0.7,
      adjustments: [
        { term: "article_pass_rate", value: 0.2 },
        { term: "substance_quality_score", value: 0.2 },
        { term: "domain_diversity_penalty", value: 0 },
        { term: "feed_diversity_penalty", value: 0 },
        { term: "novelty_bonus", value: 0 },
      ],
      recency_score: 0.2,
      feed_authority_score: 0.1,
    },
    timing_at: AT,
    timing_basis: "published_at",
    age_hours: 0,
    freshness_cutoff_at: `${DATE}T00:00:00Z`,
    occurrence_id: `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`,
    fetched_at: AT,
    extractor_version: "extractor-v1",
    sanitizer_version: "sanitizer-v1",
    article_text: `A selected article with enough source text for work item ${number}.`,
  };
}

export function selection(articles: readonly (SelectedInput & Record<string, unknown>)[]) {
  return {
    schema_version: "2026-12-11",
    run_id: RUN_ID,
    attempt: 1,
    date: DATE,
    evaluated_at: AT,
    producer_sha: "a".repeat(40),
    config_sha256: "b".repeat(64),
    rank_offset: 0,
    articles,
  };
}

export function workerPayloads(
  selected: SelectedInput,
  options: { chart?: boolean; outcome?: "ok" | "failed"; evaluation?: number } = {},
): Array<{ name: string; bytes: Uint8Array }> {
  const article = {
    item_id: selected.item_id,
    url_key: selected.url_key,
    canonical_url: selected.canonical_url,
    source_id: selected.feed_id,
    tier: 1,
    status: "ok",
    title: selected.title,
    text: "The complete source text for this article.",
    fetched_at: AT,
    extractor_version: "extractor-v1",
    sanitizer_version: "sanitizer-v1",
    source_form: "article",
    section_id: "world",
    tags: ["policy"],
    events: [],
    entities: [],
    rank_score: 0.7,
    published_at: AT,
    word_count: 100,
    source_word_count: 100,
    truncated: false,
  };
  const summary = {
    item_id: selected.item_id,
    url_key: selected.url_key,
    status: "ok",
    title: `Digest headline for ${selected.item_id}`,
    summary: "A concise report of the selected article's central event.",
    output_digest: deriveSummaryOutputDigest(
      "A concise report of the selected article's central event.",
      `Digest headline for ${selected.item_id}`,
    ),
    model_id: "model",
    generated_at: AT,
    article_kind: "report",
    sentiment: null,
    stances: null,
  };
  const members: Array<{ name: string; bytes: Uint8Array }> = [
    { name: `${selected.item_id}.article.json`, bytes: jsonBytes(article) },
    { name: `${selected.item_id}.summary.json`, bytes: jsonBytes(summary) },
    {
      name: `${selected.item_id}.health.json`,
      bytes: jsonBytes({
        date: DATE,
        run_id: RUN_ID,
        item_id: selected.item_id,
        url_key: selected.url_key,
        canonical_url: selected.canonical_url,
        vertical: null,
        source_id: selected.feed_id,
        machine_job: "work",
        machine_shard: selected.worker_assignment,
        stage: options.outcome === "failed" ? "summarize" : "publish",
        outcome: options.outcome ?? "ok",
        code: options.outcome === "failed" ? "model_refused" : null,
      }),
    },
  ];
  if (options.evaluation !== undefined) {
    members.push({
      name: `${selected.item_id}.eval.json`,
      bytes: jsonBytes({
        date: DATE,
        run_id: RUN_ID,
        item_id: selected.item_id,
        url_key: selected.url_key,
        source_url: selected.canonical_url,
        title: `Digest headline for ${selected.item_id}`,
        vertical: null,
        model_id: "model",
        summary_attempt: 1,
        hhem: options.evaluation,
        hhem_full: options.evaluation,
        hhem_delta: 0,
        truncation_flagged: false,
        compression: 1,
        band: "high",
        summary_words: 10,
        output_digest: summary.output_digest,
        scorer_version: "scorer-v1",
        scored_at: AT,
      }),
    });
  }
  if (options.chart) {
    const dataPath = `digest/${DATE.slice(0, 4)}/${DATE.slice(5, 7)}/${DATE.slice(8, 10)}/${selected.item_id}.json`;
    const data: unknown = JSON.parse(readFileSync(join(
      import.meta.dir, "..", "..", "..", "tests", "fixtures", "contracts", "visual-data",
      "bars-from-the-committed-plan.json",
    ), "utf8"));
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("invalid chart contract fixture");
    }
    members.push({
      name: `${selected.item_id}.visual.json`,
      bytes: jsonBytes({
        item_id: selected.item_id,
        url_key: selected.url_key,
        kind: "chart",
        model_id: "model",
        decided_at: AT,
        visual_state: "rendered",
        data_path: dataPath,
        alt_text: "A chart of the reported values.",
        spec: JSON.stringify({ ...data, item_id: selected.item_id }),
      }),
    });
  }
  return members;
}

export function pipelineInputs() {
  return {
    model_sha256: "a".repeat(64),
    quantisation: "q4",
    runtime_build: "runtime-v1",
    chat_template_sha256: "b".repeat(64),
    prompt_sha256: "c".repeat(64),
    output_schema_sha256: "d".repeat(64),
    truncation_cap_tokens: 1024,
    sampling: { temperature: "0" },
    runtime_flags: { "-np": "1" },
    n_ctx: 4096,
    n_batch: 512,
    n_ubatch: 512,
    n_threads: 4,
    runner_class: "test",
    extractor_version: "extractor-v1",
    sanitizer_version: "sanitizer-v1",
  };
}

export function digestManifestInput() {
  const modelConfigJson = `{"summarizer":{"id":"model","repo":"test/model","file":"model.gguf",
    "quantisation":"q4","sha256":"${pipelineInputs().model_sha256}",
    "server":{"--slot-prompt-similarity":1.0}}}`;
  const model = ModelUseSchema.parse({
    role: "summarize", model_ref: JSON.parse(modelConfigJson).summarizer,
  }).model_ref;
  return {
    runner: "test",
    settings: {
      revision: "a".repeat(40), model, modelConfigJson,
      configDigests: [{ path: "config/idhazh.json", sha256: "b".repeat(64) }],
      evaluationEnabled: true, evaluationSampleRate: 1,
    },
    inventory: { inventory: PublicationInventoryDefaults, dayFileSizes: new Map<string, number>() },
  };
}

export function shard(
  number: number,
  members: readonly { name: string; bytes: Uint8Array }[],
): DigestWorkerMembers {
  const needsInputs = members.some(member => member.name.endsWith(".health.json"))
    && !members.some(member => member.name === "inputs.json");
  return {
    artifact_name: `items-${number}`, shard: number,
    members: needsInputs ? [...members, { name: "inputs.json", bytes: jsonBytes(pipelineInputs()) }] : members,
  };
}

export function jsonBytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}
