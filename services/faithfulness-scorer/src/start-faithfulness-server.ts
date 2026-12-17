/** How is the standalone faithfulness evaluator started directly on its configured listener? */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, realpath, rename, rm, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { apiOrigin, loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { createFaithfulnessApp } from "./create-faithfulness-app";
import { AssetReceipt, EVALUATE_VERSION, GROUP } from "./declare-faithfulness-api";
import { FaithfulnessEvaluatorBindingSchema } from "./declare-faithfulness-evaluation";
import type { FaithfulnessEvaluatorBinding } from "./declare-faithfulness-evaluation";
import { loadFaithfulnessModel } from "./load-faithfulness-model";
import {
  DEFAULT_FAITHFULNESS_SETTINGS_PATH,
  loadFaithfulnessSettings,
} from "./load-faithfulness-settings";
import { readFaithfulnessAsset } from "./read-faithfulness-assets";
import { resolveFaithfulnessModelIdentity } from "./resolve-faithfulness-model";
import { writeFaithfulnessEvent } from "./write-faithfulness-event";

const DEFAULT_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const DEFAULT_ASSETS_PATH = "backend/var/faithfulness-scorer/verified-assets.json";
const DEFAULT_BINDING_PATH = "backend/var/faithfulness-scorer/evaluator-binding.json";

function resolveInsideRoot(root: string, candidate: string): string {
  const target = resolve(root, candidate);
  const rel = relative(root, target);
  if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    throw new Error("Standalone faithfulness paths must remain inside the repository root");
  }
  return target;
}

async function writePrivateBindingAtomic(destination: string, content: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  const tempPath = `${destination}.tmp-${randomUUID()}`;
  try {
    await writeFile(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    await rename(tempPath, destination);
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
}

export interface StandaloneFaithfulnessServer {
  readonly origin: string;
  readonly binding: FaithfulnessEvaluatorBinding;
  readonly bindingPath: string | null;
  stop(force?: boolean): Promise<void>;
}

export async function startStandaloneFaithfulnessServer(options?: {
  root?: string;
  settingsPath?: string;
  assetsPath?: string;
  bindingPath?: string | null;
  portOverride?: number;
}): Promise<StandaloneFaithfulnessServer> {
  const root = await realpath(resolve(options?.root ?? DEFAULT_ROOT));
  const settingsPath = options?.settingsPath ?? DEFAULT_FAITHFULNESS_SETTINGS_PATH;
  const assetsPath = options?.assetsPath ?? DEFAULT_ASSETS_PATH;
  const [configuredServer, settings, rawAssets] = await Promise.all([
    loadHonoSettings(root, GROUP),
    loadFaithfulnessSettings(root, settingsPath),
    Bun.file(resolveInsideRoot(root, assetsPath)).json(),
  ]);
  const serverSettings = options?.portOverride === undefined
    ? configuredServer
    : { ...configuredServer, port: options.portOverride };
  const assets = AssetReceipt.parse(rawAssets);
  const modelIdentity = resolveFaithfulnessModelIdentity(settings, assets);
  const [graph, tokenizer] = await Promise.all([
    readFaithfulnessAsset(root, assets.graph, assets.graph_sha256),
    readFaithfulnessAsset(root, assets.tokenizer, assets.tokenizer_sha256),
  ]);
  const model = await loadFaithfulnessModel(graph, tokenizer, assets.execution.threads);
  const serviceInstanceId = randomUUID();
  const lease = randomBytes(32).toString("hex");
  const context = createRootContext();
  const mergedSettings = {
    ...settings,
    execution: {
      ...settings.execution,
      threads: assets.execution.threads,
      max_request_bytes: assets.execution.max_request_bytes,
      request_timeout_ms: assets.execution.request_timeout_ms,
    },
  };

  let boundHost = new URL(
    apiOrigin({ hostname: serverSettings.hostname, port: serverSettings.port || 1 }),
  ).host;
  let server: Awaited<ReturnType<typeof serveApiApp>>;
  try {
    const provisionalIdentity = ApiReadySchema.parse({
      event: "typescript_api_ready",
      nonce: serviceInstanceId,
      pid: process.pid,
      port: serverSettings.port || 1,
      group: GROUP,
      modules: enabledModules(GROUP),
      enabled: true,
    });
    server = await serveApiApp(serverSettings, createApiApp({
      identity: provisionalIdentity,
      create: () => createFaithfulnessApp({
        model,
        lease,
        host: () => boundHost,
        context,
        settings: mergedSettings,
        modelIdentity,
        serviceInstanceId,
        pid: process.pid,
      }),
    }));
    boundHost = new URL(apiOrigin({ hostname: serverSettings.hostname, port: server.port! })).host;
  } catch (error) {
    await model.close().catch(() => {});
    throw error;
  }

  const origin = apiOrigin({ hostname: serverSettings.hostname, port: server.port! });
  const binding = FaithfulnessEvaluatorBindingSchema.parse({
    version: EVALUATE_VERSION,
    origin,
    service_instance_id: serviceInstanceId,
    pid: process.pid,
    lease,
    model: modelIdentity,
    request_timeout_ms: assets.execution.request_timeout_ms,
    max_request_bytes: assets.execution.max_request_bytes,
  });

  const bindingTarget = options?.bindingPath === null
    ? null
    : resolveInsideRoot(root, options?.bindingPath ?? DEFAULT_BINDING_PATH);
  if (bindingTarget !== null) {
    try {
      await writePrivateBindingAtomic(bindingTarget, `${JSON.stringify(binding, null, 2)}\n`);
    } catch (error) {
      await server.stop(true).catch(() => {});
      throw error;
    }
  }

  writeFaithfulnessEvent(
    "faithfulness-scorer.lifecycle",
    context,
    { outcome: "ready" },
    EVALUATE_VERSION,
  );

  let stopPromise: Promise<void> | undefined;
  return {
    origin,
    binding,
    bindingPath: bindingTarget === null ? null : relative(root, bindingTarget).replaceAll("\\", "/"),
    stop(force = false) {
      return stopPromise ??= (async () => {
        try {
          if (bindingTarget !== null) await unlink(bindingTarget).catch(() => {});
          await server.stop(force);
        } finally {
          writeFaithfulnessEvent(
            "faithfulness-scorer.lifecycle",
            context,
            { outcome: "stopped" },
            EVALUATE_VERSION,
          );
        }
      })();
    },
  };
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      args: Bun.argv.slice(2),
      options: {
        root: { type: "string" },
        settings: { type: "string" },
        assets: { type: "string" },
        "binding-file": { type: "string" },
      },
      strict: true,
    });
    const running = await startStandaloneFaithfulnessServer({
      root: values.root,
      settingsPath: values.settings,
      assetsPath: values.assets,
      bindingPath: values["binding-file"],
    });
    const shutdown = () => {
      void running.stop().finally(() => process.exit(0));
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  } catch {
    writeFaithfulnessEvent(
      "faithfulness-scorer.lifecycle",
      createRootContext(),
      { outcome: "failed", code: "FAITHFULNESS_FAILED" },
      EVALUATE_VERSION,
    );
    process.exitCode = 1;
  }
}
