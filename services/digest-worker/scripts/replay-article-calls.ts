/** Prepare or replay a named retained Digest selection without refetching source pages. */
import { appendFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { WriterIdentitySchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { PublisherBaseGit } from "../../digest-publisher/src/publisher-base-git";
import { readDigestIntakeSettings } from "../../digest-publisher/src/read-digest-intake-settings";
import { loadDigestPublisherSettings, publisherCommandBudgetMs } from "../../digest-publisher/src/read-digest-publisher-settings";
import { verifyActionsRepository } from "../../digest-publisher/src/verify-actions-repository";
import { admitDigestServing } from "../src/admit-digest-serving";
import { ARTICLE_MEMBER_SUFFIX } from "../src/digest-item-members";
import { proveDigestServing } from "../src/prove-digest-serving";
import { readDigestTrialPolicy } from "../src/read-digest-trial-policy";
import {
  createDigestReplayDirectory, DIGEST_REPLAY_ROOT, DIGEST_REPLAY_SELECTION, DigestReplayRun,
  readBoundedReplayFile, readDigestReplayIds, readReplayArticles, readReplaySelection, stageRetainedDigestInputs,
} from "../src/read-retained-digest-inputs";
import { runRetainedDigestCalls } from "../src/run-retained-digest-calls";
import { readDigestWorkSettings } from "../src/run-digest-shard";
import { retainDigestServingLifecycle } from "../src/retain-digest-serving-lifecycle";
import { WorkActionsSchema } from "./read-workflow-digest-shard";

const MINUTE_MS = 60_000;

async function run(phase: "prepare" | "run", stop: AbortSignal) {
  const env = process.env;
  if (env.GITHUB_JOB !== (phase === "prepare" ? "plan" : "retained") || env.GITHUB_EVENT_NAME !== "workflow_dispatch") {
    throw new Error("Retained replay requires the dispatch's declared job");
  }
  if (env.CANDIDATE_MODELS_FILE) throw new Error("Retained mode uses the committed production model, not a candidate");
  const root = await realpath(process.cwd());
  const actions = WorkActionsSchema.parse(env);
  const sourceRunId = DigestReplayRun.parse(env.RETAINED_SOURCE_RUN);
  if (sourceRunId === actions.GITHUB_RUN_ID) throw new Error("Retained replay cannot use its own dispatch");
  const trial = await readDigestTrialPolicy(root);
  const ids = readDigestReplayIds(env.RETAINED_ITEM_IDS, trial.articles_a_dispatch);
  const revision = actions.GITHUB_SHA;
  const { supervision } = await loadHonoSettings(root, "digest-publisher");
  const settings = await loadDigestPublisherSettings({
    repository: root, revision, control: { deadline: performance.now() + supervision.readiness_timeout_ms, signal: stop },
  });
  const budgetMs = publisherCommandBudgetMs(settings);
  const control = {
    deadline: performance.now() + budgetMs, signal: AbortSignal.any([stop, AbortSignal.timeout(budgetMs)]),
  };
  const { retained: limits } = await readDigestIntakeSettings({ repository: root, revision, control, limits: settings.limits });
  if (phase === "prepare") {
    const git = await PublisherBaseGit.fromCheckedOutCommit(root, revision, control, settings.limits);
    const source = verifyActionsRepository({
      origin: await git.readVerifiedOrigin(), repository: z.string().parse(env.GITHUB_REPOSITORY),
      serverUrl: z.string().url().parse(env.GITHUB_SERVER_URL),
    });
    const staged = await stageRetainedDigestInputs({
      repository: root, hostname: source.hostname, sourceRepository: source.repository, sourceRunId,
      itemIds: ids, limits, signal: control.signal,
    });
    writeEventLine({ event: "digest_retained_source", ...staged.source });
    await appendFile(z.string().min(1).parse(env.GITHUB_OUTPUT), [
      `date=${staged.date}`, `selection_file=${DIGEST_REPLAY_SELECTION}`, `budget_minutes=${trial.budget_minutes}`, "",
    ].join("\n"));
    return;
  }
  if (env.RETAINED_SELECTION_FILE !== DIGEST_REPLAY_SELECTION) throw new Error("Retained replay needs the saved planner selection");
  // Check all files before bringing up the model. The replay child has no Actions download or source-page path.
  const replayRoot = await regularLedgerPath(root, DIGEST_REPLAY_ROOT, "directory",
    () => new Error("Retained replay input root is not a private directory"));
  const selection = readReplaySelection(await readBoundedReplayFile(replayRoot, DIGEST_REPLAY_SELECTION, limits.maxFileBytes, stop));
  if (selection.run_id !== `${selection.date}-${sourceRunId}`) throw new Error("Retained selection identifies a different source run");
  const files = new Map<string, Uint8Array>();
  for (const id of ids) {
    files.set(id, await readBoundedReplayFile(replayRoot, `inputs/${id}${ARTICLE_MEMBER_SUFFIX}`, limits.maxFileBytes, stop));
  }
  const admitted = readReplayArticles(selection, ids, files);
  const writer = WriterIdentitySchema.parse({
    run_id: `${selection.date}-${actions.GITHUB_RUN_ID}`, attempt: actions.GITHUB_RUN_ATTEMPT,
    job: "work", task_name: "work", pipeline_name: "digest", shard: 0, git_sha: revision,
    producer: "services.digest_worker",
  });
  const configRoot = join(root, "config");
  const { logging } = await readDigestWorkSettings(configRoot);
  if (!logging.capture_prompts || !logging.capture_replies) throw new Error("Retained Digest requires prompt and reply capture");
  const outputs = await createDigestReplayDirectory(root, `${DIGEST_REPLAY_ROOT}/outputs`);
  const deadlineMs = trial.budget_minutes * MINUTE_MS;
  const deadline = performance.now() + deadlineMs;
  writeEventLine({ event: "digest_retained_writer", writer });
  await runAdmittedServing({
    ...admitDigestServing(env), root, configRoot, signal: AbortSignal.any([stop, AbortSignal.timeout(deadlineMs)]),
    prove: task => proveDigestServing(root, configRoot, task),
    retainLifecycle: retainDigestServingLifecycle(replayRoot),
    use: task => runRetainedDigestCalls({
      root, outputs, selection, admitted, writer, serving: task, signal: task.signal,
      deadline,
    }),
  });
}

if (import.meta.main) {
  const phase = z.enum(["prepare", "run"]).parse(Bun.argv[2]);
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try { await run(phase, controller.signal); }
  catch (error) {
    const reason = error instanceof Error && error.message.startsWith("Retained Digest failed for selected items:")
      ? error.message : error instanceof Error ? error.name : "unknown";
    writeEventLine({ event: "digest_retained_failed", phase, reason });
    process.exitCode = 1;
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}
