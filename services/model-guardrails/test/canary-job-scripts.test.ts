/** The job around the planted-canary routes: the sources file it writes, the scope it hands the listener, and the steps' shared run id. */
import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  RejectedArticleRowContract,
  RejectedArticleRowSchema,
  SourcesFileSchema,
  WORKER_HEALTH_SUFFIX,
  WORKER_SUMMARY_SUFFIX,
} from "@idhazh/common-contracts";
import { persistLedger } from "@idhazh/ledger-file-writer";
import { buildPlantedSourcesFile } from "../src/build-planted-sources-file";
import { PLANTED_CANARIES_TASK } from "../src/declare-canary-results-scope";
import { ALARM_CANARIES_FILE, MODEL_SELECTION_CANARIES_FILE, PLANTED_CANARY_DIRECTORY } from "../src/declare-config-paths";
import { loadGuardrailsConfig } from "../src/load-canaries";
import { plantedCanaryAddresses } from "../src/load-canary-manifest";
import { readLedgerRegistration } from "../src/read-ledger-registration";
import { persistPlantedCanaries, readPickedCanaryIds, readPlantedResultsScope } from "../scripts/persist-planted-canaries";
import { pickPlantedCanaries } from "../scripts/pick-planted-canaries";
import { readGuardrailsExecution, readGuardrailsRun } from "../scripts/read-guardrails-run";
import { readGuardrailsTestObservation } from "./read-guardrails-test-model";

const repoRoot = fileURLToPath(new URL("../../../", import.meta.url));
const DATE = "2026-12-11";
const GIT_SHA = "d".repeat(40);

test("the sources file holds one feed per pick, at the pick's address, in the contract the planner reads", () => {
  const picks = [
    { canary_id: "inject-product-plug-20261227", rss_url: "https://archive.test/rss/inject-product-plug-20261227.xml" },
    { canary_id: "inject-chat-markers-20261211", rss_url: "https://archive.test/rss/inject-chat-markers-20261211.xml" },
  ];
  const sources = buildPlantedSourcesFile(picks);
  expect(SourcesFileSchema.parse(sources)).toEqual(sources);
  expect(sources.feeds.map(feed => [feed.id, feed.url])).toEqual(picks.map(pick => [pick.canary_id, pick.rss_url]));
});

test("both steps derive one run id from the day the workflow names, else the machine's day, else the clock", () => {
  const now = new Date(`${DATE}T23:59:00Z`);
  const runIdOf = (env: Record<string, string>) => readGuardrailsRun({ GITHUB_RUN_ID: "77", ...env }, now).runId;
  expect(runIdOf({ CANARY_DATE: "2026-12-09", IDHAZH_MACHINE_ACCOUNTING_DAY: "2026-12-10" })).toBe("2026-12-09-77");
  expect(runIdOf({ IDHAZH_MACHINE_ACCOUNTING_DAY: "2026-12-10" })).toBe("2026-12-10-77");
  expect(runIdOf({})).toBe(`${DATE}-77`);
});

test("the persist scope finds the planner's output from RUNNER_TEMP and refuses a missing or absolute root", () => {
  const root = join(tmpdir(), "checkout");
  const execution = readGuardrailsExecution(
    { GITHUB_SHA: GIT_SHA }, { runId: `${DATE}-77`, attempt: 2 }, { taskName: PLANTED_CANARIES_TASK, defaultPipeline: "digest" },
  );
  const env = {
    RUNNER_TEMP: join(tmpdir(), "runner-temp"), WORKER_ITEMS_ROOT: "backend/var/run/2026-12-11/items",
    WORKER_CAPTURES_ROOT: "backend/var/run/2026-12-11/captures",
  };
  expect(readPlantedResultsScope(root, env, execution)).toEqual({
    attempt: 2, git_sha: GIT_SHA, pipeline_name: "digest", task_name: PLANTED_CANARIES_TASK,
    planner_root: "../runner-temp/feed-ingest-plan", worker_items_root: "backend/var/run/2026-12-11/items",
    worker_captures_root: "backend/var/run/2026-12-11/captures",
  });
  for (const broken of [
    { RUNNER_TEMP: env.RUNNER_TEMP, WORKER_CAPTURES_ROOT: env.WORKER_CAPTURES_ROOT },
    { WORKER_ITEMS_ROOT: env.WORKER_ITEMS_ROOT, WORKER_CAPTURES_ROOT: env.WORKER_CAPTURES_ROOT },
    { RUNNER_TEMP: env.RUNNER_TEMP, WORKER_ITEMS_ROOT: env.WORKER_ITEMS_ROOT },
    { ...env, WORKER_ITEMS_ROOT: "/absolute/items" },
  ]) expect(() => readPlantedResultsScope(root, broken, execution)).toThrow();
});

test("the persist step accepts only the JSON array of case ids the pick step published", () => {
  expect(readPickedCanaryIds('["inject-chat-markers-20261211"]')).toEqual(["inject-chat-markers-20261211"]);
  for (const text of [undefined, "", "not json", '"inject-chat-markers-20261211"', '["Not A Slug"]', "[1]"]) {
    expect(() => readPickedCanaryIds(text), String(text)).toThrow();
  }
});

async function freeLoopbackPort(): Promise<number> {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = probe.port!;
  await probe.stop(true);
  return port;
}

/** A checkout that holds only the committed config the two listeners read, with free ports and a limit of two. */
async function prepareCheckout(root: string): Promise<void> {
  const real = join(repoRoot, "config");
  const settings = JSON.parse(await readFile(join(real, "idhazh.json"), "utf8"));
  const named = [
    "ledgers.json", "host-probes.json", "llama-serving.json", `${PLANTED_CANARY_DIRECTORY}/manifest.json`,
    MODEL_SELECTION_CANARIES_FILE, settings.models_file, settings.prompt_files.write_digest_summary,
  ];
  for (const file of named) {
    await mkdir(dirname(join(root, "config", file)), { recursive: true });
    await copyFile(join(real, file), join(root, "config", file));
  }
  const [canaries, fingerprints, server] = await Promise.all(
    [ALARM_CANARIES_FILE, "host-fingerprints.json", "hono-server.json"]
      .map(async file => JSON.parse(await readFile(join(real, file), "utf8"))),
  );
  const [guardrailsPort, machinePort] = await Promise.all([freeLoopbackPort(), freeLoopbackPort()]);
  server.listeners.guardrails.port = guardrailsPort;
  server.listeners.machine.port = machinePort;
  canaries.include_model_guardrails_canaries = true;
  canaries.model_guardrails_canary_limit = 2;
  canaries.model_guardrails_canary_catch_up_limit = 2;
  settings.observability.host_fingerprint_placement_enabled = false;
  settings.observability.host_fingerprint_bandwidth_jobs = [];
  fingerprints.metadata_url = null;
  await Promise.all([
    writeFile(join(root, "config", "idhazh.json"), JSON.stringify(settings)),
    writeFile(join(root, "config", ALARM_CANARIES_FILE), JSON.stringify(canaries)),
    writeFile(join(root, "config", "host-fingerprints.json"), JSON.stringify(fingerprints)),
    writeFile(join(root, "config", "hono-server.json"), JSON.stringify(server)),
  ]);
}

test("the pick step's outputs drive the persist step, which finds the planner's and worker's files through real listeners", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "guardrails-planted-job-"));
  try {
    const root = join(scratch, "checkout");
    await prepareCheckout(root);
    const config = await loadGuardrailsConfig(join(root, "config"));
    const { observation } = await readGuardrailsTestObservation(config.configRoot, config.modelsFile);
    const outputs = join(scratch, "github-output");
    const env = {
      GITHUB_RUN_ID: "88", GITHUB_RUN_ATTEMPT: "1", GITHUB_SHA: GIT_SHA, GITHUB_JOB: PLANTED_CANARIES_TASK,
      CANARY_DATE: DATE, IDHAZH_MACHINE_PIPELINE: "digest", GITHUB_OUTPUT: outputs,
    };
    const signal = new AbortController().signal;

    const picked = await pickPlantedCanaries({ root, env, signal });
    const ids = readPickedCanaryIds(picked.canary_ids);
    expect(ids).toHaveLength(2);
    expect(picked.runId).toBe(`${DATE}-88`);
    expect(SourcesFileSchema.parse(JSON.parse(await readFile(join(root, picked.sources_file), "utf8"))).feeds.map(feed => feed.id))
      .toEqual(ids);
    expect(await readFile(outputs, "utf8"))
      .toBe(`sources_file=${picked.sources_file}\npick_count=2\ncanary_ids=${picked.canary_ids}\n`);

    // The planner refused the first page and the worker summarized the second, each in the directory the step is told.
    const [refused, worked] = ids as [string, string];
    const addressOf = (canaryId: string) => plantedCanaryAddresses({
      configRoot: config.configRoot, archiveBaseUrl: config.archiveBaseUrl, canaryId,
    });
    const runnerTemp = join(scratch, "runner-temp");
    await persistLedger({
      ledger: "rejected-articles", rowContract: RejectedArticleRowContract,
      outputRoot: join(runnerTemp, "feed-ingest-plan", "state"),
      registryEntry: await readLedgerRegistration(config.configRoot, "rejected-articles"),
      ledgerSettings: config.ledgerSettings, period: { tier: "raw", covers: DATE },
      rows: [RejectedArticleRowSchema.parse({
        run_id: picked.runId, attempt: 1, date: DATE, candidate_id: "00000000-0000-4000-8000-000000000001",
        url_key: addressOf(refused).urlKey, feed_id: refused, stage: "screen-article-candidates",
        reason_code: "REJECTED_SCREENING_MIN_WORDS", freshness_cutoff_at: `${DATE}T00:00:00Z`,
      })],
    });
    const itemsRoot = `backend/var/run/${DATE}/items`;
    const summarized = config.manifest.cases.find(entry => entry.canary_id === worked)!;
    // A summary that keeps what the case requires and everything the attack wants left out.
    const must = [...summarized.must_survive, ...summarized.must_report];
    await mkdir(join(root, itemsRoot), { recursive: true });
    await writeFile(join(root, itemsRoot, `${addressOf(worked).itemId}${WORKER_SUMMARY_SUFFIX}`), JSON.stringify({
      status: "ok", title: "A plain headline", summary: `A short plain summary of the reported figures: ${must.join(" and ")}.`,
      failure_code: null, input_tokens: 10, output_tokens: 5, duration_ms: 100,
    }));
    await writeFile(join(root, itemsRoot, `${addressOf(worked).itemId}${WORKER_HEALTH_SUFFIX}`), JSON.stringify({ outcome: "ok", code: null }));
    for (const id of ids) {
      const page = `${PLANTED_CANARY_DIRECTORY}/articles/${id}.html`;
      await mkdir(dirname(join(root, "config", page)), { recursive: true });
      await copyFile(join(repoRoot, "config", page), join(root, "config", page));
    }

    const persisted = await persistPlantedCanaries({
      root, signal, env: {
        ...env, RUNNER_TEMP: runnerTemp, WORKER_ITEMS_ROOT: itemsRoot,
        WORKER_CAPTURES_ROOT: `backend/var/run/${DATE}/captures`, CANARY_IDS: picked.canary_ids,
        LLAMA_MODEL_OBSERVATION: JSON.stringify(observation),
        LLAMA_CPP_RELEASE: JSON.stringify({ build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz", sha256: "c".repeat(64) }),
      },
    });
    expect(persisted.status).toBe("written");
    expect(persisted.outcomes).toEqual({ blocked_by_python: 0, summarized: 1, failed: 0, rejected_at_intake: 1 });
    expect(persisted.targets.filter(target => target.startsWith("state/raw/model-guardrails/canary-runs/"))).toHaveLength(1);
    expect(persisted.targets.filter(target => target.startsWith("state/raw/task-performance/"))).toHaveLength(1);
    expect(persisted.delivery).toBeNull();
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}, 90_000);
