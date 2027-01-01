/** Run the manual vector repair without starting the digest Publisher listener. */
import { mkdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { CommitShaSchema, createRootContext } from "@idhazh/common-contracts";
import { recordEventLine } from "@idhazh/common-contracts/write-event-line";
import { writeLogLine } from "@idhazh/common-contracts/write-log-line";
import { SafePersistDataCommitterSchema } from "@idhazh/data-delivery";
import { ServerRunSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { readBackfillDates, repairDigestSearchDay } from "../../../backend/digest-publication/src/repair-digest-search-day";
import { materializePublishedInputs } from "../../../backend/digest-publication/src/materialize-published-inputs";
import { SEARCH_GROUP } from "../../text-encoder/src/declare-search-contracts";
import { superviseSearchEncoder } from "../../text-encoder/src/supervise-search-encoder";
import { checkBuiltSite } from "../../../tools/check-publication/src/check-built-site";
import { checkBackfillDays, deliverDigestBackfill } from "./deliver-digest-backfill";
import { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { loadDigestPublisherSettings } from "./read-digest-publisher-settings";
import { resolvePublishedSiteStateInputs } from "./resolve-published-site-state-inputs";
import { draftBackfillWrites, readBackfillDays, stageBackfillBuildInputs, stageBackfillWrites } from "./stage-digest-backfill";

const CANARY_CONFIGS = [
  "config/judges/model-guardrails/alarm-canaries.json",
  "config/judges/model-guardrails/model-selection-canaries.json",
];

async function buildSite(repository: string, signal: AbortSignal, publicRoot?: string) {
  const env = { ...process.env };
  delete env.STATE_ROOT;
  delete env.DIGEST_ROOT;
  if (publicRoot !== undefined) env.DIGEST_ROOT = join(publicRoot, "digest");
  const child = Bun.spawn([process.platform === "win32" ? "npm.cmd" : "npm", "run", "build"], {
    cwd: join(repository, "frontend"),
    env, stdout: "inherit", stderr: "inherit", signal,
  });
  const code = await child.exited;
  signal.throwIfAborted();
  if (code !== 0) throw new Error(`Backfill site build failed with exit code ${code}`);
}

async function runDigestBackfill(signal: AbortSignal) {
  const { values } = parseArgs({ options: {
    day: { type: "string", multiple: true }, commit: { type: "boolean" },
  } });
  const started = new Date().toISOString();
  const today = started.slice(0, 10);
  const dates = readBackfillDates(values.day ?? [], today);
  const revision = CommitShaSchema.parse(process.env.GITHUB_SHA);
  const repository = await realpath(process.cwd());
  const server = await loadHonoSettings(repository, SEARCH_GROUP);
  const settings = await loadDigestPublisherSettings({
    repository, revision, control: { deadline: performance.now() + server.supervision.readiness_timeout_ms, signal },
  });
  const budgetSeconds = settings.retry.deadline_seconds.backfill ?? settings.retry.deadline_seconds.default;
  if (budgetSeconds === undefined) throw new Error("Backfill publication deadline is not configured");
  const budgetMs = budgetSeconds * 1000;
  const control = () => ({ deadline: performance.now() + budgetMs, signal });
  const scratchParent = join(repository, "backend", "var", "publication");
  await mkdir(scratchParent, { recursive: true });
  const checkout = () => PublisherBaseSnapshot.fromCheckedOutCommit({
    repository, expectedCommit: revision, scratchParent, control: control(), limits: settings.limits,
  });

  const execution = await checkout();
  try {
    const declarations = await execution.materializeNamed(CANARY_CONFIGS);
    if (!CANARY_CONFIGS.every(path => declarations.get(path))) {
      throw new Error("Verified backfill revision has no canary configuration");
    }
    const configRoot = join(execution.inputRoot, "config");
    const days = await readBackfillDays(execution, dates);
    const run = ServerRunSchema.parse({
      run_id: process.env.GITHUB_RUN_ID ?? "local", attempt: Number(process.env.GITHUB_RUN_ATTEMPT ?? "1"),
      started_at: started, context: createRootContext(),
    });
    const { repairs, modelId } = await superviseSearchEncoder({
      root: repository, server, run, signal,
      async request(binding, ownedSignal) {
        const repairs: typeof days = [];
        for (const day of days) {
          const repaired = await repairDigestSearchDay({
            root: repository, day, today, binding, operation: run.context, signal: ownedSignal,
          });
          if (repaired !== null) repairs.push(repaired);
          process.stdout.write(`${recordEventLine({
            event: "vector-backfill.day", date: day.date,
            status: repaired !== null ? "repaired" : day.date === today ? "open" : "complete",
            items: day.items.length, vectors_before: Object.keys(day.embeddings?.vectors ?? {}).length,
            vectors_after: Object.keys((repaired ?? day).embeddings?.vectors ?? {}).length,
          })}\n`);
        }
        return { repairs, modelId: binding.encoder.model_id };
      },
    });

    const candidateSnapshot = await checkout();
    const draft = await (async () => {
      try {
        const draft = await draftBackfillWrites(candidateSnapshot, repairs, modelId);
        const candidate = await stageBackfillWrites({ snapshot: candidateSnapshot, dates, draft, signal });
        await checkBackfillDays({
          repository, configRoot, publicRoot: candidate.publicRoot, dates, maxFileBytes: settings.limits.maxFileBytes,
          control: control(),
        });
        await stageBackfillBuildInputs(candidateSnapshot, candidate, signal);
        await buildSite(repository, signal, candidate.publicRoot);
        await checkBuiltSite(repository);
        return draft;
      } finally {
        await candidateSnapshot.dispose();
      }
    })();
    if (!values.commit) return;

    const committer = SafePersistDataCommitterSchema.parse(JSON.parse(
      await readFile(join(repository, "config", "data-delivery.json"), "utf8"),
    ));
    const result = await deliverDigestBackfill({
      repository, configRoot, scratchParent, dates, draft, committer, retry: settings.retry, limits: settings.limits,
      budgetMs, signal,
    });
    process.stdout.write(`${recordEventLine({ event: "vector-backfill.delivery", ...result })}\n`);
    const stateInputs = await resolvePublishedSiteStateInputs({
      repository, observedTip: result.observed_tip, scratchParent, control: control(), limits: settings.limits,
    });
    await materializePublishedInputs({ repositoryRoot: repository, observedTip: result.observed_tip, stateInputs });
    await buildSite(repository, signal);
  } finally {
    await execution.dispose();
  }
}

if (import.meta.main) {
  const controller = new AbortController();
  const interrupt = () => controller.abort(new Error("Vector backfill cancelled"));
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    await runDigestBackfill(controller.signal);
  } catch (error) {
    writeLogLine(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}
