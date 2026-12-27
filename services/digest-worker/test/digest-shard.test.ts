import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import {
  deriveDigestItemId,
  deriveUrlKey,
  DIGEST_SELECTED_ARTICLES_VERSION,
  PlannerRunResponseSchema,
  createChildContext,
  createRootContext,
  readTraceContext,
  readDigestSelection,
  STORY_FACTS_FILENAME,
  StoryFactsSchema,
  writeTraceContext,
  WorkerSummaryCaptureReadSchema,
} from "@idhazh/common-contracts";
import { createTaskPerformanceHandler, verifyTaskPerformanceReceipt } from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { loadConfig } from "@idhazh/host-probes/config";
import { START_ITEM_WINDOW_PATH, START_TASK_PROFILE_PATH } from "@idhazh/host-probes/api";
import { ServingApiError } from "@idhazh/llama-serving/contracts";
import { ARTICLE_VERSION, ARTICLE_WRITE_VERSION, ArticleSchema } from "@idhazh/common-contracts/schemas/article";
import { deriveSummaryOutputDigest, SummarySchema } from "@idhazh/common-contracts/schemas/summary";
import { ItemHealthRowSchema } from "@idhazh/common-contracts/schemas/item-health-row";
import { EvalRowSchema } from "@idhazh/common-contracts/schemas/eval-row";
import { PipelineInputsSchema } from "@idhazh/common-contracts/schemas/pipeline-inputs";
import { VisualDecisionSchema } from "@idhazh/common-contracts/schemas/visual-decision";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { assembleDigestDay } from "../../../backend/digest-publication/src/assemble-digest-day";
import { readCurrentDigestShards } from "../../digest-publisher/src/read-current-digest-shards";
import { countDigestShard } from "../../feed-ingest-plan/scripts/count-digest-shard";
import { recordDigestShard } from "../src/record-digest-shard";
import { requestDigestSummary, type DigestModelExchange } from "../src/digest-model-exchange";
import { fitDigestSummaryArticle } from "../src/fit-digest-summary-article";
import { prepareDigestShardArticles } from "../src/prepare-digest-shard-articles";
import { prepareDigestShardWork } from "../src/prepare-digest-shard-work";
import { processDigestShardWork } from "../src/process-digest-shard-work";
import { runDigestShard } from "../src/run-digest-shard";
import { createDigestMachine } from "../src/record-digest-performance";
import { retainDigestPerformanceFile } from "../src/retain-digest-performance";
import { writeDigestPreparedArticle, writeDigestPipelineInputs } from "../src/write-digest-item-members";
import { extractDigestVisualElements } from "@idhazh/visuals";
import { prepareDigestVisualCandidates } from "../src/prepare-digest-visual-candidates";
import { serializeVisualData, VisualsConfigSchema } from "@idhazh/visuals";
import { VisualDataSchema } from "@idhazh/common-contracts/schemas/visual-data";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import { readWorkDeliveryEvidence } from "../scripts/read-work-receipts";
import { readWorkflowDigestShard } from "../scripts/read-workflow-digest-shard";
import { recordDigestShardLaunch } from "../scripts/record-digest-shard";
import { readRetainedWorkVisualAttempts, retainWorkVisualAttempt } from "../scripts/retain-work-visual-attempts";
import { digestTracePaths, deriveWorkReceipt } from "../../digest-publisher/src/derive-work-receipt-scopes";
import { isPlainArchiveMemberName } from "../../digest-publisher/src/read-retained-archive";
import { stageWorkReceiptsArchive } from "../src/stage-work-receipts-archive";
import {
  WORK_RECEIPTS_MANIFEST_FILE, WorkReceiptsManifestSchema,
} from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import { createDigestWorkEvents } from "../src/record-digest-work-events";
import { verifyDigestRecordFiles } from "../src/prepare-digest-record-delivery";
import type { DigestRecordCompletedFile } from "../src/prepare-digest-record-delivery";
import { prepareDigestVisualAttemptRecorder } from "../src/prepare-digest-visual-attempt-recorder";
import { createDigestCaptureWriter } from "../src/write-digest-private-capture";
import { resolveDigestPrivateDirectories } from "../src/resolve-digest-private-directories";
import { recordedDigestExchange, recordedDigestServing, recordedModelClient } from "./recorded-digest-serving";
import { readDigestReplayIds, readReplayArticles, readReplaySelection } from "../src/read-retained-digest-inputs";
import { runRetainedDigestCalls } from "../src/run-retained-digest-calls";

const temporaryRoots: string[] = [];
const exec = promisify(execFile);
const PLANNER_HTTP_TEST_TIMEOUT_MS = 120_000;
const PLANNER_AND_WORK_TEST_TIMEOUT_MS = PLANNER_HTTP_TEST_TIMEOUT_MS + 30_000;
const captureMarkers = {
  systemOpening: "<|im_start|>system\n",
  userOpening: "<|im_start|>user\n",
  closing: "<|im_sep|>",
  replyOpening: "<|im_start|>assistant",
  thinkingOpening: "<|im_start|>assistant",
  systemPlacement: "own_turn",
  systemJoiner: "",
  thinkingClose: null,
} as const;

async function temporaryRoot(): Promise<string> {
  const root = join(import.meta.dir, "..", `.digest-worker-${randomUUID()}`);
  await mkdir(root);
  temporaryRoots.push(root);
  return root;
}

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

function selectedArticle(index: number) {
  const url = `https://example.test/wind?article=${index}`;
  const url_key = deriveUrlKey(url);
  return {
    url_key,
    feed_id: "feed-a",
    publisher_id: null,
    canonical_url: url,
    title: `Wind report ${index}`,
    categories: [],
    author: null,
    published_at: "2026-12-18T10:00:00Z",
    published_at_source: "source",
    weight: 1,
    word_count: 10,
    substance_word_count: 10,
    editorial_rank: index,
    estimated_work: 10,
    worker_assignment: 0,
    ratings: {
      base_article_score: 0,
      marginal_score: 0,
      adjustments: [
        { term: "article_pass_rate", value: 0 },
        { term: "substance_quality_score", value: 0 },
        { term: "domain_diversity_penalty", value: 0 },
        { term: "feed_diversity_penalty", value: 0 },
        { term: "novelty_bonus", value: 0 },
      ],
      recency_score: 0,
      feed_authority_score: 0,
    },
    timing_at: "2026-12-18T10:00:00Z",
    timing_basis: "published_at",
    age_hours: 1,
    freshness_cutoff_at: "2026-12-18T00:00:00Z",
    occurrence_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    fetched_at: "2026-12-18T12:00:00Z",
    extractor_version: "extract-v1",
    sanitizer_version: "sanitize-v1",
    article_text: "Wind power increased from 20 MW to 40 MW over one year.",
    tier: 1,
    item_id: deriveDigestItemId(url_key),
  };
}

function articleOf(selected: ReturnType<typeof selectedArticle>) {
  return ArticleSchema.parse({
    item_id: selected.item_id,
    url_key: selected.url_key,
    source_url: selected.canonical_url,
    canonical_url: selected.canonical_url,
    source_id: selected.feed_id,
    tier: selected.tier,
    section_id: null,
    tags: [],
    rank_score: 0,
    title: selected.title,
    title_source: "feed",
    text: selected.article_text,
    word_count: selected.word_count,
    source_word_count: selected.word_count,
    token_count: 12,
    fetched_at: selected.fetched_at,
    status: "ok",
    extractor_version: selected.extractor_version,
    sanitizer_version: selected.sanitizer_version,
  });
}

function summaryOf(selected: ReturnType<typeof selectedArticle>) {
  const summary = "Wind capacity doubled.";
  const title = "Wind capacity grows";
  return SummarySchema.parse({
    item_id: selected.item_id,
    url_key: selected.url_key,
    title,
    summary,
    output_digest: deriveSummaryOutputDigest(summary, title),
    model_id: "digest-model",
    generated_at: "2026-12-18T12:10:00Z",
    status: "ok",
  });
}

function healthOf(selected: ReturnType<typeof selectedArticle>) {
  const visual = visualOf(selected);
  const visualId = createHash("sha256")
    .update(["visual-id-v1", visual.item_id, visual.url_key, visual.decided_at].join("\0")).digest("hex");
  return ItemHealthRowSchema.parse({
    date: "2026-12-18",
    run_id: "2026-12-18-1",
    item_id: selected.item_id,
    url_key: selected.url_key,
    canonical_url: selected.canonical_url,
    source_id: selected.feed_id,
    vertical: null,
    stage: "publish",
    outcome: "ok",
    source_chars: selected.article_text.length,
    source_words: selected.word_count,
    source_words_before_cap: selected.word_count,
    machine_shard: 0,
    machine_job: "work",
    visual_id: visualId,
  });
}

function evalOf(selected: ReturnType<typeof selectedArticle>) {
  const summary = summaryOf(selected);
  return EvalRowSchema.parse({
    date: "2026-12-18",
    run_id: "2026-12-18-1",
    item_id: selected.item_id,
    url_key: selected.url_key,
    source_url: selected.canonical_url,
    title: selected.title,
    vertical: null,
    model_id: "digest-model",
    summary_attempt: 1,
    hhem: 0.9,
    hhem_full: 0.8,
    hhem_delta: 0.1,
    truncation_flagged: false,
    compression: 0.5,
    band: "high",
    source_words_before_cap: selected.word_count,
    source_words: selected.word_count,
    summary_words: 3,
    pipeline_fingerprint: null,
    output_digest: summary.output_digest,
    scorer_version: "recorded-scorer",
    scored_at: "2026-12-18T12:11:00Z",
    score_ms: 4,
  });
}

function visualOf(selected: ReturnType<typeof selectedArticle>) {
  return VisualDecisionSchema.parse({
    item_id: selected.item_id,
    url_key: selected.url_key,
    kind: "none",
    rationale: "The model declined a chart",
    model_reason: null,
    spec: null,
    data_path: null,
    alt_text: null,
    model_id: "digest-model",
    decided_at: "2026-12-18T12:10:00Z",
    none_reason: "model_declined",
  });
}

function pipelineInputs() {
  return PipelineInputsSchema.parse({
    model_sha256: "1".repeat(64),
    quantisation: "Q4_K_M",
    runtime_build: "llama.cpp",
    chat_template_sha256: "2".repeat(64),
    prompt_sha256: "3".repeat(64),
    output_schema_sha256: "4".repeat(64),
    truncation_cap_tokens: 10000,
    sampling: { temperature: "0.2" },
    runtime_flags: { "-c": "8192" },
    n_ctx: 8192,
    n_batch: 512,
    n_ubatch: 128,
    n_threads: 4,
    runner_class: "standard",
    extractor_version: "extract-v1",
    sanitizer_version: "sanitize-v1",
  });
}

async function writeRecording(root: string) {
  const date = "2026-12-18";
  const run_id = `${date}-1`;
  const first = selectedArticle(1);
  const interrupted = selectedArticle(2);
  const selection = {
    schema_version: DIGEST_SELECTED_ARTICLES_VERSION,
    run_id,
    attempt: 1,
    date,
    evaluated_at: `${date}T12:00:00Z`,
    producer_sha: "a".repeat(40),
    config_sha256: "b".repeat(64),
    rank_offset: 0,
    articles: [first, interrupted],
  };
  const selectedArticlesPath = join(root, "selected-articles.json");
  const itemsDirectory = join(root, "items");
  const configDirectory = join(root, "config");
  const stateRoot = join(root, "state");
  await Promise.all([
    mkdir(itemsDirectory),
    mkdir(configDirectory),
    mkdir(stateRoot),
  ]);
  await writeFile(selectedArticlesPath, JSON.stringify(selection));
  await writeFile(join(itemsDirectory, "inputs.json"), JSON.stringify(pipelineInputs()));
  await Promise.all([
    writeFile(join(itemsDirectory, `${first.item_id}.article.json`), JSON.stringify(articleOf(first))),
    writeFile(join(itemsDirectory, `${first.item_id}.summary.json`), JSON.stringify(summaryOf(first))),
    writeFile(join(itemsDirectory, `${first.item_id}.health.json`), JSON.stringify(healthOf(first))),
    writeFile(join(itemsDirectory, `${first.item_id}.eval.json`), JSON.stringify(evalOf(first))),
    writeFile(join(itemsDirectory, `${first.item_id}.visual.json`), JSON.stringify(visualOf(first))),
    writeFile(join(itemsDirectory, `${interrupted.item_id}.article.json`), JSON.stringify(articleOf(interrupted))),
  ]);
  const registration = (name: string) => ({
    name,
    grain: "raw-and-compact",
    prefix: [name],
    suffix: null,
    publish_to_data_explorer: true,
  });
  await writeFile(join(configDirectory, "ledgers.json"), JSON.stringify({
    families: ["item-health", "summary-quality-evals", "visual-design-attempts"].map(name => ({
      name,
      lifecycle_status: "active",
      description: `${name} records`,
      onboarded: date,
      ledgers: [registration(name)],
    })),
  }));
  const applicationConfig = await Bun.file(
    resolve(import.meta.dir, "../../../config/idhazh.json"),
  ).json();
  await writeFile(join(configDirectory, "idhazh.json"), JSON.stringify(applicationConfig));
  return { selectedArticlesPath, itemsDirectory, stateRoot, configDirectory, first, interrupted, run_id };
}

function recordInput(recording: Awaited<ReturnType<typeof writeRecording>>, dispatchCount = 1) {
  return {
    selectedArticlesPath: recording.selectedArticlesPath,
    itemsDirectory: recording.itemsDirectory,
    stateRoot: recording.stateRoot,
    configDirectory: recording.configDirectory,
    dispatchCount,
    shard: 0,
    writer: {
      run_id: recording.run_id,
      attempt: 1,
      job: "work",
      pipeline_name: "digest",
      task_name: "work",
      shard: 0,
      producer: "stages.work",
      git_sha: "c".repeat(40),
    },
  } as const;
}

function checkoutRevision(root: string) {
  const checkout = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root });
  if (!checkout.success) throw new Error("Cannot verify the replay checkout");
  return checkout.stdout.toString().trim();
}

async function admitPlannerHttpArtifact(repo: string, root: string, empty: boolean) {
  const revision = checkoutRevision(repo);
  const selectedArticlesPath = join(root, "selected-articles.json");
  const { stdout } = await exec(process.execPath, [
    "run", "--no-install", "--no-env-file",
    join(repo, "services", "feed-ingest-plan", "test", "produce-digest-selection.ts"),
    "--selection", selectedArticlesPath, "--revision", revision, ...(empty ? ["--empty"] : []),
  ], { cwd: repo, timeout: PLANNER_HTTP_TEST_TIMEOUT_MS, windowsHide: true });
  const { date, dispatch_count: dispatchCount, run_id: runId, attempt } = PlannerRunResponseSchema.parse(JSON.parse(stdout));
  expect(await countDigestShard(selectedArticlesPath, { date, dispatchCount, shard: 0 })).toBe(empty ? 0 : 1);
  const admitted = await readWorkflowDigestShard({
    root: repo, selectedArticlesPath, signal: new AbortController().signal,
    controls: { date, dispatchCount: String(dispatchCount), shard: "0", faithfulness: "false" },
    actions: { GITHUB_RUN_ID: runId.slice(date.length + 1), GITHUB_RUN_ATTEMPT: String(attempt), GITHUB_SHA: revision },
  });
  expect(admitted.hasItems).toBe(!empty);
  return admitted;
}

function recordedTemplate(payload: Record<string, unknown>) {
  const messages = payload.messages as { role: string; content: string }[];
  return { prompt: messages.map(message => `<|im_start|>${message.role}\n${message.content}<|im_sep|>`
  ).join("") + "<|im_start|>assistant" };
}

test("Work preflight binds the selection to Actions without inferring away empty matrix slots", async () => {
  const recording = await writeRecording(await temporaryRoot());
  const root = resolve(import.meta.dir, "../../../");
  const revision = checkoutRevision(root);
  const selection = await Bun.file(recording.selectedArticlesPath).json();
  await writeFile(recording.selectedArticlesPath, JSON.stringify({ ...selection, producer_sha: revision }));
  const run = (controls: object, actions: NodeJS.ProcessEnv) => readWorkflowDigestShard({
    root, selectedArticlesPath: recording.selectedArticlesPath, controls, actions,
    signal: new AbortController().signal,
  });
  const controls = { date: selection.date, dispatchCount: "3", shard: "2", faithfulness: "false" };
  const actions = { GITHUB_RUN_ID: selection.run_id.slice(selection.date.length + 1),
    GITHUB_RUN_ATTEMPT: String(selection.attempt), GITHUB_SHA: revision };
  expect(await run(controls, actions)).toMatchObject({ hasItems: false, writer: { shard: 2, git_sha: revision } });
  await expect(run({ ...controls, shard: "3" }, actions)).rejects.toThrow("outside the planned matrix");
  await expect(run(controls, { ...actions, GITHUB_RUN_ATTEMPT: "2" })).rejects.toThrow("Actions run, attempt");
  await writeFile(recording.selectedArticlesPath, JSON.stringify(selection));
  await expect(run(controls, actions)).rejects.toThrow("Actions run, attempt, day or revision");
});

test("native Work prepares and records a selected article using recorded service replies", async () => {
  const root = await temporaryRoot();
  const repo = resolve(import.meta.dir, "../../../");
  const { selection, selectedArticlesPath, writer, dispatchCount, shard } = await admitPlannerHttpArtifact(repo, root, false);
  expect(selection.articles).toHaveLength(1);
  const selected = selection.articles[0]!;
  const initial = await recordedDigestExchange(repo);
  const stateRoot = join(root, "state");
  const itemsDirectory = join(root, "native-items");
  const performanceDirectory = join(root, "performance");
  const captureDirectory = join(root, "captures");
  let summaryMessages: { role: string; content: string }[] = [];
  let summaryBudget: unknown;
  const completedVisuals: DigestRecordCompletedFile[] = [];
  let analysisTrace = "";
  const result = await runDigestShard({
    root: repo, selectedArticlesPath, itemsDirectory, performanceDirectory,
    captureDirectory, storyFactsDirectory: join(root, "story-facts"),
    visualAttemptStateRoot: stateRoot,
    onVisualAttempt: file => { completedVisuals.push(file); },
    dispatchCount, shard, writer,
    faithfulness: false, signal: new AbortController().signal, searchBinding: null,
    textAnalysisTransport: async (_url, init) => {
      // The story facts ask for a parse after the analysis; only the analysis is traced.
      if (!(init.body as string).includes("linguistic_tokens")) {
        analysisTrace = new Headers(init.headers).get("traceparent") ?? "";
      }
      return Response.json({
        features: [
          { feature: "entities", status: "complete", data: { mentions: [] } },
          { feature: "sentences", status: "complete", data: { sentences: [] } },
        ],
      });
    },
    serving: await recordedDigestServing(repo, async (url, payload) => {
      if (url.endsWith("/apply-template")) return recordedTemplate(payload);
      if (url.endsWith("/tokenize")) return { tokens: Array(90).fill(1) };
      summaryMessages = payload.messages as { role: string; content: string }[];
      summaryBudget = payload.max_tokens;
      return {
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          title: "Researchers measure building energy use",
          summary: "Researchers reported that electricity use fell, while noting that weather and occupancy could change the result.",
          classification: {
            article_kind: initial.taxonomy.article_kinds[0]!.id,
            sentiment: initial.taxonomy.sentiments[0]!.id,
            stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
          },
        }) } }],
        usage: { prompt_tokens: 90, completion_tokens: 42 },
        timings: { prompt_ms: 1, predicted_ms: 2, cache_n: 18 },
        id_slot: 0, tokens_cached: 64,
      };
    }),
  });
  expect(result).toEqual({ planned: 1, completed: 1, abandoned: 0 });
  // The recorded reply answers no parse, so the shard's facts hold the text's fingerprint and no action.
  const facts = StoryFactsSchema.parse(JSON.parse((await readFile(join(root, "story-facts", STORY_FACTS_FILENAME), "utf8")).trim()));
  expect(facts).toMatchObject({ story_key: selected.item_id, did: null, fingerprint_complete: true });
  const tracePath = join(performanceDirectory, ...digestTracePaths(writer).source_path.split("/"));
  const traceText = await readFile(tracePath, "utf8");
  const span = JSON.parse(traceText.trim());
  expect(span.name).toBe("analyze");
  expect(span.attributes.item_id).toBe(selected.item_id);
  expect(analysisTrace.startsWith(`00-${span.trace_id}-${span.span_id}-`)).toBe(true);
  expect(traceText).not.toContain(selected.article_text);
  const retainedArticle = await Bun.file(join(itemsDirectory, `${selected.item_id}.article.json`)).json();
  expect(retainedArticle).toMatchObject({
    version: ARTICLE_WRITE_VERSION,
    item_id: selected.item_id, url_key: selected.url_key, canonical_url: selected.canonical_url,
    text: selected.article_text, source_word_count: selected.article_text.split(/\s+/u).length,
    extractor_version: selected.extractor_version, sanitizer_version: selected.sanitizer_version,
    section_id: null, tags: ["chips"],
  });
  expect(retainedArticle).not.toHaveProperty("vertical");
  expect(retainedArticle).not.toHaveProperty("context_cropped");
  const retainedSummary = SummarySchema.parse(await Bun.file(join(itemsDirectory, `${selected.item_id}.summary.json`)).json());
  expect(retainedSummary).toMatchObject({ item_id: selected.item_id, url_key: selected.url_key, status: "ok" });
  const inputs = await Bun.file(join(itemsDirectory, "inputs.json")).json();
  expect(inputs.turn_markers_sha256).toMatch(/^[a-f0-9]{64}$/u);
  const capture = await Bun.file(join(captureDirectory, `${selected.item_id}.summary.json`)).json();
  expect(WorkerSummaryCaptureReadSchema.safeParse(capture).success).toBe(true);
  const expectedPrompt = summaryMessages.map(message =>
    `<|im_start|>${message.role}\n${message.content}<|im_sep|>`
  ).join("") + "<|im_start|>assistant";
  expect(capture.prompt).toBe(expectedPrompt);
  expect(capture.prompt_sha256).toBe(createHash("sha256").update(expectedPrompt).digest("hex"));
  expect(capture.reply).toContain("Researchers measure building energy use");
  expect(capture.cost).toMatchObject({ kind: "summarize", input_tokens: 90, output_tokens: 42 });
  const health = ItemHealthRowSchema.parse(await Bun.file(join(itemsDirectory, `${selected.item_id}.health.json`)).json());
  const visual = VisualDecisionSchema.parse(await Bun.file(join(itemsDirectory, `${selected.item_id}.visual.json`)).json());
  expect(visual).toMatchObject({ kind: "none", none_reason: "not_reachable", asked_the_model: true });
  expect(health).toMatchObject({
    summary_budget_tokens: summaryBudget, run_visual_decision: false, slot_id: 0, kv_tokens_at_start: 64,
    prefix_shared_with_previous: true, summary_cache_pct: 20, summary_prefill_tokens_per_s: 72_000,
    summary_decode_tokens_per_s: 21_000, summary_finish_reason: "stop", label_budget_tokens: null,
    n_ctx_configured: inputs.n_ctx, n_threads: inputs.n_threads, n_batch: inputs.n_batch,
    model_quantisation: inputs.quantisation.toLowerCase(), temperature: Number(inputs.sampling.temperature),
  });
  expect(health.summary_ms).toBeGreaterThanOrEqual(0);
  expect(health.model_wait_ms).toBe(Math.max(health.summarize_ms! - 3, 0));
  expect(health.stage_gap_ms).toBe(health.item_total_ms! - health.analyze_ms! - health.summarize_ms!);
  expect(completedVisuals).toHaveLength(1);
  expect(completedVisuals[0]!.visual_id).toMatch(/^[a-f0-9]{64}$/u);
  const persisted = await recordDigestShard({
    selectedArticlesPath, itemsDirectory, stateRoot, configDirectory: join(repo, "config"), dispatchCount, shard, writer,
  });
  expect(persisted).toMatchObject({ status: "written", items_planned: 1, items_recorded: 1 });
}, PLANNER_AND_WORK_TEST_TIMEOUT_MS);

test("a parse too slow for its limit costs no article its entities or sentences, and no later one is asked", async () => {
  const root = await temporaryRoot();
  const selected = ["Acme bought Globex.", "Initech hired Hooli.", "Umbrella sold Wayne."]
    .map((article_text, index) => ({ ...selectedArticle(index + 1), article_text }));
  const prepared = prepareDigestShardArticles({
    selection: { articles: selected, rank_offset: 0 } as unknown as
      Parameters<typeof prepareDigestShardArticles>[0]["selection"],
    shard: 0, dispatchCount: 1, truncationCapTokens: 1_000, minimumSourceWords: 0,
  });
  const token = (text: string, start_char: number, dependency: string, lemma = text) => ({
    text, start_char, end_char: start_char + text.length, sentence_index: 0, lemma,
    part_of_speech: dependency === "ROOT" ? "VERB" : dependency === "punct" ? "PUNCT" : "PROPN", dependency,
    head_index: 1, morphology: null,
  });
  const complete = (feature: string, data: object) => ({ feature, status: "complete", data, error: null });
  const requested: string[] = [];
  const work = await prepareDigestShardWork({
    root: resolve(import.meta.dir, "../../../"), prepared, itemsDirectory: join(root, "items"),
    signal: new AbortController().signal, searchBinding: null, storyFactsDirectory: join(root, "story-facts"),
    textAnalysisTransport: async (_url, init) => {
      const { text, features } = JSON.parse(init.body) as { text: string; features: string[] };
      requested.push(features.join());
      const parse = features.includes("linguistic_tokens") || features.includes("relations");
      if (parse && text === selected[1]!.article_text) throw new DOMException("too slow", "TimeoutError");
      const name = text.split(" ")[0]!;
      return Response.json({ features: [
        complete("entities", { mentions: [{ text: name, label: "ORG", start_char: 0, end_char: name.length }] }),
        complete("sentences", { sentences: [{ text, start_char: 0, end_char: text.length, sentence_index: 0 }] }),
        ...(parse && text === selected[0]!.article_text ? [complete("linguistic_tokens", { tokens: [
          token("Acme", 0, "nsubj"), token("bought", 5, "ROOT", "buy"), token("Globex", 12, "dobj"),
          token(".", 18, "punct"),
        ] })] : []),
      ] });
    },
  });
  expect(work.map(item => [item.analysis.outcome, item.analysis.mentions.length]))
    .toEqual([["ok", 1], ["ok", 1], ["ok", 1]]);
  // Every article's evidence is read before the first parse.
  expect(requested).toEqual(["entities,sentences", "entities,sentences", "entities,sentences",
    "linguistic_tokens", "linguistic_tokens"]);
  const facts = (await readFile(join(root, "story-facts", STORY_FACTS_FILENAME), "utf8")).trim().split("\n")
    .map(line => StoryFactsSchema.parse(JSON.parse(line)));
  expect(facts.map(row => [row.story_key, row.did]))
    .toEqual([[selected[0]!.item_id, "buy"], [selected[1]!.item_id, null], [selected[2]!.item_id, null]]);
});

test("native Work skips a real empty planner HTTP artifact without opening services", async () => {
  const repo = resolve(import.meta.dir, "../../../");
  const root = await temporaryRoot();
  const admitted = await admitPlannerHttpArtifact(repo, root, true);
  const itemsDirectory = join(root, "items");
  const unexpectedService = async () => { throw new Error("Empty Work must not open a service"); };
  expect(await runDigestShard({
    ...admitted, itemsDirectory, performanceDirectory: join(root, "performance"),
    signal: new AbortController().signal, searchBinding: null,
    textAnalysisTransport: unexpectedService,
  })).toEqual({ planned: 0, completed: 0, abandoned: 0 });
  expect(await Bun.file(join(itemsDirectory, "inputs.json")).exists()).toBe(false);
}, PLANNER_AND_WORK_TEST_TIMEOUT_MS);

test("retained replay uses the named Article bytes in request order and keeps fresh partial Work", async () => {
  const root = await temporaryRoot();
  const repo = resolve(import.meta.dir, "../../../");
  const recording = await writeRecording(root);
  const selection = readReplaySelection(await readFile(recording.selectedArticlesPath));
  const selected = [recording.interrupted, recording.first];
  const ids = readDigestReplayIds(selected.map(item => item.item_id).join(","), 2);
  expect(() => readDigestReplayIds(`${ids[0]},${ids[0]}`, 2)).toThrow("must be unique");
  const files = new Map(selected.map((item, index) => {
    const text = `Saved article text ${index} reports that energy use fell, but the latest survey remains provisional.`;
    return [item.item_id, Buffer.from(JSON.stringify({
      ...articleOf(item), text, word_count: text.split(" ").length, source_word_count: text.split(" ").length,
    }))];
  }));
  const admitted = readReplayArticles(selection, ids, files);
  expect(admitted.map(item => item.bytes)).toEqual(ids.map(id => files.get(id)!));
  expect(() => readReplayArticles(selection, ids, new Map(ids.map(id => [id, files.get(ids[0]!)!]))))
    .toThrow("differs from its planned identity");
  const initial = await recordedDigestExchange(repo);
  const sent: string[] = [];
  const serving = await recordedDigestServing(repo, async (url, payload) => {
    if (url.endsWith("/apply-template")) return recordedTemplate(payload);
    if (url.endsWith("/tokenize")) return { tokens: Array(90).fill(1) };
    sent.push(recordedTemplate(payload).prompt);
    if (sent.length === 1) throw new ServingApiError("MODEL_TIMED_OUT");
    return {
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
        title: "Researchers measure building energy use",
        summary: "Researchers reported that electricity use fell, while noting that weather and occupancy could change the result.",
        classification: {
          article_kind: initial.taxonomy.article_kinds[0]!.id,
          sentiment: initial.taxonomy.sentiments[0]!.id,
          stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
        },
      }) } }],
      usage: { prompt_tokens: 90, completion_tokens: 42 },
    };
  });
  const outputs = join(root, "outputs");
  await mkdir(outputs);
  const writer = { ...recordInput(recording).writer, run_id: `${selection.date}-987654321` };
  await expect(runRetainedDigestCalls({
    root: repo, outputs, selection, admitted, writer, serving,
    deadline: performance.now() + 60_000, signal: new AbortController().signal,
    textAnalysisTransport: async () => new Response(null, { status: 503 }),
  })).rejects.toThrow(`Retained Digest failed for selected items: ${ids[0]}`);
  expect(sent).toHaveLength(2);
  for (const [index, { article }] of admitted.entries()) {
    expect(sent[index]).toContain(article.text!);
    expect(sent[index]).not.toContain(selected[index]!.article_text);
    const item = join(outputs, article.item_id);
    const inputs = await Bun.file(join(item, "items", "inputs.json")).json();
    expect(inputs).toMatchObject({
      model_sha256: serving.binding.model_observation.files[0]!.content_id.digest,
      extractor_version: article.extractor_version,
    });
    const summary = await Bun.file(join(item, "items", `${article.item_id}.summary.json`)).json();
    expect(summary).toMatchObject({ item_id: article.item_id,
      status: index === 0 ? "failed" : "ok", failure_code: index === 0 ? "model_timed_out" : null });
    expect(await Bun.file(join(item, "items", `${article.item_id}.health.json`)).json())
      .toMatchObject({ run_id: writer.run_id, item_index: index });
    expect(await Bun.file(join(item, "captures", `${article.item_id}.summary.json`)).json())
      .toMatchObject({ prompt: expect.stringContaining(article.text!), reply: index === 0 ? null : expect.any(String) });
    expect(await Bun.file(join(item, "items", `${article.item_id}.article.json`)).exists()).toBe(false);
  }
  const succeeded = admitted[1]!.article.item_id;
  expect(await Bun.file(join(outputs, succeeded, "items", `${succeeded}.visual.json`)).json())
    .toMatchObject({ none_reason: "not_reachable", asked_the_model: true });
});

test.each(["model_unreachable", "model_timed_out"] as const)(
  "native Work seals each item after a silent completion: %s", async failure => {
    const root = await temporaryRoot();
    const recording = await writeRecording(root);
    const itemsDirectory = join(root, "native-items");
    const asked: string[] = [];
    const repo = resolve(import.meta.dir, "../../../");
      const result = await runDigestShard({
        ...recordInput(recording), root: repo,
        configDirectory: undefined, itemsDirectory, performanceDirectory: join(root, "performance"),
        faithfulness: false, signal: new AbortController().signal, searchBinding: null,
        textAnalysisTransport: async () => Response.json({
          features: [
            { feature: "entities", status: "complete", data: { mentions: [] } },
            { feature: "sentences", status: "complete", data: { sentences: [] } },
          ],
        }),
        serving: await recordedDigestServing(repo, async (url, payload) => {
          const path = new URL(url).pathname;
          if (path === "/apply-template") return recordedTemplate(payload);
          if (path === "/tokenize") return { tokens: Array(90).fill(1) };
          asked.push(path);
          throw new ServingApiError(failure === "model_unreachable" ? "MODEL_UNREACHABLE" : "MODEL_TIMED_OUT");
        }),
      });
      expect(result).toEqual({ planned: 2, completed: 2, abandoned: 0 });
      expect(asked).toEqual(Array(2).fill("/v1/chat/completions"));
      for (const selected of [recording.first, recording.interrupted]) {
        const summary = SummarySchema.parse(await Bun.file(join(itemsDirectory, `${selected.item_id}.summary.json`)).json());
        expect(summary).toMatchObject({ item_id: selected.item_id, status: "failed", failure_code: failure, call_2: null });
        expect(summary.failure_detail).toBe(failure === "model_unreachable"
          ? "Digest model did not answer" : "Digest model request timed out");
        const health = ItemHealthRowSchema.parse(await Bun.file(join(itemsDirectory, `${selected.item_id}.health.json`)).json());
        expect(health).toMatchObject({ item_id: selected.item_id, outcome: "failed", code: failure, model_calls: null });
      }
  },
);

test("model work takes the shortest sources first and keeps selection order for ties", async () => {
  const root = await temporaryRoot();
  const fixture = await writeRecording(root);
  const raw = await Bun.file(fixture.selectedArticlesPath).json();
  const selection = readDigestSelection({ ...raw, articles: [1, 2, 3].map(selectedArticle) }, 1);
  const itemsDirectory = join(root, "ordered-items");
  await writeDigestPipelineInputs(itemsDirectory, pipelineInputs());
  const work = selection.articles.map((selected, index) => ({
    selected,
    article: ArticleSchema.parse({
      ...articleOf(selectedArticle(index + 1)),
      ...(index === 0 ? { source_word_count: 99, truncated: true, truncated_at_tokens: 12 } : {}),
    }),
    sourceText: selected.article_text,
    analysis: { mentions: [], sentences: [], outcome: "ok" as const, elapsed_ms: 0, http_status: 200,
      dropped_mentions: 0, dropped_sentences: 0 },
    startedAt: `${selection.date}T12:00:00Z`, started: performance.now(), ready: performance.now(), index,
  }));
  await Promise.all(work.map(({ article }) => writeDigestPreparedArticle(itemsDirectory, article)));
  const exchange = await recordedDigestExchange(resolve(import.meta.dir, "../../.."), async url => {
    if (url.endsWith("/apply-template")) return { prompt: "recorded prompt" };
    if (url.endsWith("/tokenize")) return { tokens: Array(90).fill(1) };
    throw new ServingApiError("MODEL_REFUSED");
  });
  exchange.contextWindowTokens = 32768;
  const modelOrder: string[] = [];
  exchange.onModelCall = async ({ article }) => { modelOrder.push(article.item_id); };
  const lines: string[] = [];
  const events = createDigestWorkEvents({
    runId: selection.run_id, shard: 0, item_lines: true, stage_lines: true, waiting_heartbeat_seconds: 0,
    write: line => lines.push(line),
  });
  expect(await processDigestShardWork({
    selection, writer: recordInput(fixture).writer, work: [...work].reverse(), itemsDirectory, exchange, events,
    contextTokens: pipelineInputs().n_ctx,
    deadline: performance.now() + 60_000, signal: new AbortController().signal,
  })).toEqual({ completed: 3, abandoned: 0 });
  expect(modelOrder).toEqual([work[1]!.article.item_id, work[2]!.article.item_id, work[0]!.article.item_id]);
  events.shardDone();
  const records = lines.map(line => JSON.parse(line));
  const sealed = records.filter(record => record.name === "item.done");
  expect(sealed.map(record => record.item_id)).toEqual(modelOrder);
  const health = ItemHealthRowSchema.parse(await Bun.file(join(itemsDirectory, `${modelOrder[0]}.health.json`)).json());
  expect(sealed[0]).toMatchObject({ code: health.code, stage_gap_ms: health.stage_gap_ms, model_wait_ms: null });
  expect(records.some(record => record.name === "model.waiting")).toBe(false);
  expect(records.at(-1)).toMatchObject({ name: "shard.done", items: 3, failures: { model_refused: 3 } });
  expect(lines.join("")).not.toContain(work[0]!.article.canonical_url);
});

test("Work cancellation resumes only verified same-launch context crops", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  const excerpt = recording.first.article_text;
  const caveat = "The report did not audit the figures.";
  const fullText = `${excerpt}\n\n${caveat}`;
  const selection = readDigestSelection(await Bun.file(recording.selectedArticlesPath).json(), 1);
  for (const article of selection.articles) article.article_text = fullText;
  await writeFile(recording.selectedArticlesPath, JSON.stringify(selection));
  const itemsDirectory = join(root, "new-items");
  const repo = resolve(import.meta.dir, "../../../");
  const initial = await recordedDigestExchange(repo);
  const configRoot = join(repo, "config");
  const probes = await loadConfig(join(configRoot, "host-probes.json"));
  const taskSettings = await loadTaskPerformanceSettings(join(configRoot, "idhazh.json"));
  const writer = recordInput(recording).writer;
  const execution = {
    run_id: writer.run_id, attempt: writer.attempt, pipeline_name: "digest", shard: writer.shard,
    git_sha: writer.git_sha, runner_job: "work", accounting_days: ["2026-12-18"],
  };
  const recorder = createTaskPerformanceHandler({
    maxRequestBodyBytes: probes.max_request_body_bytes,
    recording: { outputRoot: recording.stateRoot, execution, settings: taskSettings,
      registryPath: join(configRoot, "ledgers.json") },
    report: () => {},
  });
  let profileStarted = false;
  let analysisBeforeProfile = false;
  const machine = await createDigestMachine({
    origin: "http://127.0.0.1:8788", stateRoot: recording.stateRoot,
    registryPath: join(configRoot, "ledgers.json"), execution, date: "2026-12-18",
    timeoutMs: probes.task_profile.lifecycle_timeout_ms,
    maxResponseBytes: probes.max_request_body_bytes, context: createRootContext(),
    dispatch: request => {
      if (new URL(request.url).pathname === START_TASK_PROFILE_PATH) profileStarted = true;
      return recorder.fetch(request);
    },
  });
  const reports: Array<Parameters<NonNullable<Parameters<typeof runDigestShard>[0]["recording"]>["report"]>[0]> = [];
  const target = { pid: process.pid, start_ticks: "1" };
  const workRecording = {
    machine, target,
    inventory: { incomplete: true, processes: [
      { role: "digest-worker" as const, slot: 0, pin: target },
      { role: "machine-api" as const, slot: 0, pin: null },
      { role: "command-supervisor" as const, slot: 0, pin: null },
    ] },
    report: async (report: typeof reports[number]) => {
      reports.push(report);
      const saved = report.receipt?.receipt;
      if (saved?.status === "written") {
        await retainDigestPerformanceFile({
          stateRoot: recording.stateRoot, outputRoot: join(root, "performance"), receipt: saved.files[0],
          verify: outputRoot => verifyTaskPerformanceReceipt({
            outputRoot, registryPath: join(configRoot, "ledgers.json"),
            writer: { run_id: writer.run_id, attempt: writer.attempt, pipeline_name: "digest",
              task_name: "work", shard: writer.shard, git_sha: writer.git_sha },
            row: saved.row, receipt: saved.files[0],
          }),
        });
      }
      for (const operation of report.operations ?? []) {
        const receipt = operation.receipt;
        if (receipt?.status !== "written" || operation.reused) continue;
        await retainDigestPerformanceFile({
          stateRoot: recording.stateRoot, outputRoot: join(root, "performance"), receipt: receipt.files[0],
          verify: outputRoot => verifyTaskPerformanceReceipt({
            outputRoot, registryPath: join(configRoot, "ledgers.json"),
            writer: { run_id: writer.run_id, attempt: writer.attempt, pipeline_name: "digest",
              task_name: operation.taskName, shard: writer.shard, git_sha: writer.git_sha },
            row: receipt.row, receipt: receipt.files[0],
          }),
        });
      }
    },
  };
  const controller = new AbortController();
  const sealedRoot = join(root, "sealed-record");
  const retainVisual = retainWorkVisualAttempt(join(root, "performance"));
  let cancelAfterVisual = true;
  let calls = 0;
  const slotContext = 32768;
  const launch = {
    root: repo, selectedArticlesPath: recording.selectedArticlesPath, itemsDirectory,
    performanceDirectory: join(root, "performance"),
    visualAttemptStateRoot: sealedRoot,
    onVisualAttempt: async (file: Parameters<typeof retainVisual>[0]) => {
      await retainVisual(file);
      if (cancelAfterVisual && calls === 2) controller.abort();
    },
    dispatchCount: 1, shard: 0, writer: recordInput(recording).writer,
    faithfulness: false, searchBinding: null,
    textAnalysisTransport: async (_url: URL, init: { headers: Record<string, string>; body: string }) => {
      if (!profileStarted) analysisBeforeProfile = true;
      const request = readTraceContext(init.headers);
      if (request === undefined) throw new Error("Missing Work request context");
      expect(JSON.parse(init.body).text).toBe(excerpt);
      return Response.json({
        features: [
          { feature: "entities", status: "complete", data: { mentions: [] } },
          { feature: "sentences", status: "complete", data: { sentences: [] } },
        ],
      }, { headers: writeTraceContext(createChildContext(request)) });
    },
    serving: await recordedDigestServing(repo, async (url, payload) => {
      if (url.endsWith("/apply-template")) {
        const messages = payload.messages as { role: string; content: string }[];
        return { prompt: messages.map(message =>
          `<|im_start|>${message.role}\n${message.content}<|im_sep|>`
        ).join("") + "<|im_start|>assistant" };
      }
      if (url.endsWith("/tokenize")) {
        return { tokens: Array(String(payload.content).includes(caveat) ? slotContext : 90).fill(1) };
      }
      expect(recordedTemplate(payload).prompt).toContain(excerpt);
      expect(recordedTemplate(payload).prompt).not.toContain(caveat);
      calls += 1;
      if (!cancelAfterVisual && calls === 2) throw new ServingApiError("NOT_OWNED");
      return {
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({
          title: "Wind output rises",
          summary: "Wind output increased over two years, with the largest reported figure reached in the latest year.",
          classification: {
            article_kind: initial.taxonomy.article_kinds[0]!.id,
            sentiment: initial.taxonomy.sentiments[0]!.id,
            stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
          },
        }) } }],
        usage: { prompt_tokens: 90, completion_tokens: 42 },
      };
    }, { contextTokens: slotContext }),
  };
  await expect(runDigestShard({ ...launch, signal: controller.signal, recording: workRecording })).rejects.toThrow();
  expect(profileStarted).toBe(true);
  expect(analysisBeforeProfile).toBe(false);
  await recorder.close();
  const observed = reports[0]?.receipt;
  expect(observed?.profileStatus).toBe("unavailable");
  expect(observed?.receipt.status).toBe("written");
  if (observed?.receipt.status !== "written") throw new Error("Cancelled Work must have a receipt");
  expect(observed.receipt.row).toMatchObject({
    outcome: "cancelled", completed_count: 1, work_window: "ready-work",
    model_calls: 2, tokens_in: 180, tokens_out: 84, model_seconds: null,
    process_measurements: null, task_cgroup: null,
  });
  const written = observed.receipt;
  const initialOperations = reports.flatMap(report => report.operations ?? []);
  const originalOperation = initialOperations.find(operation => operation.taskName === "run-ner-spacy")?.receipt;
  if (originalOperation?.status !== "written") throw new Error("Source analysis must have a receipt");
  const physical = await retainDigestPerformanceFile({
    stateRoot: recording.stateRoot, outputRoot: join(root, "retained"),
    receipt: written.files[0],
    verify: outputRoot => verifyTaskPerformanceReceipt({
      outputRoot, registryPath: join(configRoot, "ledgers.json"),
      writer: { run_id: writer.run_id, attempt: writer.attempt, pipeline_name: "digest",
        task_name: "work", shard: writer.shard, git_sha: writer.git_sha },
      row: written.row, receipt: written.files[0],
    }),
  });
  const physicalBytes = await readFile(join(root, "retained", ...physical.source_path.split("/")));
  expect(physical.file_sha256).toBe(createHash("sha256").update(physicalBytes).digest("hex"));
  const taskPath = join(root, "performance", ...written.files[0].path.split("/"));
  const originalTaskBytes = await readFile(taskPath);
  const originalTaskTime = (await stat(taskPath)).mtimeMs;
  await rm(join(recording.stateRoot, ...written.files[0].path.split("/")));
  expect(await Bun.file(join(itemsDirectory, `${recording.first.item_id}.health.json`)).exists()).toBe(true);
  for (const article of selection.articles) {
    expect(await Bun.file(join(itemsDirectory, `${article.item_id}.article.json`)).json()).toMatchObject({
      version: ARTICLE_VERSION, context_cropped: true, text: excerpt, truncated: true, truncated_at_tokens: null,
    });
  }
  expect(await Bun.file(join(itemsDirectory, `${recording.interrupted.item_id}.health.json`)).exists()).toBe(false);
  const recorded = await recordDigestShardLaunch({
    ...recordInput(recording), configDirectory: configRoot, itemsDirectory, stateRoot: sealedRoot,
  });
  expect(recorded).toMatchObject({ items_planned: 2, items_recorded: 1, eval_rows_recorded: 0 });
  const warnings: string[] = [];
  const evidenceInput = {
    date: "2026-12-18", writer, configDirectory: configRoot, performanceDirectory: launch.performanceDirectory,
    assignedItemIds: new Set([recording.first.item_id, recording.interrupted.item_id]),
    stateRoot: sealedRoot, recordFiles: recorded.completed_files, warn: (stage: string) => warnings.push(stage),
  };
  const evidence = await readWorkDeliveryEvidence(evidenceInput);
  const visualFiles = await readRetainedWorkVisualAttempts({
    ...evidenceInput, catalog: parseLedgerCatalog(await Bun.file(join(configRoot, "ledgers.json")).json()),
  });
  expect(visualFiles).toHaveLength(2); // The second valid decision did not wait for its health seal.
  const visualScopes = visualFiles.map(file => `visual-design-attempts:${file.visual_id}`);
  expect(evidence.receipts.map(receipt => receipt.scope).sort()).toEqual([
    "item-health", "run-ner-spacy", "traces", ...visualScopes.sort(), "work",
  ]);
  for (const file of visualFiles) {
    expect(evidence.scopes.find(scope => scope.name === `visual-design-attempts:${file.visual_id}`)).toMatchObject({
      paths: [file.target_path],
      writer: { pipeline_name: null, task_name: null, producer: `idhazh.telemetry.visual_attempts:${file.visual_id}` },
    });
  }
  expect((await readWorkDeliveryEvidence({ ...evidenceInput, recordFiles: [] })).receipts
    .filter(receipt => receipt.scope.startsWith("visual-design-attempts:")).map(receipt => receipt.scope).sort())
    .toEqual(visualScopes);
  const workReceipt = evidence.receipts.find(receipt => receipt.scope === "work");
  if (!workReceipt) throw new Error("Cancelled Work has no verified delivery receipt");
  expect(workReceipt.fileSha256).toBe(createHash("sha256").update(originalTaskBytes).digest("hex"));
  expect(evidence.scopes.find(scope => scope.name === "item-health")?.paths).toEqual(["state/raw/item-health/2026/12/18"]);
  expect(evidence.scopes.find(scope => scope.name === "work")?.paths).toEqual([workReceipt.targetPath]);
  expect(warnings).toEqual([]);
  const ledgerCatalog = parseLedgerCatalog(await Bun.file(join(configRoot, "ledgers.json")).json());
  const sealed = await stageWorkReceiptsArchive({
    catalog: ledgerCatalog, date: "2026-12-18", writer, receipts: evidence.receipts,
    roots: { state: sealedRoot, performance: launch.performanceDirectory }, directory: join(root, "sealed-receipts"),
  });
  expect(sealed.members.every(isPlainArchiveMemberName)).toBe(true);
  const manifest = WorkReceiptsManifestSchema.parse(
    await Bun.file(join(sealed.directory, WORK_RECEIPTS_MANIFEST_FILE)).json(),
  );
  expect(manifest.files.map(file => file.scope).sort()).toEqual(evidence.receipts.map(receipt => receipt.scope).sort());
  for (const receipt of evidence.receipts) {
    const entry = manifest.files.find(file => file.scope === receipt.scope);
    if (!entry) throw new Error(`No manifest entry for ${receipt.scope}`);
    const derived = deriveWorkReceipt({
      catalog: ledgerCatalog, date: manifest.date, writer: manifest.writer,
      entry: { scope: entry.scope, fileId: entry.file_id },
    });
    expect({ ...derived.receipt, fileSha256: entry.sha256 }).toEqual(receipt);
    const observedScope = evidence.scopes.find(scope => scope.name === receipt.scope);
    if (!observedScope) throw new Error(`No scope for ${receipt.scope}`);
    expect(derived.scope).toEqual(observedScope);
    expect(createHash("sha256").update(await readFile(join(sealed.directory, derived.member))).digest("hex"))
      .toBe(entry.sha256);
  }
  const trace = join(launch.performanceDirectory, ...digestTracePaths(writer).source_path.split("/"));
  const traceBytes = await readFile(trace);
  await writeFile(trace, `${traceBytes.toString("utf8")}{`);
  expect((await readWorkDeliveryEvidence(evidenceInput)).receipts.some(receipt => receipt.scope === "traces")).toBe(false);
  expect(warnings).toContain("trace_evidence_refused");
  await writeFile(trace, traceBytes);
  const visualReceiptPath = join(launch.performanceDirectory, "visual-attempt-receipts.json");
  const visualReceiptBytes = await readFile(visualReceiptPath);
  const foreignVisualReceipt = JSON.parse(visualReceiptBytes.toString("utf8"));
  foreignVisualReceipt.files[0].visual_id = "0".repeat(64);
  await writeFile(visualReceiptPath, JSON.stringify(foreignVisualReceipt));
  expect((await readWorkDeliveryEvidence(evidenceInput)).receipts.some(receipt => receipt.scope.startsWith("visual-design-attempts:")))
    .toBe(false);
  expect(warnings).toContain("visual_attempt_evidence_refused");
  await writeFile(visualReceiptPath, visualReceiptBytes);
  await expect(readWorkDeliveryEvidence({
    ...evidenceInput, writer: { ...writer, git_sha: "0".repeat(40) },
  })).rejects.toThrow("foreign or duplicate Work writer");
  expect((await readWorkDeliveryEvidence({
    ...evidenceInput, writer: { ...writer, git_sha: "0".repeat(40) }, recordFiles: [],
  })).receipts).toEqual([]);
  expect(warnings).toContain("task_evidence_refused");
  const members = ["article", "summary", "visual", "health"];
  const before = await Promise.all(members.map(async suffix => {
    const path = join(itemsDirectory, `${recording.first.item_id}.${suffix}.json`);
    return { bytes: await readFile(path), modified: (await stat(path)).mtimeMs };
  }));
  await expect(runDigestShard({ ...launch, signal: new AbortController().signal })).rejects.toThrow("trusted same-launch");
  const partialPath = join(itemsDirectory, `${recording.interrupted.item_id}.article.json`);
  const originalPartial = await readFile(partialPath);
  const foreignPartial = JSON.parse(originalPartial.toString());
  foreignPartial.text = `Foreign ${foreignPartial.text}`;
  const foreignBytes = Buffer.from(JSON.stringify(foreignPartial));
  await writeFile(partialPath, foreignBytes);
  await expect(runDigestShard({
    ...launch, signal: new AbortController().signal, resumeTrustedScope: true,
  })).rejects.toThrow();
  expect(await readFile(partialPath)).toEqual(foreignBytes);
  expect(calls).toBe(2);
  await writeFile(partialPath, originalPartial);
  const inputsPath = join(itemsDirectory, "inputs.json");
  const savedInputs = await readFile(inputsPath);
  const changedInputs = JSON.parse(savedInputs.toString());
  changedInputs.runtime_build = "different-build";
  await writeFile(inputsPath, JSON.stringify(changedInputs));
  await expect(runDigestShard({
    ...launch, signal: new AbortController().signal, resumeTrustedScope: true,
  })).rejects.toThrow("inputs differ");
  await writeFile(inputsPath, savedInputs);
  const selected = await Bun.file(recording.selectedArticlesPath).json();
  selected.articles[0].article_text += " A different source.";
  await writeFile(recording.selectedArticlesPath, JSON.stringify(selected));
  await expect(runDigestShard({
    ...launch, signal: new AbortController().signal, resumeTrustedScope: true,
  })).rejects.toThrow("selected source prefix and word counts");
  selected.articles[0].article_text = fullText;
  await writeFile(recording.selectedArticlesPath, JSON.stringify(selected));
  const secondRoot = join(root, "second-listener-state");
  let secondPosts = 0;
  let reopenedItems = 0;
  const secondRecorder = createTaskPerformanceHandler({
    maxRequestBodyBytes: probes.max_request_body_bytes,
    recording: { outputRoot: secondRoot, execution, settings: taskSettings,
      registryPath: join(configRoot, "ledgers.json") },
    report: () => {},
  });
  const secondMachine = await createDigestMachine({
    origin: "http://127.0.0.1:8788", stateRoot: secondRoot,
    registryPath: join(configRoot, "ledgers.json"), execution, date: "2026-12-18",
    timeoutMs: probes.task_profile.lifecycle_timeout_ms,
    maxResponseBytes: probes.max_request_body_bytes, context: createRootContext(),
    dispatch: request => {
      if (new URL(request.url).pathname === START_ITEM_WINDOW_PATH) reopenedItems += 1;
      else secondPosts += 1;
      return secondRecorder.fetch(request);
    },
  });
  const resumedRecording = { ...workRecording, machine: secondMachine };
  const resumed = await runDigestShard({
    ...launch, signal: new AbortController().signal, resumeTrustedScope: true,
    recording: resumedRecording,
  });
  expect(reports.filter(report => report.reused)[0]?.reused).toEqual(written);
  expect(await readFile(taskPath)).toEqual(originalTaskBytes);
  expect((await stat(taskPath)).mtimeMs).toBe(originalTaskTime);
  expect(resumed).toEqual({ planned: 2, completed: 2, abandoned: 0 });
  expect(calls).toBe(3);
  const alreadyComplete = await runDigestShard({
    ...launch, signal: new AbortController().signal, resumeTrustedScope: true, recording: resumedRecording,
  });
  expect(alreadyComplete).toEqual({ planned: 2, completed: 2, abandoned: 0 });
  expect(reports.filter(report => report.reused)[1]?.reused).toEqual(written);
  expect(reports.flatMap(report => report.operations ?? []).filter(operation =>
    operation.taskName === "run-ner-spacy" && operation.reused
  )).toHaveLength(2);
  expect(reports.filter(report => report.receipt !== undefined || report.reused !== undefined)).toHaveLength(3);
  expect(secondPosts).toBe(0);
  expect(reopenedItems).toBe(1);
  await secondRecorder.close();
  expect(calls).toBe(3);
  for (const [index, suffix] of members.entries()) {
    const path = join(itemsDirectory, `${recording.first.item_id}.${suffix}.json`);
    expect(await readFile(path)).toEqual(before[index]!.bytes);
    expect((await stat(path)).mtimeMs).toBe(before[index]!.modified);
  }
  const result = await recordDigestShard({ ...recordInput(recording), itemsDirectory });
  expect(result).toMatchObject({ status: "written", items_planned: 2, items_recorded: 2 });
  const failureRoot = join(root, "failure-state");
  const failureRecorder = createTaskPerformanceHandler({
    maxRequestBodyBytes: probes.max_request_body_bytes,
    recording: { outputRoot: failureRoot, execution, settings: taskSettings,
      registryPath: join(configRoot, "ledgers.json") },
    report: () => {},
  });
  const failureMachine = await createDigestMachine({
    origin: "http://127.0.0.1:8788", stateRoot: failureRoot,
    registryPath: join(configRoot, "ledgers.json"), execution, date: "2026-12-18",
    timeoutMs: probes.task_profile.lifecycle_timeout_ms,
    maxResponseBytes: probes.max_request_body_bytes, context: createRootContext(),
    dispatch: request => failureRecorder.fetch(request),
  });
  const failureReports: typeof reports = [];
  calls = 0;
  cancelAfterVisual = false;
  await expect(runDigestShard({
    ...launch, itemsDirectory: join(root, "failure-items"), performanceDirectory: join(root, "failure-performance"),
    visualAttemptStateRoot: undefined, onVisualAttempt: undefined,
    signal: new AbortController().signal,
    recording: { ...workRecording, machine: failureMachine, report: report => { failureReports.push(report); } },
  })).rejects.toThrow();
  await failureRecorder.close();
  const failureReceipt = failureReports[0]?.receipt?.receipt;
  if (failureReceipt?.status !== "written") throw new Error("Failed Work must have a receipt");
  expect(failureReceipt.row).toMatchObject({ outcome: "error", completed_count: 1 });
}, 30_000);

test("Work retains wind decisions before scoring and seals items without optional telemetry", async () => {
  for (const outcome of ["chart", "none", "cancel", "telemetry-unavailable"] as const) {
    const root = await temporaryRoot();
    const recording = await writeRecording(root);
    const itemsDirectory = join(root, "new-items");
    const evidenceDirectory = join(root, "evidence");
    const captureDirectory = join(root, "captures");
    if (outcome === "telemetry-unavailable") {
      await mkdir(join(recording.stateRoot, "raw"));
      await Promise.all([
        writeFile(evidenceDirectory, ""),
        writeFile(captureDirectory, ""),
        writeFile(join(recording.stateRoot, "raw", "visual-design-attempts"), ""),
      ]);
    } else {
      await Promise.all([mkdir(evidenceDirectory), mkdir(captureDirectory)]);
    }
    const rawSelection = await Bun.file(recording.selectedArticlesPath).json();
    const text = "Wind output reached 1,000 MW in 2023.\n\nIt reached 1,200 MW in 2024.\n\nIt reached 900 MW in 2025.";
    const fullText = `${text}\n\nThe report also described grid expansion.`;
    rawSelection.articles[0].article_text = fullText;
    await writeFile(recording.selectedArticlesPath, JSON.stringify(rawSelection));
    const selection = readDigestSelection(rawSelection, 1);
    const selected = selection.articles[0]!;
    const words = text.split(/\s+/u).length;
    const initial = await recordedDigestExchange(resolve(import.meta.dir, "../../../"));
    const visuals = VisualsConfigSchema.parse({ ...initial.visuals, min_chart_points: 3 });
    const sentences = text.split(/(?<=\.)\s+/u).map(sentence => {
      const start = Array.from(text.slice(0, text.indexOf(sentence))).length;
      return { text: sentence, start_char: start, end_char: start + Array.from(sentence).length };
    });
    const table = extractDigestVisualElements({
      item_id: selected.item_id, canonical_url: selected.canonical_url, text, mentions: [],
      label_kinds: initial.elements.label_kinds, max_per_article: initial.elements.max_per_article,
    });
    const candidates = prepareDigestVisualCandidates({ table, text, sentences, visuals });
    const quantities = candidates.filter(row => row.element.kind === "quantity").map(row => row.evidence_id);
    const dates = candidates.filter(row => row.element.kind === "date").map(row => row.evidence_id);
    const proposal = outcome !== "chart" ? { visual: null } : {
      visual: {
        type: "line", title: "Wind output by year", axis_titles: { x: "Year", y: "Megawatts" },
        rows: dates.map((date, index) => ({
          date, reading: { evidence_id: quantities[index], interpretation: "as_stated" },
        })),
      },
    };
    let calls = 0;
    let summaryMessages: { role: string; content: string }[] = [];
    let visualMessages: { role: string; content: string }[] = [];
    const replyLimit = 1024;
    const fittingPromptTokens = 90;
    const contextWindowTokens = replyLimit + fittingPromptTokens;
    const inputs = PipelineInputsSchema.parse({ ...pipelineInputs(), sampling: { max_tokens: String(replyLimit) } });
    const countedPrompts: string[] = [];
    const exchange = {
      ...initial, visuals, contextWindowTokens,
      runtime: { ...initial.runtime, sampling: { ...initial.runtime.sampling, max_tokens: replyLimit } },
      onModelCall: createDigestCaptureWriter({
        directory: captureDirectory, markers: captureMarkers, keepPrompt: true, keepReply: true,
      }),
      client: recordedModelClient(async (url, payload) => {
        if (url.endsWith("/apply-template")) return recordedTemplate(payload);
        if (url.endsWith("/tokenize")) {
          const prompt = String(payload.content);
          countedPrompts.push(prompt);
          return { tokens: Array(prompt.includes("The report also") ? contextWindowTokens : fittingPromptTokens).fill(1) };
        }
        calls += 1;
        if (calls === 1) {
          summaryMessages = payload.messages as typeof summaryMessages;
          expect(payload.max_tokens).toBe(replyLimit);
        }
        if (calls === 2) visualMessages = payload.messages as typeof visualMessages;
        const reply = calls === 1 ? {
          title: "Wind output rises",
          summary: "Wind output increased over two years, with the largest reported figure reached in 2024.",
          classification: {
            article_kind: initial.taxonomy.article_kinds[0]!.id,
            sentiment: initial.taxonomy.sentiments[0]!.id,
            stances: Object.fromEntries(initial.taxonomy.stance_axes.map(axis => [axis.id, axis.decline_id])),
          },
        } : proposal;
        return {
          choices: [calls === 2 && outcome === "chart"
            ? { finish_reason: "length", message: { content: `${JSON.stringify(reply).slice(0, -1)},"model_reason":"Unfinished` } }
            : { finish_reason: "stop", message: { content: JSON.stringify(reply) } }],
          usage: { prompt_tokens: fittingPromptTokens, completion_tokens: 42 },
        };
      }),
    };
    const scores: string[] = [];
    const completed: DigestRecordCompletedFile[] = [];
    const recordVisual = await prepareDigestVisualAttemptRecorder({
      configDirectory: recording.configDirectory, stateRoot: recording.stateRoot,
      selection, writer: recordInput(recording).writer, exchange,
      onCompleted: file => { completed.push(file); },
    });
    const controller = new AbortController();
    const [extracted] = prepareDigestShardArticles({
      selection, shard: 0, dispatchCount: 1, truncationCapTokens: 30, minimumSourceWords: 1,
    });
    const fitted = await fitDigestSummaryArticle({
      item: extracted!, exchange, shardDeadline: performance.now() + 60_000, signal: controller.signal,
    });
    const article = ArticleSchema.parse({ ...fitted.fields, section_id: null, tags: [] });
    await writeDigestPipelineInputs(itemsDirectory, inputs);
    await writeDigestPreparedArticle(itemsDirectory, article);
    const processing = processDigestShardWork({
      selection, writer: recordInput(recording).writer, itemsDirectory, exchange, evidenceDirectory, recordVisual,
      contextTokens: inputs.n_ctx,
      work: [{
        selected, article, sourceText: fitted.sourceText, summaryAdmission: fitted.summaryAdmission, index: 0,
        startedAt: "2026-12-18T12:00:00Z", started: performance.now(), ready: performance.now(),
        analysis: {
          mentions: [], sentences, outcome: "ok", elapsed_ms: 0, http_status: 200,
          dropped_mentions: 0, dropped_sentences: 0,
        },
      }],
      scoring: {
        scorer: { async score(source) {
          scores.push(source);
          if (outcome === "cancel") {
            controller.abort();
            controller.signal.throwIfAborted();
          }
          return source === text ? 0.9 : 0.8;
        } },
        scorerVersion: "recorded-scorer",
        evaluation: { chunk_words: 100, chunk_overlap_words: 10 },
        bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 },
      },
      deadline: performance.now() + 60_000, signal: controller.signal,
    });
    if (outcome === "cancel") await expect(processing).rejects.toThrow();
    else await processing;
    const savedArticle = await Bun.file(join(itemsDirectory, `${article.item_id}.article.json`)).json();
    expect(savedArticle).toMatchObject({
      text, version: ARTICLE_VERSION, context_cropped: true, truncated: true, truncated_at_tokens: 30,
      word_count: words, source_word_count: fullText.split(/\s+/u).length,
    });
    expect(countedPrompts).toHaveLength(3);
    expect(countedPrompts[0]).toContain("The report also");
    expect(countedPrompts.at(-1)).toBe(recordedTemplate({ messages: summaryMessages }).prompt);
    expect(summaryMessages[1]!.content).toContain(text);
    expect(summaryMessages[1]!.content).not.toContain("grid expansion");
    expect(await Bun.file(join(itemsDirectory, `${article.item_id}.summary.json`)).json())
      .toMatchObject({ status: "ok", source_truncated: true });
    if (outcome === "telemetry-unavailable") {
      expect(completed).toHaveLength(0);
      expect(await recordDigestShard({ ...recordInput(recording), itemsDirectory })).toMatchObject({
        status: "written", items_recorded: 1, eval_rows_recorded: 1,
      });
      continue;
    }
    expect(completed).toHaveLength(1);
    const catalog = parseLedgerCatalog(await Bun.file(join(recording.configDirectory, "ledgers.json")).json());
    const verified = await verifyDigestRecordFiles({
      stateRoot: recording.stateRoot, catalog, writer: recordInput(recording).writer,
      date: selection.date, shard: 0, receipts: [completed[0]!.receipt],
    });
    expect(verified.completedFiles[0]!.writer.producer).toMatch(/^idhazh\.telemetry\.visual_attempts:[a-f0-9]{64}$/u);
    expect(verified.completedFiles[0]!.visual_id).toBe(
      verified.completedFiles[0]!.writer.producer.split(":")[1],
    );
    if (outcome === "cancel") {
      expect(await Bun.file(join(itemsDirectory, `${article.item_id}.health.json`)).exists()).toBe(false);
      expect(await Bun.file(join(itemsDirectory, `${article.item_id}.eval.json`)).exists()).toBe(false);
      expect((await recordDigestShard({ ...recordInput(recording), itemsDirectory })).status).toBe("empty");
      continue;
    }
    expect(scores).toEqual([text, fullText]);
    const visualCapture = await Bun.file(join(captureDirectory, `${article.item_id}.label.json`)).json();
    expect(visualMessages.map(message => message.role)).toEqual(["system", "user"]);
    expect(visualMessages[0]).toEqual(summaryMessages[0]);
    const summaryTurn = summaryMessages[1]!.content;
    expect(visualMessages[1]!.content).toStartWith(`${summaryTurn.slice(0, summaryTurn.lastIndexOf("\n\n"))}\n\n`);
    expect(visualMessages[1]!.content).not.toContain("Write the summary in about");
    const rendered = recordedTemplate({ messages: visualMessages }).prompt;
    expect(visualCapture.prompt).toBe(rendered);
    expect(visualCapture.prompt_sha256).toBe(createHash("sha256").update(rendered, "utf8").digest("hex"));
    expect(visualCapture.prompt).not.toContain("Wind output increased over two years");
    expect(visualCapture.cost.kind).toBe("visual_plan");
    const evalRow = await Bun.file(join(itemsDirectory, `${article.item_id}.eval.json`)).json();
    expect(evalRow).toMatchObject({
      hhem: 0.9, hhem_full: 0.8, truncation_flagged: true,
      source_words: words, source_words_before_cap: fullText.split(/\s+/u).length,
      source_digest: createHash("sha256").update(text, "utf8").digest("hex"),
    });
    expect(evalRow).not.toHaveProperty("coherence");
    const evidenceName = createHash("sha256")
      .update([evalRow.url_key, evalRow.output_digest, evalRow.scorer_version].join("|")).digest("hex");
    const evidence = await Bun.file(join(evidenceDirectory, `${evidenceName}.json`)).json();
    expect(evidence).toMatchObject({
      version: "2026-09-13T22:00", url_key: evalRow.url_key, output_digest: evalRow.output_digest,
      scorer_version: evalRow.scorer_version, premise: text, source_digest: evalRow.source_digest,
      summary: "Wind output increased over two years, with the largest reported figure reached in 2024.",
    });

    const decision = await Bun.file(join(itemsDirectory, `${article.item_id}.visual.json`)).json();
    expect(decision.kind).toBe(outcome);
    if (outcome === "chart") {
      const health = ItemHealthRowSchema.parse(await Bun.file(join(itemsDirectory, `${article.item_id}.health.json`)).json());
      expect(health.run_visual_decision).toBe(true);
      expect(decision.model_reason).toBeNull();
      expect(visualCapture.finish_reason).toBe("length");
      expect(visualCapture.reply).toEndWith('"model_reason":"Unfinished');
      expect(decision.data_path).toBe(`digest/2026/12/18/${article.item_id}.json`);
      expect(decision.spec).toBe(serializeVisualData(VisualDataSchema.parse(JSON.parse(decision.spec))));

      const artifactRoot = join(root, "publication-input");
      const artifact = join(artifactRoot, "items-0");
      await mkdir(artifact, { recursive: true });
      for (const name of ["inputs.json", ...["article", "summary", "health", "eval", "visual"].map(
        kind => `${article.item_id}.${kind}.json`,
      )]) {
        await copyFile(join(itemsDirectory, name), join(artifact, name));
      }
      const completedShards = await readCurrentDigestShards({
        artifactRoot, selection, dispatchCount: 1,
        limits: { maxMembers: 6, maxFileBytes: 1024 * 1024, maxTotalBytes: 4 * 1024 * 1024 },
      });
      const { workers } = admitDigestInput({
        source: { runId: "1", attempt: selection.attempt, revision: selection.producer_sha },
        selection, dispatchCount: 1, accountingDate: selection.date, completedShards,
      });
      const assembled = assembleDigestDay({
        workers, completedAt: `${selection.date}T12:05:00Z`, acceptedFragments: [], publishedUrlKeys: new Set(),
        sourceNames: { "feed-a": "Wind source" }, verticalNames: {}, deskBounds: {},
        legacyPlacement: { head_items: 20, max_desk_in_head: 5, head_no_repeat: 10 },
        bandThresholds: { band_high_min: 0.8, band_medium_min: 0.5 }, retentionWindowMonths: -1,
      });
      expect(assembled).toMatchObject({ itemsPlanned: 2, itemsPublished: 1, itemsFailed: 1 });
      expect(assembled.day?.items[0]).toMatchObject({
        item_id: article.item_id, visual: { data_path: decision.data_path },
        reader_note: expect.stringContaining("We could only read the first "),
      });
      expect(assembled.chartWrites).toEqual([{ path: decision.data_path, bytes: new TextEncoder().encode(decision.spec) }]);
    } else {
      expect(decision.none_reason).toBe("model_declined");
    }
    const result = await recordDigestShard({ ...recordInput(recording), itemsDirectory });
    expect(result).toMatchObject({ status: "written", items_recorded: 1, eval_rows_recorded: 1 });
  }
});

test("private capture flags preserve failed calls without inventing replies", async () => {
  const root = await temporaryRoot();
  const article = articleOf(selectedArticle(1));
  const base = await recordedDigestExchange(resolve(import.meta.dir, "../../../"));
  for (const [keepPrompt, keepReply] of [[true, false], [false, true], [false, false]] as const) {
    const directory = join(root, `${keepPrompt}-${keepReply}`);
    await mkdir(directory);
    const calls: unknown[] = [];
    const exchange: DigestModelExchange = {
      ...base,
      contextWindowTokens: 32768,
      client: recordedModelClient(async url => {
        if (url.endsWith("/apply-template")) return { prompt: "recorded prompt" };
        if (url.endsWith("/tokenize")) return { tokens: Array(90).fill(1) };
        throw new TypeError("recorded connection failure");
      }),
      onModelCall: createDigestCaptureWriter({
        directory, markers: captureMarkers, keepPrompt, keepReply, measurePrompt: true,
      }),
      reportModelCall: (_observation, capture) => calls.push(capture),
    };
    await expect(requestDigestSummary({ exchange, article, signal: new AbortController().signal }))
      .rejects.toThrow("Digest model did not answer");
    const path = join(directory, `${article.item_id}.summary.json`);
    expect(calls).toMatchObject([{ captured: keepPrompt, prompt_sha256: expect.stringMatching(/^[a-f0-9]{64}$/u) }]);
    if (!keepPrompt) {
      expect(await Bun.file(path).exists()).toBe(false);
    } else {
      const capture = await Bun.file(path).json();
      expect(capture.prompt).toContain(article.text);
      expect(capture.reply).toBeNull();
      expect(capture.reply_chars).toBe(0);
      expect(capture.cost).toBeNull();
      expect(capture.finish_reason).toBe("");
    }
  }
  for (const [keepPrompt, keepReply] of [[true, false], [false, true], [false, false]] as const) {
    const directory = join(root, `reply-${keepPrompt}-${keepReply}`);
    await mkdir(directory);
    const text = "Incomplete \u{1f4a8}";
    const exchange = {
      ...base,
      contextWindowTokens: 32768,
      client: recordedModelClient(async url => url.endsWith("/apply-template") ? { prompt: "recorded prompt" }
        : url.endsWith("/tokenize") ? { tokens: Array(10).fill(1) } : ({
        choices: [{ finish_reason: "length", message: { content: text } }],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      })),
      onModelCall: createDigestCaptureWriter({ directory, markers: captureMarkers, keepPrompt, keepReply }),
    };
    await expect(requestDigestSummary({ exchange, article, signal: new AbortController().signal }))
      .rejects.toThrow("did not stop cleanly");
    const path = join(directory, `${article.item_id}.summary.json`);
    if (!keepPrompt && !keepReply) {
      expect(await Bun.file(path).exists()).toBe(false);
    } else {
      const capture = await Bun.file(path).json();
      expect(capture.prompt === null).toBe(!keepPrompt);
      expect(capture.reply).toBe(keepReply ? text : null);
      expect(capture.reply_chars).toBe(Array.from(text).length);
      expect(capture.reply_sha256).toBe(createHash("sha256").update(text).digest("hex"));
      expect(capture.finish_reason).toBe("length");
    }
  }
});

test("private output directories cannot overlap uploaded item or performance paths", async () => {
  const root = await temporaryRoot();
  const itemsDirectory = join(root, "items");
  const performanceDirectory = join(root, "performance");
  await expect(resolveDigestPrivateDirectories({
    itemsDirectory, performanceDirectory, captureDirectory: join(itemsDirectory, "captures"),
  })).rejects.toThrow("must not overlap");
  await expect(resolveDigestPrivateDirectories({
    itemsDirectory, performanceDirectory, captureDirectory: join(root, "private"),
    evidenceDirectory: join(root, "private", "evidence"),
  })).rejects.toThrow("must not overlap");
  const alias = join(root, "items-alias");
  await symlink(itemsDirectory, alias, "junction");
  await expect(resolveDigestPrivateDirectories({
    itemsDirectory, performanceDirectory, evidenceDirectory: join(alias, "evidence"),
  })).rejects.toThrow("must not overlap");
});

test("Record files sealed rows and leaves an interrupted unsealed item untouched", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  const result = await recordDigestShard(recordInput(recording));

  expect(result).toMatchObject({
    status: "written",
    items_planned: 2,
    items_recorded: 1,
    eval_rows_recorded: 1,
  });
  expect(result.item_health_files).toHaveLength(1);
  expect(result.eval_files).toHaveLength(1);
  for (const receipt of [...result.item_health_files, ...result.eval_files]) {
    const path = resolve(recording.stateRoot, ...receipt.path.split("/"));
    expect((await stat(path)).isFile()).toBe(true);
  }
  expect(
    await Bun.file(join(recording.itemsDirectory, `${recording.interrupted.item_id}.health.json`)).exists(),
  ).toBe(false);
  expect(recording.first.item_id).not.toBe(recording.interrupted.item_id);
});

test("Record accepts a sealed context crop and leaves the saved excerpt untouched", async () => {
  const recording = await writeRecording(await temporaryRoot());
  const prefix = join(recording.itemsDirectory, recording.first.item_id);
  const text = "Wind power increased from 20 MW to 40 MW";
  const articleBytes = JSON.stringify({
    ...articleOf(recording.first), version: ARTICLE_VERSION, context_cropped: true,
    text, word_count: 9, source_word_count: 12, truncated: true,
  });
  await Promise.all([
    writeFile(`${prefix}.article.json`, articleBytes),
    writeFile(`${prefix}.summary.json`, JSON.stringify({ ...summaryOf(recording.first), source_truncated: true })),
    writeFile(`${prefix}.eval.json`, JSON.stringify({
      ...evalOf(recording.first), truncation_flagged: true, source_words: 9, source_words_before_cap: 12,
      source_digest: createHash("sha256").update(text).digest("hex"),
    })),
  ]);

  expect(await recordDigestShard(recordInput(recording))).toMatchObject({
    status: "written", items_recorded: 1, eval_rows_recorded: 1,
  });
  expect(await readFile(`${prefix}.article.json`, "utf8")).toBe(articleBytes);
});

test("native commands accept trusted launch files and report bounded results", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  const repo = resolve(import.meta.dir, "../../../");
  const launch = join(root, "launch.json");
  await writeFile(launch, JSON.stringify(recordInput(recording)));
  const record = Bun.spawn([
    process.execPath, "run", resolve(repo, "services/digest-worker/scripts/record-digest-shard.ts"),
    "--launch", launch,
  ], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  const recordOut = await new Response(record.stdout).text();
  const recordErr = await new Response(record.stderr).text();
  expect({ exit: await record.exited, stderr: recordErr }).toEqual({ exit: 0, stderr: "" });
  const recordResult = JSON.parse(recordOut);
  expect(recordResult).toMatchObject({ status: "written", items_recorded: 1 });
  expect(recordResult.completed_files).toHaveLength(2);
  for (const file of recordResult.completed_files) {
    const bytes = await readFile(join(recording.stateRoot, ...file.source_path.split("/")));
    expect(file.file_sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(file.writer).toMatchObject({ job: "work", task_name: "work", producer: "stages.record" });
    expect(file.date).toBe("2026-12-18");
    expect(file.shard).toBe(0);
    expect(file.row_count).toBe(1);
  }

  const selection = await Bun.file(recording.selectedArticlesPath).json();
  selection.articles = [];
  await writeFile(recording.selectedArticlesPath, JSON.stringify(selection));
  await writeFile(launch, JSON.stringify({
    root: repo, selectedArticlesPath: recording.selectedArticlesPath,
    itemsDirectory: join(root, "empty-items"), performanceDirectory: join(root, "empty-performance"),
    dispatchCount: 1, shard: 0,
    writer: recordInput(recording).writer, faithfulness: false,
  }));
  const work = Bun.spawn([
    process.execPath, "run", resolve(repo, "services/digest-worker/scripts/run-digest-shard.ts"),
    "--launch", launch,
  ], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  const workOut = await new Response(work.stdout).text();
  const workErr = await new Response(work.stderr).text();
  expect({ exit: await work.exited, stderr: workErr }).toEqual({ exit: 0, stderr: "" });
  expect(JSON.parse(workOut)).toEqual({ planned: 0, completed: 0, abandoned: 0 });
}, 30_000);

test("Record keeps item health successful when its optional chart render fails", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  const failedChart = VisualDecisionSchema.parse({
    ...visualOf(recording.first),
    kind: "chart",
    spec: "{}",
    alt_text: "Wind capacity by year",
    visual_state: "render_failed",
    failure_detail: "The chart could not be written",
    none_reason: null,
    planned_type: "bar",
    downgrade_depth: 0,
    deepest_downgrade_depth: 0,
  });
  await writeFile(
    join(recording.itemsDirectory, `${recording.first.item_id}.visual.json`),
    JSON.stringify(failedChart),
  );

  const result = await recordDigestShard(recordInput(recording));

  expect(result).toMatchObject({
    status: "written",
    items_planned: 2,
    items_recorded: 1,
    eval_rows_recorded: 1,
  });
  expect(result.item_health_files).toHaveLength(1);
});

test("Record refuses a sealed health row whose writer shard differs", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  const wrongHealth = { ...healthOf(recording.first), machine_shard: 1 };
  await writeFile(
    join(recording.itemsDirectory, `${recording.first.item_id}.health.json`),
    JSON.stringify(wrongHealth),
  );
  await expect(recordDigestShard(recordInput(recording, 2)))
    .rejects.toThrow("Digest health identity does not match the selected work");
});

test("Record files active ledgers independently when the health family is paused", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  const registryPath = join(recording.configDirectory, "ledgers.json");
  const registry = await Bun.file(registryPath).json();
  registry.families[0].lifecycle_status = "paused";
  await writeFile(registryPath, JSON.stringify(registry));

  const result = await recordDigestShard(recordInput(recording));

  expect(result).toMatchObject({
    status: "written",
    items_planned: 2,
    items_recorded: 0,
    eval_rows_recorded: 1,
    item_health_files: [],
  });
  expect(result.eval_files).toHaveLength(1);
});

test("Record refuses a valid evaluation row that belongs to another summary", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  await writeFile(
    join(recording.itemsDirectory, `${recording.first.item_id}.eval.json`),
    JSON.stringify({ ...evalOf(recording.first), output_digest: "f".repeat(64) }),
  );

  await expect(recordDigestShard(recordInput(recording)))
    .rejects.toThrow("Digest evaluation identity does not match the selected work");
});

test("Record does not seal a contaminated article without its terminal summary", async () => {
  const root = await temporaryRoot();
  const recording = await writeRecording(root);
  const contaminated = ArticleSchema.parse({
    ...articleOf(recording.first),
    failure_code: "contaminated",
  });
  const failedHealth = ItemHealthRowSchema.parse({
    ...healthOf(recording.first),
    stage: "summarize",
    outcome: "failed",
    code: "model_timed_out",
  });
  await writeFile(
    join(recording.itemsDirectory, `${recording.first.item_id}.article.json`),
    JSON.stringify(contaminated),
  );
  await writeFile(
    join(recording.itemsDirectory, `${recording.first.item_id}.health.json`),
    JSON.stringify(failedHealth),
  );
  await rm(join(recording.itemsDirectory, `${recording.first.item_id}.summary.json`));
  await rm(join(recording.itemsDirectory, `${recording.first.item_id}.eval.json`));
  await rm(join(recording.itemsDirectory, `${recording.first.item_id}.visual.json`));

  await expect(recordDigestShard(recordInput(recording)))
    .rejects.toThrow("A sealed usable article has no summary member");
});
