/** Resolve an explicit Plan for Work, or seal this Work attempt's terminal index. */
import { appendFile, mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  DIGEST_SELECTION_FILE, DigestArtifactReferenceSchema, SELECTION_EVIDENCE_FILE, WORK_EVIDENCE_FILE,
} from "@idhazh/common-contracts/schemas/digest-stage-evidence";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { PublisherBaseGit } from "../../digest-publisher/src/publisher-base-git";
import { readDigestActionsArtifacts } from "../../digest-publisher/src/read-digest-actions-artifacts";
import { digestStageArtifactName } from "../../digest-publisher/src/read-digest-handoff-actions";
import { readDigestIntakeSettings } from "../../digest-publisher/src/read-digest-intake-settings";
import { loadDigestPublisherSettings, publisherCommandBudgetMs } from "../../digest-publisher/src/read-digest-publisher-settings";
import { createDigestHandoffReader } from "../../digest-publisher/src/resolve-digest-artifact-inputs";
import { verifyActionsRepository } from "../../digest-publisher/src/verify-actions-repository";
import { WorkActionsSchema } from "./read-workflow-digest-shard";
import { requireObservedDigestPlan } from "../src/admit-digest-serving";
import { writeDigestWorkIndex } from "../src/write-digest-work-index";

const Phase = z.enum(["resolve-plan", "work", "seal-work"]);

async function run(phase: z.infer<typeof Phase>, stopping: AbortSignal) {
  const env = process.env;
  const root = await realpath(process.cwd());
  const temp = await realpath(z.string().min(1).parse(env.RUNNER_TEMP));
  const repository = z.string().min(1).parse(env.GITHUB_REPOSITORY);
  const defaultBranch = z.string().min(1).parse(env.DIGEST_DEFAULT_BRANCH);
  const ref = `refs/heads/${defaultBranch}`;
  if (env.GITHUB_EVENT_NAME !== "workflow_dispatch" || env.GITHUB_REF !== ref || env.GITHUB_JOB !== phase
    || env.GITHUB_WORKFLOW_REF !== `${repository}/.github/workflows/digest-work.yml@${ref}`) {
    throw new Error("This command requires the independent Work workflow on the default branch");
  }
  const output = z.string().min(1).parse(env.GITHUB_OUTPUT);
  const execution = WorkActionsSchema.parse(env);
  const revision = execution.GITHUB_SHA;
  const work = { run_id: execution.GITHUB_RUN_ID, attempt: execution.GITHUB_RUN_ATTEMPT, revision };
  const planRef = DigestArtifactReferenceSchema.parse(JSON.parse(z.string().parse(env.WORK_PLAN_REFERENCE)));
  if (planRef.run_id === work.run_id) throw new Error("Work must select an independent Plan execution");
  const server = await loadHonoSettings(root, "digest-publisher");
  const settings = await loadDigestPublisherSettings({
    repository: root, revision, control: { deadline: performance.now() + server.supervision.readiness_timeout_ms, signal: stopping },
  });
  const budget = publisherCommandBudgetMs(settings);
  const signal = AbortSignal.any([stopping, AbortSignal.timeout(budget)]);
  const control = { deadline: performance.now() + budget, signal };
  const git = await PublisherBaseGit.fromCheckedOutCommit(root, revision, control, settings.limits);
  const trusted = verifyActionsRepository({
    origin: await git.readVerifiedOrigin(), repository, serverUrl: z.string().url().parse(env.GITHUB_SERVER_URL),
  });
  const { retained: limits } = await readDigestIntakeSettings({ repository: root, revision, control, limits: settings.limits });
  const actions = readDigestActionsArtifacts({ ...trusted, limits, signal, sourceRunId: planRef.run_id });
  const binding = { actions, repository: trusted.repository, defaultBranch };
  const plan = await createDigestHandoffReader({ ...binding, limits, signal }).readPlan(planRef);
  if (phase === "seal-work") {
    const index = await writeDigestWorkIndex({
      ...binding, work, plan: { ...plan, assignedShards: new Set(plan.selection.articles.map(article => article.worker_assignment)) },
    });
    const path = join(temp, WORK_EVIDENCE_FILE);
    await writeFile(path, JSON.stringify(index), { flag: "wx", mode: 0o600, signal });
    await appendFile(output, `index_path=${path}\nartifact_name=${digestStageArtifactName("work", work)}\n`);
    process.stdout.write(`${recordEventLine({ event: "digest_work_index_sealed", writer: index.writer, context: index.trace })}\n`);
    return;
  }
  const { date, dispatch_count: count, controls } = requireObservedDigestPlan(plan.seal);
  const matrix = JSON.stringify({ include: Array.from({ length: count }, (_, worker_assignment) => ({ worker_assignment })) });
  if (phase === "work") {
    const slot = join(temp, "digest-selection");
    await mkdir(slot, { mode: 0o700 });
    await writeFile(join(slot, DIGEST_SELECTION_FILE), plan.bytes, { flag: "wx", mode: 0o600, signal });
    await writeFile(join(slot, SELECTION_EVIDENCE_FILE), JSON.stringify(plan.seal), { flag: "wx", mode: 0o600, signal });
  }
  await appendFile(output, [
    `date=${date}`, `dispatch_count=${count}`, `matrix=${matrix}`, `has_items=${plan.selection.articles.length > 0}`,
    `shard_timeout_minutes=${controls.shard_timeout_minutes}`, `faithfulness=${controls.faithfulness}`,
    `llama_cpp_release=${JSON.stringify(controls.llama_cpp_release)}`,
    `model_observation=${JSON.stringify(controls.model_observation)}`, "",
  ].join("\n"));
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    if (Bun.argv.length !== 3) throw new Error("Expected one independent Work phase");
    await run(Phase.parse(Bun.argv[2]), controller.signal);
  }
  finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
