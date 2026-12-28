/** Run one Publisher command with Actions-owned controls; import only a confirmed published tip. */
import { mkdtemp, realpath } from "node:fs/promises";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { CommitShaSchema, createRootContext } from "@idhazh/common-contracts";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { z } from "zod";
import { materializePublishedInputs } from "../../../backend/digest-publication/src/materialize-published-inputs";
import { PublisherTaskError } from "./capture-publisher-failure";
import { DIGEST_PUBLISH_VERSION, PublishDigestRequestSchema } from "./declare-publisher-contracts";
import { prepareOptionalDigestCorpus } from "./prepare-optional-digest-corpus";
import { preparePublisherCorpus } from "./prepare-publisher-corpus";
import { loadDigestPublisherSettings, publisherCommandBudgetMs } from "./read-digest-publisher-settings";
import { resolvePublishedSiteStateInputs } from "./resolve-published-site-state-inputs";
import { resolvePublisherWorkspace } from "./resolve-publisher-workspace";
import { supervisePublisherTask } from "./supervise-publisher-task";

const positiveDecimal = z.string().regex(/^[1-9][0-9]*$/);
const positiveCount = positiveDecimal.transform(Number).pipe(z.int().positive());

async function runDigestPublisher(signal: AbortSignal) {
  const started_at = new Date().toISOString();
  const root = await realpath(process.cwd());
  const { request, workspace, current, writesAllowed, actions, revision, run_id, attempt, runner, corpusTrigger } = (() => {
    try {
      const { values } = parseArgs({ options: {
        source: { type: "string" }, mode: { type: "string" }, "source-run-id": { type: "string" },
        plan: { type: "string" }, work: { type: "string" },
        workspace: { type: "string" }, "dispatch-count": { type: "string" }, "permit-push": { type: "boolean" },
        runner: { type: "string" },
        "corpus-trigger": { type: "string" },
      } });
      const request = PublishDigestRequestSchema.parse({
        source: values.source, mode: values.mode,
        ...(values["source-run-id"] === undefined ? {} : { source_run_id: values["source-run-id"] }),
        ...(values.plan === undefined ? {} : { plan: JSON.parse(values.plan) }),
        ...(values.work === undefined ? {} : { work: JSON.parse(values.work) }),
      });
      const workspace = z.string().min(1).parse(values.workspace);
      const writesAllowed = values["permit-push"] === true;
      if (writesAllowed !== (request.mode === "publish") || process.env.GITHUB_JOB !== "assemble"
        || (request.source !== "current" && values["dispatch-count"] !== undefined)) {
        throw new PublisherTaskError("INPUT");
      }
      const current = request.source === "current" ? {
        selectionPath: `${workspace}/selection/selected-articles.json`,
        artifactRoot: `${workspace}/worker-artifacts`,
        dispatchCount: positiveCount.parse(values["dispatch-count"]),
      } : undefined;
      const actions = {
        serverUrl: z.string().min(1).parse(process.env.GITHUB_SERVER_URL),
        repository: z.string().min(1).parse(process.env.GITHUB_REPOSITORY),
      };
      let defaultBranch: string | undefined;
      if (request.source === "handoff") {
        defaultBranch = z.string().min(1).parse(process.env.DIGEST_DEFAULT_BRANCH);
        const ref = `refs/heads/${defaultBranch}`;
        if (process.env.GITHUB_EVENT_NAME !== "workflow_dispatch" || process.env.GITHUB_REF !== ref
          || process.env.GITHUB_WORKFLOW_REF !== `${actions.repository}/.github/workflows/digest-recovery.yml@${ref}`
          || values["corpus-trigger"] !== undefined) throw new PublisherTaskError("INPUT");
      }
      const revision = CommitShaSchema.parse(process.env.GITHUB_SHA);
      const run_id = positiveDecimal.parse(process.env.GITHUB_RUN_ID);
      const attempt = positiveCount.parse(process.env.GITHUB_RUN_ATTEMPT);
      const runner = z.string().min(1).parse(values.runner);
      return { request, workspace, current, writesAllowed,
        actions: { ...actions, ...(defaultBranch === undefined ? {} : { defaultBranch }) }, revision, run_id, attempt, runner,
        corpusTrigger: values["corpus-trigger"] };
    } catch (error) {
      throw new PublisherTaskError("INPUT", error);
    }
  })();
  const { settings, directory } = await (async () => {
    try {
      const privateWorkspace = await resolvePublisherWorkspace(root, workspace);
      const configured = await loadHonoSettings(root, "digest-publisher");
      const settings = await loadDigestPublisherSettings({
        repository: root, revision, listener: true,
        control: { deadline: performance.now() + configured.supervision.readiness_timeout_ms, signal },
      });
      const directory = relative(root, await mkdtemp(join(privateWorkspace, "attempt-"))).replaceAll("\\", "/");
      return { settings, directory };
    } catch (error) {
      signal.throwIfAborted();
      throw new PublisherTaskError("INPUT", error);
    }
  })();
  const server = settings.server;
  if (server === undefined) throw new PublisherTaskError("INPUT");
  const run = { run_id, attempt, started_at, context: createRootContext() };
  const appendCorpusPerformance = current === undefined || corpusTrigger === undefined ? undefined
    : await prepareOptionalDigestCorpus({ root, directory, revision, run, signal, allowWrites: writesAllowed },
      operation => preparePublisherCorpus({
        ...operation, root, workspace, revision, actions, run, date: process.env.ACCOUNTING_DAY ?? "",
        trigger: z.enum(["scheduled", "manual"]).parse(corpusTrigger), dispatchCount: current.dispatchCount,
        limits: settings.limits, signal,
        startupControl: { signal, deadline: performance.now() + server.supervision.readiness_timeout_ms },
      }));

  const reply = await supervisePublisherTask({
    root, signal, settings, request,
    startup: {
      group: "digest-publisher", server, directory, workspace, revision, job: "assemble", writesAllowed, runner,
      run,
      ...(current === undefined ? {} : { current }),
      actions,
    },
  }).finally(() => appendCorpusPerformance?.());
  process.stdout.write(`${JSON.stringify(reply)}\n`);
  if (reply.status === "refused") {
    process.exitCode = 2;
    return;
  }
  if (reply.observed_tip === null) return;
  try {
    const stateInputs = await resolvePublishedSiteStateInputs({
      repository: root, observedTip: reply.observed_tip, scratchParent: join(root, directory), limits: settings.limits,
      control: { deadline: performance.now() + publisherCommandBudgetMs(settings), signal },
    });
    signal.throwIfAborted();
    await materializePublishedInputs({ repositoryRoot: root, observedTip: reply.observed_tip, stateInputs });
  } catch (error) {
    throw new PublisherTaskError("PUBLISHED_INPUTS_IMPORT_FAILED", error);
  }
}

if (import.meta.main) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  try {
    await runDigestPublisher(controller.signal);
  } catch (error) {
    const code = error instanceof PublisherTaskError ? error.code
      : controller.signal.aborted && error === controller.signal.reason ? "CANCELLED" : "PUBLISHER_TASK_FAILED";
    if (code === "INPUT" || code === "CANCELLED") {
      process.stdout.write(`${JSON.stringify({ version: DIGEST_PUBLISH_VERSION, status: "refused", code })}\n`);
    } else {
      writeEventLine({ code });
    }
    process.exitCode = 2;
  } finally {
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
