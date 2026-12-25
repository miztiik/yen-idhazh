/** Serve one startup-verified cluster listener until its owner closes stdin. */
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { createClusterApp } from "./create-cluster-app";
import { LoopbackOriginSchema } from "./declare-cluster-contracts";
import { emitClusterEvent } from "./emit-cluster-event";
import { identifyClusterRecipe, loadClusterRecipe, loadClusterSettings } from "./load-cluster-settings";
import { readEncoderBinding, verifyClusterEncoder } from "./read-cluster-encoder";
import { resolveOwnedConfigDir } from "./resolve-owned-config-dir";

async function serveClusterApi() {
  const operation = createRootContext();
  const lifetime = new AbortController();
  const leave = () => lifetime.abort();
  process.stdin.once("end", leave);
  process.stdin.once("error", leave);
  process.stdin.resume();
  process.on("SIGINT", leave);
  process.on("SIGTERM", leave);
  let stop: (() => Promise<void>) | undefined;
  try {
    const { values, positionals } = parseArgs({
      args: Bun.argv.slice(2), strict: true,
      options: {
        root: { type: "string" },
        settings: { type: "string" },
        "encoder-binding": { type: "string" },
        "top-stories-origin": { type: "string" },
        "config-dir": { type: "string" },
      },
    });
    if (positionals.length !== 0 || !values.root || !values.settings || !values["encoder-binding"]) {
      throw new Error("Cluster startup requires private config arguments");
    }
    const lease = process.env.CLUSTER_STORIES_LEASE;
    delete process.env.CLUSTER_STORIES_LEASE;
    if (lease === undefined) throw new Error("Cluster startup requires a lease");
    const settings = await loadClusterSettings(values.settings);
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(settings.startup_timeout_ms)]);
    const recipe = await loadClusterRecipe(values.root, settings);
    const binding = await readEncoderBinding(values.root, recipe.encoder_preset_file, values["encoder-binding"]);
    const topStoriesOrigin = values["top-stories-origin"] === undefined
      ? undefined
      : LoopbackOriginSchema.parse(values["top-stories-origin"]);
    emitClusterEvent(operation, { phase: "started" }, true);
    const encoder = await verifyClusterEncoder(values.root, binding, signal);
    signal.throwIfAborted();
    const identity = { recipe_sha256: identifyClusterRecipe(recipe), encoder: binding.encoder };
    const realRoot = await realpath(values.root);
    const configDir = values["config-dir"] === undefined
      ? undefined : await resolveOwnedConfigDir(realRoot, values["config-dir"]);
    const cacheDir = resolve(realRoot, "backend/var/cluster-stories/vector-cache");
    const app = createClusterApp({
      settings, recipe, identity, encoder, lease, context: operation,
      cacheDir, root: realRoot, configDir, topStoriesOrigin,
    });
    const { host, port } = settings.host.listener;
    // Idle timeout 0: a clustering request answers once its own deadline passes.
    const server = await serveApiApp({ hostname: host, port, idle_timeout_seconds: 0 }, createApiApp({
      name: "cluster-stories",
      create: () => ({
        // The streaming application limit emits the dated JSON refusal, not Bun's bare 413.
        maxRequestBodyBytes: Number.MAX_SAFE_INTEGER,
        idleTimeoutMode: "bounded",
        fetch: app.fetch,
        close: app.close,
      }),
    }));
    stop = async () => {
      await server.stop();
      emitClusterEvent(operation, { phase: "stopped" }, true);
    };
    await new Promise<void>(resolve => {
      if (lifetime.signal.aborted) resolve();
      else lifetime.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    await stop();
  } catch {
    emitClusterEvent(operation, { phase: "failed", code: stop === undefined ? "STARTUP_FAILED" : "SHUTDOWN_FAILED" }, true);
    process.exitCode = 1;
  } finally {
    process.stdin.off("end", leave);
    process.stdin.off("error", leave);
    process.stdin.pause();
    process.off("SIGINT", leave);
    process.off("SIGTERM", leave);
  }
}

if (import.meta.main) await serveClusterApi();
