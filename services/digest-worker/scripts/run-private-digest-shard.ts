/** Run the same native Work handoff for a canary or an unpublished trial shard. */
import { appendFile, link, mkdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { parseArgs } from "node:util";
import { RelPathSchema } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { runAdmittedServing } from "@idhazh/llama-serving/admitted-task";
import { z } from "zod";
import { loadDigestPublisherSettings } from "../../digest-publisher/src/read-digest-publisher-settings";
import {
  ARTICLE_MEMBER_SUFFIX, EVAL_MEMBER_SUFFIX, HEALTH_MEMBER_SUFFIX, PIPELINE_INPUTS_FILENAME,
  SUMMARY_MEMBER_SUFFIX, VISUAL_MEMBER_SUFFIX,
} from "../src/digest-item-members";
import { shouldScoreDigestRun } from "../src/build-digest-eval-row";
import { admitDigestServing } from "../src/admit-digest-serving";
import { proveDigestServing } from "../src/prove-digest-serving";
import { countDigestTrialShards, listDigestTrialShards } from "../src/derive-digest-trial-matrix";
import { digestTrialCaseLayout, readDigestTrialPolicy } from "../src/read-digest-trial-policy";
import { classifyDigestConnectionFailure } from "../src/classify-digest-connection-failure";
import { readDigestWorkSettings } from "../src/run-digest-shard";
import { isMissingDigestMember } from "../src/read-digest-sealed-item";
import { prepareWorkVisualInput, readWorkVisualSettings, WORK_VISUAL_HISTORY_FILE } from "./prepare-work-visual-input";
import { readWorkDeliveryEvidence } from "./read-work-receipts";
import { WORK_RECEIPT_ROOTS } from "../../digest-publisher/src/derive-work-receipt-scopes";
import { readWorkflowDigestShard } from "./read-workflow-digest-shard";
import { recordDigestShardLaunch } from "./record-digest-shard";
import { runDigestShardLaunch } from "./run-digest-shard";

const MemberSuffixes = [ARTICLE_MEMBER_SUFFIX, SUMMARY_MEMBER_SUFFIX, EVAL_MEMBER_SUFFIX, VISUAL_MEMBER_SUFFIX, HEALTH_MEMBER_SUFFIX];
const Case = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u);
const TrialLedgerPrefix = "pipeline-tests";

async function shareTrialItems(input: { itemIds: readonly string[]; from: string; to: string }) {
  await mkdir(input.to, { recursive: true });
  const copy = async (member: string) => {
    const source = await regularLedgerPath(input.from, member, "file", () => new Error("Trial item is not a plain file"));
    const target = join(input.to, member);
    try { await link(source, target); }
    catch (error) {
      if (member !== PIPELINE_INPUTS_FILENAME
        || !(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      const existing = await regularLedgerPath(input.to, member, "file", () => new Error("Trial inputs are not a plain file"));
      if (!(await readFile(source)).equals(await readFile(existing))) throw new Error("Trial shards disagree on Work inputs");
    }
  };
  for (const id of input.itemIds) {
    try { await regularLedgerPath(input.from, `${id}${HEALTH_MEMBER_SUFFIX}`, "file", () => new Error("Invalid trial seal")); }
    catch (error) { if (isMissingDigestMember(error)) continue; throw error; }
    await copy(PIPELINE_INPUTS_FILENAME);
    for (const suffix of MemberSuffixes) {
      try { await copy(`${id}${suffix}`); }
      catch (error) { if (!isMissingDigestMember(error)) throw error; }
    }
  }
}

async function runPrivateShard(
  root: string, args: readonly string[], signal: AbortSignal,
) {
  const { values, positionals } = parseArgs({
    args: [...args], strict: true, allowPositionals: true, options: {
      "selected-articles": { type: "string" }, date: { type: "string" }, shard: { type: "string" },
      "dispatch-count": { type: "string" }, faithfulness: { type: "string" }, "test-case": { type: "string" },
      runner: { type: "string" },
    },
  });
  const [mode] = z.tuple([z.enum(["canary", "trial", "prepare-trial"])]).parse(positionals);
  const trial = mode === "canary" ? undefined : Case.parse(values["test-case"]);
  if (process.env.GITHUB_JOB !== (mode === "canary" ? "run-model-guardrails-canaries" : "test-case")
    || (mode === "canary" && values["test-case"] !== undefined)) {
    throw new Error("Unpublished Work expects its declared Actions job");
  }
  const selected = RelPathSchema.parse(values["selected-articles"]);
  const trusted = await readWorkflowDigestShard({
    root, selectedArticlesPath: await regularLedgerPath(root, selected, "file", () => new Error("Invalid trial selection path")),
    controls: { date: values.date, shard: values.shard, dispatchCount: values["dispatch-count"], faithfulness: values.faithfulness },
    actions: process.env, signal,
  });
  const { date, writer, dispatchCount, shard, selectedArticlesPath } = trusted;
  const configDirectory = trial === undefined ? join(root, "config") : digestTrialCaseLayout(root, trial).configRoot;
  const faithfulness = trial !== undefined && trusted.faithfulness;
  if (mode === "prepare-trial") {
    const policy = await readDigestTrialPolicy(root);
    const testCase = policy.test_cases.find(entry => entry.enabled && entry.id === trial);
    const runner = z.string().regex(/^(0|[1-9]\d*)$/u).transform(Number).pipe(z.int().nonnegative()).parse(values.runner);
    const held = testCase === undefined ? [] : listDigestTrialShards(policy, testCase, runner);
    if (held.length === 0 || dispatchCount !== countDigestTrialShards(policy)) {
      throw new Error("The trial runner is outside the configured matrix");
    }
    const hasItems = trusted.selection.articles.some(({ worker_assignment }) =>
      worker_assignment !== null && held.includes(worker_assignment));
    const { observability } = await readDigestWorkSettings(configDirectory);
    const effective = shouldScoreDigestRun(observability, writer.run_id, faithfulness);
    await appendFile(z.string().min(1).parse(process.env.GITHUB_OUTPUT), `faithfulness=${effective}\nhas_items=${hasItems}\n`);
    return;
  }
  if (!trusted.hasItems) return { planned: 0, completed: 0, abandoned: 0 };
  const scratch = join(root, "backend", "var", trial === undefined ? "digest-canary-work" : "digest-trial-work",
    ...(trial === undefined ? [] : [trial]), String(shard));
  const sharedItems = join(root, "backend", "var", "run", date, "items");
  const itemsDirectory = trial === undefined ? sharedItems : join(scratch, "items");
  const performanceDirectory = join(scratch, WORK_RECEIPT_ROOTS.performance);
  const stateRoot = join(scratch, WORK_RECEIPT_ROOTS.state);
  await mkdir(dirname(scratch), { recursive: true });
  await mkdir(scratch, { mode: 0o700 });
  const visuals = await readWorkVisualSettings(configDirectory);
  let visualHistoryPath: string | undefined;
  if (visuals.downgrade_enabled) {
    const { run } = await readDigestWorkSettings(configDirectory);
    const control = { deadline: performance.now() + run.shard_timeout_minutes * 60_000, signal };
    const { limits } = await loadDigestPublisherSettings({ repository: root, revision: writer.git_sha, control });
    await prepareWorkVisualInput({
      root, revision: writer.git_sha, scratch, date, lookbackDays: visuals.downgrade_lookback_days, control, limits,
    });
    visualHistoryPath = relative(root, join(scratch, WORK_VISUAL_HISTORY_FILE)).replaceAll("\\", "/");
  }
  const common = { selectedArticlesPath, dispatchCount, itemsDirectory, shard, writer };
  let result;
  try {
    const launch = {
      ...common, root, configDirectory, performanceDirectory, visualHistoryPath, faithfulness,
      ...(trial === undefined ? {} : { visualAttemptStateRoot: stateRoot }),
    };
    if (trial === undefined) {
      result = (await runAdmittedServing({
        ...admitDigestServing(process.env), root, configRoot: configDirectory, signal,
        prove: task => proveDigestServing(root, configDirectory, task),
        use: task => runDigestShardLaunch(launch, task.signal, task),
      })).value;
    } else {
      result = await runDigestShardLaunch(launch, signal);
    }
  } finally {
    if (trial !== undefined) {
      let recordFiles: Awaited<ReturnType<typeof recordDigestShardLaunch>>["completed_files"] = [];
      try {
        const record = await recordDigestShardLaunch({ ...common, stateRoot, configDirectory: join(root, "config") });
        recordFiles = record.completed_files;
      } catch {
        writeEventLine({ event: "trial_work_evidence_unavailable", stage: "record_refused" });
      }
      try {
        const { receipts } = await readWorkDeliveryEvidence({
          configDirectory: join(root, "config"), date, writer, performanceDirectory, recordFiles, stateRoot,
          assignedItemIds: new Set(trusted.selection.articles.filter(article => article.worker_assignment === shard)
            .map(article => article.item_id)),
          warn: stage => writeEventLine({ event: "trial_work_evidence_unavailable", stage }),
        });
        for (const receipt of receipts) {
          const parts = receipt.targetPath.split("/").slice(1);
          const target = receipt.scope === "traces"
            ? join(root, "state", "raw", "traces", TrialLedgerPrefix, trial, ...parts.slice(1))
            : join(root, "state", "raw", TrialLedgerPrefix, trial, ...parts.slice(1));
          await mkdir(dirname(target), { recursive: true });
          const source = await regularLedgerPath(scratch, receipt.sourcePath, "file",
            () => new Error("Trial output receipt is not a plain file"));
          await link(source, target);
        }
      } catch {
        writeEventLine({ event: "trial_work_evidence_unavailable", stage: "delivery_refused" });
      }
    }
  }
  if (trial !== undefined) {
    await shareTrialItems({
      itemIds: trusted.selection.articles.filter(article => article.worker_assignment === shard).map(article => article.item_id),
      from: itemsDirectory, to: sharedItems,
    });
  }
  return result;
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    const result = await runPrivateShard(process.cwd(), Bun.argv.slice(2), controller.signal);
    if (result !== undefined) process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (error) {
    const cancelled = controller.signal.aborted;
    writeEventLine({
      event: "private_digest_shard_failed",
      cancelled,
      failure_kind: cancelled ? undefined : classifyDigestConnectionFailure(error),
    });
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
