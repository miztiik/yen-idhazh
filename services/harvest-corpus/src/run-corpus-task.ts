/** Execute one trusted startup packet through the supervised native corpus API and retain its seal. */
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { writeTraceContext } from "@idhazh/common-contracts";
import { PushRetrySchema } from "@idhazh/data-delivery";
import { writeEventLine } from "@idhazh/common-contracts/write-event-line";
import { superviseApiTask } from "@idhazh/serve-pipeline-apis/supervisor";
import { readApiReadiness } from "@idhazh/serve-pipeline-apis/readiness";
import { ApiReadySchema } from "@idhazh/serve-pipeline-apis/startup";
import { createServerEvidenceSchema } from "@idhazh/serve-pipeline-apis/evidence";
import { CORPUS_JOB, CORPUS_PUSH_RETRY_PATH, CorpusSealSchema, CorpusStartupSchema, HarvestCorpusRequestSchema } from "./declare-corpus-contracts";
import type { CorpusSeal, CorpusStartup } from "./declare-corpus-contracts";
import { CorpusSettingsSchema, loadCorpusSettings } from "./load-corpus-settings";
import { CORPUS_HEALTH_PATH, CORPUS_LEASE_HEADER, PREPARE_CORPUS_UPDATE_PATH, PUBLISH_CORPUS_PATH } from "./create-corpus-app";
import { createWorkflowStartup } from "./create-workflow-startup";
import { createImportStartup } from "./create-import-startup";
import { readCorpusDiagnostic } from "./create-corpus-event";
import { captureCorpusFailure } from "./capture-corpus-failure";
import { resolveCorpusPaths, resolvePrivatePath } from "./write-corpus-parts";
import { readBoundedFile } from "./read-corpus-snapshot";
import { readOperatorCommand } from "@idhazh/serve-pipeline-apis/operator-command";
import { CORPUS_PUBLICATION_EVIDENCE } from "./publish-corpus-operation";

export async function runCorpusTask(input: {
  root: string; startup: CorpusStartup; maxItems?: number; force?: boolean;
  signal?: AbortSignal;
  measurePrepare?: (execute: () => Promise<CorpusSeal>) => Promise<CorpusSeal>;
}): Promise<CorpusSeal> {
  const startup = CorpusStartupSchema.parse(input.startup);
  const paths = await resolveCorpusPaths(input.root, startup.harvest, startup.directory);
  const settings = await loadCorpusSettings(await resolvePrivatePath(
    input.root, startup.config_path ?? "config/corpus-harvester/harvest-corpus.json",
  ));
  if (startup.logging !== undefined) settings.logging.level = startup.logging.level;
  const publication = startup.publication;
  let timeout = settings.operation_timeout_ms + settings.body_read_timeout_ms;
  if (publication !== undefined) {
    const retry = PushRetrySchema.parse(await Bun.file(join(input.root, CORPUS_PUSH_RETRY_PATH)).json());
    timeout += (
      (retry.deadline_seconds[CORPUS_JOB] ?? retry.deadline_seconds.default!) + retry.minimum_confirm_seconds
    ) * 1000;
  }
  const failure = captureCorpusFailure();
  const cancellation = new AbortController();
  const interrupt = () => cancellation.abort();
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  try {
    return await superviseApiTask({
      root: input.root, startup, signal: input.signal === undefined ? cancellation.signal
        : AbortSignal.any([cancellation.signal, input.signal]), kind: "TYPESCRIPT_API", failure,
      serverEntry: fileURLToPath(new URL("./serve-corpus-api.ts", import.meta.url)),
      supervision: startup.server.supervision, maxControlBytes: settings.max_request_bytes,
      evidenceSchema: createServerEvidenceSchema(z.never()), decodeDiagnostic: readCorpusDiagnostic,
      ready: async (message, pid, signal) => {
        const expected = ApiReadySchema.parse({
          event: "typescript_api_ready", nonce: startup.nonce, pid, port: startup.server.port,
          group: "corpus", modules: ["corpus"], enabled: true,
        });
        const ready = await readApiReadiness({
          message, signal, kind: "TYPESCRIPT_API", failure, expected,
          server: startup.server, context: startup.run.context,
        });
        const health = await fetch(new URL(CORPUS_HEALTH_PATH, ready.origin), { signal, redirect: "error" });
        const parsed = z.object({
          status: z.literal("ok"), work_accepted: z.literal(false), limits: CorpusSettingsSchema,
        }).safeParse(await health.json());
        if (health.status !== 200 || !parsed.success || JSON.stringify(parsed.data.limits) !== JSON.stringify(settings)) {
          throw failure.create("CORPUS_HEALTH_FAILED", "");
        }
        return ready;
      },
      request: (origin, signal) => {
        signal.throwIfAborted();
        const body = JSON.stringify(HarvestCorpusRequestSchema.parse({ max_items: input.maxItems, force_add: input.force }));
        const execute = async () => {
          const requestSignal = AbortSignal.any([
            signal, AbortSignal.timeout(timeout),
          ]);
          const resultLimit = Math.max(settings.max_snapshot_bytes, settings.logging.max_event_bytes);
          let raw: unknown;
          try {
            const response = await fetch(new URL(publication === undefined ? PREPARE_CORPUS_UPDATE_PATH : PUBLISH_CORPUS_PATH, origin), {
              method: "POST", redirect: "error", signal: requestSignal,
              headers: { "Content-Type": "application/json", ...writeTraceContext(startup.run.context),
                ...(publication === undefined ? {} : { [CORPUS_LEASE_HEADER]: publication.lease }) },
              body,
            });
            raw = await readOperatorCommand(new Request(origin, {
              method: "POST", headers: response.headers, body: response.body,
            }), resultLimit, {
              ms: settings.body_read_timeout_ms,
              onCleanupError: () => { throw failure.create("CORPUS_RESPONSE_CLEANUP_FAILED", ""); },
            });
          } catch {
            // An ambiguous call is reconciled from terminal evidence, never submitted again.
            try {
              raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(
                await readBoundedFile(join(paths.scratch, publication === undefined ? "seal.json" : CORPUS_PUBLICATION_EVIDENCE),
                  resultLimit, signal, "snapshot_limit"),
              ));
            } catch (error) {
              requestSignal.throwIfAborted();
              throw error;
            }
          }
          const seal = CorpusSealSchema.parse(raw);
          if (seal.observation.run_id !== startup.harvest.run_id || seal.observation.attempt !== startup.harvest.attempt
            || seal.observation.git_sha !== startup.harvest.git_sha || seal.observation.digest_date !== startup.harvest.digest_date
            || seal.observation.trigger !== startup.harvest.trigger) throw failure.create("CORPUS_RESULT_IDENTITY", "");
          return seal;
        };
        return input.measurePrepare === undefined ? execute() : input.measurePrepare(execute);
      },
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", interrupt);
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      args: Bun.argv.slice(2),
      options: {
        startup: { type: "string" }, selection: { type: "string" }, "import-file": { type: "string" },
        "permit-push": { type: "boolean" },
        "max-items": { type: "string" }, "force-add": { type: "boolean" },
        "log-level": { type: "string" }, quiet: { type: "boolean", default: false },
      },
    });
    if ([values.startup, values.selection, values["import-file"]].filter(value => value !== undefined).length !== 1) {
      throw new Error("Specify one trusted startup, workflow selection or operator import file");
    }
    const startup = values.selection !== undefined ? await createWorkflowStartup(process.cwd(), values.selection)
      : values["import-file"] !== undefined
        ? await createImportStartup(process.cwd(), values["import-file"], values["permit-push"] === true) : await (async () => {
        const path = await resolvePrivatePath(process.cwd(), values.startup!);
        const settings = await loadCorpusSettings();
        return CorpusStartupSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(
          await readBoundedFile(path, settings.max_request_bytes, new AbortController().signal, "snapshot_limit"),
        )));
      })();
    if ((startup.publication !== undefined) !== Boolean(values["permit-push"])) {
      throw new Error("A corpus publication requires explicit write permission");
    }
    if (values["log-level"] !== undefined || values.quiet) {
      // Startup selects a committed settings file; logging overrides are applied by the listener below.
      startup.logging = {
        level: values.quiet ? "ERROR" : z.enum(["DEBUG", "INFO", "WARNING", "ERROR"]).parse(values["log-level"]),
      };
    }
    const seal = await runCorpusTask({
      root: process.cwd(), startup, ...(values["max-items"] === undefined ? {} : { maxItems: Number(values["max-items"]) }),
      ...(values["force-add"] === undefined ? {} : { force: values["force-add"] }),
    });
    process.stdout.write(`${JSON.stringify(seal)}\n`);
    process.exitCode = seal.observation.status === "failed" ? 2 : 0;
  } catch {
    writeEventLine({ code: "CORPUS_TASK_FAILED" });
    process.exitCode = 2;
  }
}
