/** Does one combined plan publish verified text output without changing selection? */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import { deriveDigestItemId, DigestSelectedArticlesArtifactSchema, ParsedArticleSchema, PLANNER_API_PREFIX, readSelectedArticlesArtifact } from "@idhazh/common-contracts";
import { exportDigestInput } from "../scripts/export-digest-input";
import { requestPlannerHttp } from "../scripts/feed-ingest-plan-http-client";
import { verifyArticleTextArtifactPaths } from "../scripts/feed-ingest-plan-verification";
import { readWorkflowRequest } from "../scripts/feed-ingest-plan-workflow-inputs";
import { countWords } from "../src/count-article-words";
import { runFeedPlan } from "../src/run-feed-plan";
import { parsedArticlesPath } from "../src/selected-artifact-path";
import { createPlanTestServer } from "./plan-test-server";
import { recordedPlan } from "./plan-recordings";
import { source } from "./harvest-recordings";

test("the workflow adapter finds one uncapped record per successful URL before selection", async () => {
  const f = await recordedPlan();
  f.inputs.harvest.config.harvest.max_input_words = 20;
  f.inputs.harvest.config.triage.min_words = 1;
  const transport = f.transport;
  const feedUrl = f.inputs.harvest.sources[0]!.url;
  const story = "https://news.example/story/?edition=other";
  const second = "https://news.example/second";
  const failed = "https://news.example/not-found";
  transport.recordings.responses[feedUrl] = [{ status: 200, body: `
    <rss version="2.0"><channel><title>Fixture</title>
      <item><title>Science story</title><link>${story}</link>
        <pubDate>Wed, 21 Oct 2026 09:15:00 GMT</pubDate><category>Science</category></item>
      <item><title>Duplicate story</title><link>${story}#section</link>
        <pubDate>Wed, 21 Oct 2026 09:15:00 GMT</pubDate><category>Science</category></item>
      <item><title>Undated story</title><link>${second}</link></item>
      <item><title>Fetch failure</title><link>${failed}</link></item>
      <item><title>Empty extraction</title><link>https://news.example/empty-body</link></item>
    </channel></rss>` }];
  const listener = createPlanTestServer(f.inputs, f.runtime);
  try {
    const request = readWorkflowRequest({ ARTICLE_LIMIT: "1", PERSIST_ARTICLE_TEXT: "true" }).request;
    const result = await requestPlannerHttp(listener.origin + PLANNER_API_PREFIX, f.inputs, request, f.directory);
    expect(result.http_status).toBe(200);
    expect(result.summary.selected_count).toBe(1);
    const { parsed_articles_artifact: path, selected_articles_artifact: selected } = result.outputs;
    expect(path).toBe(`${f.inputs.settings.inputs.artifact_root}/${result.summary.run_id}/${result.summary.attempt}/parsed-articles.jsonl`);
    const contents = await Bun.file(join(f.directory, path!)).text();
    expect(contents.endsWith("\n")).toBe(true);
    const rows = contents.trimEnd().split("\n").map(line => ParsedArticleSchema.parse(JSON.parse(line)));
    expect(rows.map(row => row.canonical_url).sort()).toEqual([second, story].sort());
    const fetched = transport.requests.map(request => request.url.href);
    expect(fetched.filter(url => url === story)).toHaveLength(2);
    expect(fetched.filter(url => url === second)).toHaveLength(1);
    expect(rows.find(row => row.canonical_url === story)).toMatchObject({
      feed_id: "recorded-news", feed_url: feedUrl, author: "Page Reporter", categories: ["Science"],
      published_at: "2026-10-21T09:15:00Z", collected_at: "2026-10-21T23:59:59Z",
      run_id: result.summary.run_id, attempt: result.summary.attempt, git_sha: f.runtime.git_sha,
    });
    expect(rows.find(row => row.canonical_url === second)?.published_at).toBeNull();
    const artifact = readSelectedArticlesArtifact(await Bun.file(join(f.directory, selected!)).json());
    const winner = artifact.articles[0]!;
    const original = rows.find(row => row.url_key === winner.url_key)!;
    expect(winner.word_count).toBe(f.inputs.harvest.config.harvest.max_input_words);
    expect(original.word_count).toBe(countWords(original.article_text));
    expect(original.word_count).toBeGreaterThan(winner.word_count);
    expect(original.article_text.startsWith(winner.article_text)).toBe(true);
    expect(contents).not.toContain("exfil.example");
    expect(contents).not.toContain("im_start");
    expect(await Bun.file(join(f.directory, `${path}.part`)).exists()).toBe(false);
    expect(result.outputs.current_run_files).not.toContain(path!);
    expect(JSON.stringify({ summary: result.summary, events: f.events })).not.toContain("The research team published");
    await expect(verifyArticleTextArtifactPaths(f.directory, f.inputs.settings.inputs.artifact_root, {
      ...result.summary, selected_articles_artifact: "elsewhere/selected-articles.json",
    })).rejects.toThrow("Selected text path differs");
    await rm(join(f.directory, path!));
    await expect(verifyArticleTextArtifactPaths(f.directory, f.inputs.settings.inputs.artifact_root, result.summary))
      .rejects.toMatchObject({ code: "ENOENT" });
  } finally { await listener.close(); await f.close(); }
});

test("only an enabled empty plan publishes an empty JSONL file", async () => {
  const f = await recordedPlan([source({ url: "https://news.example/empty.xml" })]);
  const listener = createPlanTestServer(f.inputs, f.runtime);
  try {
    for (const [index, control] of [undefined, "false", "true"].entries()) {
      f.runtime.run_number = String(700 + index);
      f.runtime.attempt = index + 1;
      const request = readWorkflowRequest({ PERSIST_ARTICLE_TEXT: control }).request;
      const result = await requestPlannerHttp(listener.origin + PLANNER_API_PREFIX, f.inputs, request, f.directory);
      expect(result.http_status).toBe(200);
      expect(result.summary.selected_count).toBe(0);
      const path = parsedArticlesPath(f.inputs.settings.inputs.artifact_root,
        { run_id: result.summary.run_id, writer: { attempt: f.runtime.attempt } });
      const file = Bun.file(join(f.directory, path));
      if (control === "true") {
        expect(result.outputs.parsed_articles_artifact).toBe(path);
        expect(await file.text()).toBe("");
      } else {
        expect(result.outputs.parsed_articles_artifact).toBeUndefined();
        expect(await file.exists()).toBe(false);
      }
    }
  } finally { await listener.close(); await f.close(); }
});

test("digest selection seals the surviving extraction, not the first offered slot", async () => {
  const f = await recordedPlan([source({ tier: 3 })]);
  const feed = f.inputs.harvest.sources[0]!;
  const bad = "https://news.example/empty-body";
  const good = "https://news.example/story/?edition=other";
  const listener = createPlanTestServer(f.inputs, f.runtime);
  try {
    f.transport.recordings.responses[feed.url] = [{ status: 200, body: `
    <rss version="2.0"><channel><title>Fixture</title>
      <item><title>No usable extraction</title><link>${bad}</link></item>
      <item><title>Science story</title><link>${good}</link></item>
    </channel></rss>` }];
    const result = await requestPlannerHttp(listener.origin + PLANNER_API_PREFIX, f.inputs,
      { article_limit: 1, persist_article_text: true }, f.directory);
    expect(result.summary.status).toBe("completed");
    const member = join(f.directory, result.outputs.selected_articles_artifact!);
    const bytes = await Bun.file(member).bytes();
    const selection = DigestSelectedArticlesArtifactSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
    expect(f.transport.requests.map(request => request.url.href)).toEqual(expect.arrayContaining([bad, good]));
    expect(selection.articles.map(row => row.canonical_url)).toEqual([good]);
    const [chosen] = selection.articles;
    expect(chosen!.article_text).toBeTruthy();
    expect(chosen).toMatchObject({ tier: 3, item_id: deriveDigestItemId(chosen!.url_key) });
    expect(chosen!.fetched_at).toBe(f.runtime.observation_clock!().toISOString().replace(".000", ""));
    const request = { operation: "work", member, max_items: 1,
      max_body_bytes: f.inputs.harvest.extraction.max_body_bytes,
      run_id: selection.run_id, date: selection.date, producer_sha: f.runtime.git_sha,
      attempt: selection.attempt, shard: 0, shards: 1,
      artifact_sha256: createHash("sha256").update(bytes).digest("hex"),
    };
    const exported = await exportDigestInput(request);
    expect(exported).toMatchObject({
      articles: [{ item_id: deriveDigestItemId(chosen!.url_key), article_text: chosen!.article_text }],
    });
    for (const change of [
      { attempt: request.attempt + 1 }, { shard: request.shards },
      { artifact_sha256: "0".repeat(64) }, { producer_sha: "b".repeat(40) },
    ]) {
      await expect(exportDigestInput({ ...request, ...change })).rejects.toBeInstanceOf(Error);
    }
    const { articles: _missing, ...incomplete } = selection;
    const partial = JSON.stringify(incomplete);
    await Bun.write(member, partial);
    await expect(exportDigestInput({
      ...request, artifact_sha256: createHash("sha256").update(partial).digest("hex"),
    })).rejects.toBeInstanceOf(Error);
  } finally { await listener.close(); await f.close(); }
});

test("cancellation after a successful extraction discards the unfinished export", async () => {
  const f = await recordedPlan();
  const cancellation = new AbortController();
  const path = join(f.directory, parsedArticlesPath(f.inputs.settings.inputs.artifact_root,
    { run_id: "2026-10-21-700", writer: { attempt: f.runtime.attempt ?? 1 } }));
  let observedAppend = false;
  try {
    const result = await runFeedPlan({ persist_article_text: true }, f.inputs, {
      ...f.runtime, signal: cancellation.signal,
      progress: event => {
        if (event.eventType === "ARTICLE_HARVEST_COMPLETED" && event.output_count === 1) {
          observedAppend ||= existsSync(`${path}.part`);
          cancellation.abort();
        }
      },
    });
    expect(observedAppend).toBe(true);
    expect(result.row.status).not.toBe("completed");
    expect(await Bun.file(path).exists()).toBe(false);
    expect(await Bun.file(`${path}.part`).exists()).toBe(false);
  } finally { await f.close(); }
});

test("an export write failure keeps selected work but cannot expose a ready pair", async () => {
  const f = await recordedPlan();
  const path = join(f.directory, parsedArticlesPath(f.inputs.settings.inputs.artifact_root,
    { run_id: "2026-10-21-700", writer: { attempt: f.runtime.attempt ?? 1 } }));
  const listener = createPlanTestServer(f.inputs, f.runtime);
  try {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.part`, "occupied");
    const result = await requestPlannerHttp(listener.origin + PLANNER_API_PREFIX,
      f.inputs, { persist_article_text: true, article_limit: 1 }, f.directory);
    expect(result.http_status).toBe(500);
    expect(result.summary).toMatchObject({
      planning_complete: true, selected_count: 1, failure: { operation: "prepare-artifacts", system_code: "EEXIST" },
    });
    expect(result.outputs.parsed_articles_artifact).toBeUndefined();
    expect(await Bun.file(path).exists()).toBe(false);
    expect(await Bun.file(`${path}.part`).text()).toBe("occupied");
    expect(await Bun.file(join(f.directory, result.outputs.selected_articles_artifact!)).exists()).toBe(true);
  } finally { await listener.close(); await f.close(); }
});
