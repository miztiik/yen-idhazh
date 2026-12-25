import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deriveDigestItemId,
  deriveUrlKey,
} from "@idhazh/common-contracts";
import { deriveSummaryOutputDigest } from "@idhazh/common-contracts/schemas/summary";
import type { PipelineInputs } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import {
  writeDigestItemMembers,
  writeDigestPipelineInputs,
  writeDigestPreparedArticle,
  writeDigestItemProgress,
} from "../src/write-digest-item-members";
import {
  ARTICLE_MEMBER_SUFFIX,
  HEALTH_MEMBER_SUFFIX,
  PIPELINE_INPUTS_FILENAME,
  SUMMARY_MEMBER_SUFFIX,
  VISUAL_MEMBER_SUFFIX,
} from "../src/digest-item-members";

function itemMembers() {
  const date = "2026-12-18";
  const runId = `${date}-1`;
  const canonicalUrl = "https://news.example/worker-item";
  const urlKey = deriveUrlKey(canonicalUrl);
  const itemId = deriveDigestItemId(urlKey);
  const writer = {
    run_id: runId,
    attempt: 1,
    job: "work",
    pipeline_name: "digest",
    task_name: "work",
    shard: 0,
    producer: "stages.work",
    git_sha: "c".repeat(40),
  } as const;
  const article = ArticleSchema.parse({
    item_id: itemId,
    url_key: urlKey,
    canonical_url: canonicalUrl,
    source_id: "news-feed",
    tier: 1,
    rank_score: 1,
    title: "A recorded headline",
    title_source: "feed",
    text: "A complete source article.",
    word_count: 4,
    source_word_count: 4,
    token_count: 5,
    fetched_at: `${date}T12:00:00Z`,
    published_at: `${date}T11:00:00Z`,
    status: "ok",
    extractor_version: "extractor-1",
    sanitizer_version: "sanitizer-1",
    section_id: null,
    tags: [],
  });
  const summaryText = "The article reports a completed and measured outcome.";
  const summary = SummarySchema.parse({
    item_id: itemId,
    url_key: urlKey,
    title: article.title,
    summary: summaryText,
    output_digest: deriveSummaryOutputDigest(summaryText, article.title),
    model_id: "model-a",
    generated_at: `${date}T12:01:00Z`,
    status: "ok",
  });
  const visual = VisualDecisionSchema.parse({
    item_id: itemId,
    url_key: urlKey,
    kind: "none",
    rationale: "No chart was proposed.",
    none_reason: "model_declined",
    model_id: summary.model_id,
    decided_at: `${date}T12:02:00Z`,
  });
  const health = ItemHealthRowSchema.parse({
    date,
    run_id: runId,
    item_id: itemId,
    url_key: urlKey,
    canonical_url: canonicalUrl,
    vertical: null,
    source_id: "news-feed",
    stage: "publish",
    outcome: "ok",
    machine_job: "work",
    machine_pipeline_name: "digest",
    machine_task_name: "work",
    machine_shard: 0,
  });
  return { writer, article, summary, visual, health, itemId };
}

function pipelineInputs(): PipelineInputs {
  return {
    model_sha256: "a".repeat(64),
    quantisation: "q4",
    runtime_build: "runner-1",
    chat_template_sha256: "b".repeat(64),
    prompt_sha256: "c".repeat(64),
    turn_markers_sha256: null,
    output_schema_sha256: "d".repeat(64),
    truncation_cap_tokens: 20000,
    sampling: { temperature: "0.2" },
    runtime_flags: { "--jinja": "set" },
    n_ctx: 32768,
    n_batch: 512,
    n_ubatch: 256,
    n_threads: 4,
    runner_class: "ubuntu-latest",
    extractor_version: "extractor-1",
    sanitizer_version: "sanitizer-1",
  };
}

test("writes validated item members and seals them with health last", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-worker-write-"));
  const itemsDirectory = join(root, "items");
  const { writer, article, summary, visual, health, itemId } = itemMembers();
  try {
    await writeDigestPreparedArticle(itemsDirectory, article);
    const prefix = join(itemsDirectory, itemId);
    const savedArticle = JSON.parse(await readFile(`${prefix}${ARTICLE_MEMBER_SUFFIX}`, "utf8"));
    expect(savedArticle).toMatchObject({
      item_id: itemId,
      status: "ok",
      version: "2026-12-08",
    });
    expect(savedArticle).not.toHaveProperty("context_cropped");
    await expect(readFile(`${prefix}${HEALTH_MEMBER_SUFFIX}`)).rejects.toMatchObject({ code: "ENOENT" });
    await writeDigestItemProgress({ itemsDirectory, article, summary, visual });
    expect(JSON.parse(await readFile(`${prefix}${SUMMARY_MEMBER_SUFFIX}`, "utf8"))).toMatchObject({
      item_id: itemId,
      status: "ok",
    });
    await expect(readFile(`${prefix}${HEALTH_MEMBER_SUFFIX}`)).rejects.toMatchObject({ code: "ENOENT" });
    await writeDigestItemMembers({
      itemsDirectory,
      writer,
      article,
      summary,
      visual,
      health,
    });

    expect(JSON.parse(await readFile(`${prefix}${ARTICLE_MEMBER_SUFFIX}`, "utf8"))).toMatchObject({
      item_id: itemId,
      status: "ok",
    });
    expect(JSON.parse(await readFile(`${prefix}${SUMMARY_MEMBER_SUFFIX}`, "utf8"))).toMatchObject({
      item_id: itemId,
      status: "ok",
    });
    expect(JSON.parse(await readFile(`${prefix}${VISUAL_MEMBER_SUFFIX}`, "utf8"))).toMatchObject({
      item_id: itemId,
      kind: "none",
    });
    expect(JSON.parse(await readFile(`${prefix}${HEALTH_MEMBER_SUFFIX}`, "utf8"))).toMatchObject({
      item_id: itemId,
      outcome: "ok",
    });

    await expect(writeDigestItemMembers({
      itemsDirectory,
      writer,
      article: ArticleSchema.parse({ ...article, text: "changed after sealing" }),
      summary,
      visual,
      health,
    })).rejects.toThrow("already sealed");
    await expect(writeDigestPreparedArticle(itemsDirectory, article)).rejects.toThrow("already sealed");
    await expect(writeDigestItemProgress({ itemsDirectory, article, summary })).rejects.toThrow("already sealed");
    expect(JSON.parse(await readFile(`${prefix}${ARTICLE_MEMBER_SUFFIX}`, "utf8")).text)
      .toBe(article.text);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("writes shared pipeline inputs with stable bytes regardless of key insertion order", async () => {
  const root = await mkdtemp(join(tmpdir(), "digest-worker-inputs-"));
  const itemsDirectory = join(root, "items");
  const first = pipelineInputs();
  const second: PipelineInputs = {
    sanitizer_version: first.sanitizer_version,
    extractor_version: first.extractor_version,
    runner_class: first.runner_class,
    n_threads: first.n_threads,
    n_ubatch: first.n_ubatch,
    n_batch: first.n_batch,
    n_ctx: first.n_ctx,
    runtime_flags: first.runtime_flags,
    sampling: first.sampling,
    truncation_cap_tokens: first.truncation_cap_tokens,
    output_schema_sha256: first.output_schema_sha256,
    turn_markers_sha256: first.turn_markers_sha256,
    prompt_sha256: first.prompt_sha256,
    chat_template_sha256: first.chat_template_sha256,
    runtime_build: first.runtime_build,
    quantisation: first.quantisation,
    model_sha256: first.model_sha256,
  };
  try {
    await writeDigestPipelineInputs(itemsDirectory, first);
    const firstBytes = await readFile(join(itemsDirectory, PIPELINE_INPUTS_FILENAME), "utf8");
    await writeDigestPipelineInputs(itemsDirectory, second);
    const secondBytes = await readFile(join(itemsDirectory, PIPELINE_INPUTS_FILENAME), "utf8");
    expect(secondBytes).toBe(firstBytes);
    expect(JSON.parse(firstBytes)).toEqual(first);
    await expect(writeDigestPipelineInputs(itemsDirectory, {
      ...first, runtime_build: "different-build",
    })).rejects.toThrow("inputs differ");
    expect(await readFile(join(itemsDirectory, PIPELINE_INPUTS_FILENAME), "utf8")).toBe(firstBytes);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
