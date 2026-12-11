/** Prepare bounded history, effective settings and execution evidence for one workflow invocation. */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { CommitShaSchema, createRootContext, JobNameSchema, PositiveCountSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { loadPlanInputs, readPlanSettings } from "../src/load-plan-inputs";
import { parseCliRequest } from "../src/api/plan-request";
import { parseGlobalAgeCeiling, resolveRunPolicy, RunPolicyOverridesSchema } from "../src/config/resolve-run-policy";
import type { PlanRequest } from "../src/api/plan-request";
import type { RunPolicyOverrides } from "../src/config/resolve-run-policy";
import { parseRawDocumentDumpControl, ServiceSettingsSchema } from "../src/config/service-settings";
import { WorkflowPolicySchema } from "./feed-ingest-plan-policy-report";
import { applyWorkflowSourcesFile } from "./apply-workflow-sources-file";
import { readMetadataRegistrations } from "./feed-ingest-plan-metadata";
import { createPlannerStartup } from "./feed-ingest-plan-supervisor";

const WorkflowJobEnvironmentSchema = z.object({ GITHUB_JOB: JobNameSchema });
const WorkflowArticleTextSchema = z.object({ PERSIST_ARTICLE_TEXT: z.enum(["true", "false"]).optional() });
const WorkflowDigestWorkSchema = z.object({ BOUND_DIGEST_WORK: z.literal("true").optional() });

export function readWorkflowJob(environment: Record<string, string | undefined>) {
  return WorkflowJobEnvironmentSchema.parse(environment).GITHUB_JOB;
}

export function readWorkflowRequest(environment: Record<string, string | undefined>): {
  request: PlanRequest; policy_overrides: RunPolicyOverrides;
} {
  const args = ["--cli"];
  for (const [name, flag] of [
    ["ARTICLE_LIMIT", "--article-limit"],
    ["SHARDS", "--shards"], ["PARTITION_STRATEGY", "--partition-strategy"],
  ] as const) {
    const value = environment[name];
    if (value !== undefined && value.trim() !== "") args.push(`${flag}=${value}`);
  }
  const overrides = RunPolicyOverridesSchema.parse({
    global_age_ceiling_hours: parseGlobalAgeCeiling(environment.GLOBAL_AGE_CEILING_HOURS),
  });
  const { PERSIST_ARTICLE_TEXT: persistArticleText } = WorkflowArticleTextSchema.parse(environment);
  return { request: {
    ...parseCliRequest(args).request,
    ...(persistArticleText === undefined ? {} : { persist_article_text: persistArticleText === "true" }),
  },
    policy_overrides: Object.fromEntries(Object.entries(overrides).filter(([, value]) => value !== undefined)) };
}

export async function preparePlannerWorkflow(root: string, environment: Record<string, string | undefined>) {
  const { request, policy_overrides: policyOverrides } = readWorkflowRequest(environment);
  const { BOUND_DIGEST_WORK } = WorkflowDigestWorkSchema.parse(environment);
  const dumpRawDocuments = environment.DUMP_RAW_DOCUMENT_CONTENTS === undefined ? undefined
    : parseRawDocumentDumpControl(environment.DUMP_RAW_DOCUMENT_CONTENTS);
  const { RUNNER_TEMP, GITHUB_OUTPUT, GITHUB_RUN_ID, GITHUB_RUN_ATTEMPT } = environment;
  if (!RUNNER_TEMP || !GITHUB_OUTPUT || !GITHUB_RUN_ID || !GITHUB_RUN_ATTEMPT) throw new Error("Workflow execution controls are missing");
  const job = readWorkflowJob(environment);
  const gitSha = CommitShaSchema.parse(environment.GITHUB_SHA);
  const directory = join(RUNNER_TEMP, "feed-ingest-plan");
  const inputs = await loadPlanInputs(root, undefined,
    await applyWorkflowSourcesFile(await readPlanSettings(root), root, environment));
  inputs.harvest = { ...inputs.harvest, config: resolveRunPolicy(inputs.harvest.config, policyOverrides) };
  if (BOUND_DIGEST_WORK === "true") {
    const { run } = z.object({ run: z.object({ safety_ceiling_per_run: PositiveCountSchema }) })
      .parse(await Bun.file(join(root, inputs.settings.inputs.extraction)).json());
    request.article_limit = Math.min(run.safety_ceiling_per_run,
      request.article_limit ?? inputs.harvest.config.curate_articles.article_limit);
  }
  const attempt = PositiveCountSchema.parse(Number(GITHUB_RUN_ATTEMPT));
  inputs.settings = ServiceSettingsSchema.parse({
    ...inputs.settings, enabled: true,
    ...(dumpRawDocuments === undefined ? {} : { dump_raw_document_contents: dumpRawDocuments }),
  });
  inputs.outputRoot = join(directory, "state");
  const captured = new Date();
  const date = captured.toISOString().slice(0, 10);
  const context = createRootContext();
  await mkdir(directory, { recursive: true });
  const { persist_article_text: _export, ...planningControls } = request;
  await writeFile(join(directory, "workflow-policy.json"), JSON.stringify(WorkflowPolicySchema.parse({
    config: inputs.harvest.config, request: { ...planningControls, ...policyOverrides }, history: inputs.clock_config.collect,
    parser_concurrency: inputs.settings.listener.parser_concurrency,
  })));
  const identity = { run_id: `${date}-${GITHUB_RUN_ID}`,
    attempt, git_sha: gitSha, job };
  const registryPath = join(root, inputs.settings.inputs.registrations);
  const registrations = await readMetadataRegistrations(registryPath);
  const startup = createPlannerStartup(inputs, {
    ...context, git_sha: identity.git_sha, run_number: GITHUB_RUN_ID,
    attempt, captured_at: captured.toISOString(),
  });
  return { root, directory, inputs, startup, request, identity, registrations,
    outputPath: GITHUB_OUTPUT, date };
}
