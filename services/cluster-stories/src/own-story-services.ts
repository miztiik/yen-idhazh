/** How does one job start, verify, and reap its owned encoder, Top stories, and cluster listeners? */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, unlink, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import type { ApiReady } from "@idhazh/serve-pipeline-apis/startup";
import { z } from "zod";
import type { EncoderBinding } from "./declare-encoder-client-contracts";
import {
  ClusterStoriesResult, Health, PreparedStoryDay, RecordStoryClustersResult,
  Refusal, StoryServicesBinding,
} from "./declare-cluster-contracts";
import type {
  AssembleStoryDayRequest, ClusterStoriesRequest, Recipe, RecipeIdentity,
  RecordStoryClustersRequest, Settings,
} from "./declare-cluster-contracts";
import {
  ASSEMBLE_STORY_DAY_PATH, ASSEMBLE_STORY_DAY_VERSION, CLUSTER_PATH,
  HEALTH_PATH, LEASE_HEADER, RECORD_STORY_CLUSTERS_PATH, SCHEMA_PATH,
} from "./declare-cluster-paths";
import { compareIdentities } from "./declare-cluster-identity";
import {
  identifyClusterRecipe, loadClusterRecipe, loadClusterSettings,
  resolveClusterConfig, SETTINGS_FILE,
} from "./load-cluster-settings";
import { readEncoderBinding, verifyClusterEncoder } from "./read-cluster-encoder";
import { formatLoopbackOrigin, readCommittedTopStoriesOrigin } from "./request-top-stories";
import { observeStoryOperations } from "./observe-story-operations";
import type { StoryPerformance } from "./observe-story-operations";
import { resolveOwnedConfigDir } from "./resolve-owned-config-dir";

export class ClusterServiceOwnershipError extends Error {}

type RunEncoderTaskFn = (
  options: {
    root?: string;
    settings?: string;
    preset?: string;
    assets?: string;
    "recording-context"?: string;
    help: boolean;
    command: string[];
    signal?: AbortSignal;
  },
  execute: (binding: EncoderBinding, directory: string, signal: AbortSignal) => Promise<number>,
) => Promise<number>;

type SuperviseTopStoriesFn = <T>(input: {
  root: string;
  startup: {
    group: "top-stories";
    nonce: string;
    server: Awaited<ReturnType<typeof loadHonoSettings>>;
    directory: string;
    run: {
      run_id: string;
      attempt: number;
      started_at: string;
      context: ReturnType<typeof createRootContext>;
    };
  };
  signal?: AbortSignal;
  observeSelection?: ReturnType<typeof observeStoryOperations>["recordSelection"];
  request: (origin: string, signal: AbortSignal, identity: ApiReady) => Promise<T>;
}) => Promise<T>;

const EncoderTaskModuleSchema = z.object({
  runTextEncoderTask: z.custom<RunEncoderTaskFn>(value => typeof value === "function"),
});

const TopStoriesModuleSchema = z.object({
  superviseTopStoriesTask: z.custom<SuperviseTopStoriesFn>(value => typeof value === "function"),
});

const ALLOWED_CLIENT_PATHS = new Set([
  ASSEMBLE_STORY_DAY_PATH,
  RECORD_STORY_CLUSTERS_PATH,
  CLUSTER_PATH,
  HEALTH_PATH,
  SCHEMA_PATH,
]);

async function beforeDeadline<T>(work: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new ClusterServiceOwnershipError(message)), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function readBoundedBytes(
  response: Response,
  maxBytes: number,
  label: string,
): Promise<Uint8Array> {
  if (response.status >= 300 && response.status < 400) {
    throw new ClusterServiceOwnershipError(`${label} redirects are forbidden`);
  }
  if (
    response.headers.get("cache-control") !== "no-store"
    || (response.headers.get("content-encoding") ?? "identity") !== "identity"
  ) {
    throw new ClusterServiceOwnershipError(`${label} response transport was refused`);
  }
  if (response.body === null) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.byteLength;
    if (total > maxBytes) {
      throw new ClusterServiceOwnershipError(`${label} response exceeds its bound`);
    }
    chunks.push(chunk);
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

export type OwnedClusterListener = {
  origin: string;
  pid: number;
  lease: string;
  settings: Settings;
  recipe: Recipe;
  expected: RecipeIdentity;
  configDir: string | null;
  read: (path: string, body?: unknown, timeoutMs?: number, extraHeaders?: Record<string, string>) => Promise<Uint8Array>;
  cluster: (request: ClusterStoriesRequest, timeoutMs?: number) => Promise<ClusterStoriesResult>;
  assembleStoryDay: (request: AssembleStoryDayRequest, timeoutMs?: number) => Promise<PreparedStoryDay>;
  recordStoryClusters: (request: RecordStoryClustersRequest, timeoutMs?: number) => Promise<RecordStoryClustersResult>;
  close: () => Promise<void>;
};

export async function ownClusterListener(input: {
  root: string;
  settingsFile: string;
  encoderBindingFile: string;
  configDir?: string;
  topStoriesOrigin?: string;
  stderr?: "inherit" | "ignore" | number;
  signal?: AbortSignal;
  timing?: ReturnType<typeof observeStoryOperations>;
}): Promise<OwnedClusterListener> {
  const realRoot = resolve(input.root);
  const configDir = input.configDir === undefined ? null : await resolveOwnedConfigDir(realRoot, input.configDir);
  const settingsPath = resolve(input.settingsFile);
  const encoderBindingPath = resolve(input.encoderBindingFile);
  const settings = await loadClusterSettings(settingsPath);
  const recipe = await loadClusterRecipe(realRoot, settings);
  const binding = await readEncoderBinding(realRoot, recipe.encoder_preset_file, encoderBindingPath);
  const expected: RecipeIdentity = {
    recipe_sha256: identifyClusterRecipe(recipe),
    encoder: binding.encoder,
  };
  const startupSignal = input.signal === undefined
    ? AbortSignal.timeout(settings.startup_timeout_ms)
    : AbortSignal.any([input.signal, AbortSignal.timeout(settings.startup_timeout_ms)]);
  await verifyClusterEncoder(realRoot, binding, startupSignal);

  const lease = randomBytes(settings.lease_bytes).toString("hex");
  const { host, port } = settings.host.listener;
  const origin = formatLoopbackOrigin(host, port);
  const childEnv: NodeJS.ProcessEnv = { ...process.env, CLUSTER_STORIES_LEASE: lease };
  delete childEnv.IDHAZH_TOP_STORIES_API_ORIGIN;
  delete childEnv.IDHAZH_TOP_STORIES_API_TIMEOUT_MS;
  delete childEnv.IDHAZH_TOP_STORIES_API_MAX_RESPONSE_BYTES;

  const args = [
    process.execPath,
    join(realRoot, "services", "cluster-stories", "src", "serve-cluster-api.ts"),
    "--settings", settingsPath,
    "--root", realRoot,
    "--encoder-binding", encoderBindingPath,
  ];
  if (input.topStoriesOrigin !== undefined) {
    args.push("--top-stories-origin", input.topStoriesOrigin);
  }
  if (configDir !== null) args.push("--config-dir", configDir);
  const child = Bun.spawn(args, {
    cwd: realRoot,
    env: childEnv,
    stdin: "pipe",
    stdout: "ignore",
    stderr: input.stderr ?? "inherit",
  });
  if (child.pid === undefined) {
    throw new ClusterServiceOwnershipError("Cluster listener did not report a PID");
  }
  const childPid = child.pid;
  let admitted = false;
  let closing: Promise<void> | undefined;
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  async function read(
    path: string,
    body?: unknown,
    timeoutMs?: number,
    extraHeaders?: Record<string, string>,
    onResponse?: (response: Response) => void,
  ): Promise<Uint8Array> {
    if (!ALLOWED_CLIENT_PATHS.has(path)) {
      throw new ClusterServiceOwnershipError("Cluster client only admits native paths");
    }
    const effectiveTimeout = timeoutMs ?? settings.request_timeout_ms;
    if (effectiveTimeout <= 0) {
      throw new ClusterServiceOwnershipError("No time remains for cluster request");
    }
    const callSignal = input.signal === undefined
      ? AbortSignal.timeout(effectiveTimeout)
      : AbortSignal.any([input.signal, AbortSignal.timeout(effectiveTimeout)]);
    const headers: Record<string, string> = {
      [LEASE_HEADER]: lease,
      "accept-encoding": "identity",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...extraHeaders,
    };
    const response = await fetch(new URL(path, origin), {
      method: body !== undefined ? "POST" : "GET",
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      redirect: "error",
      proxy: "",
      timeout: false,
      signal: callSignal,
    });
    const raw = await readBoundedBytes(response, settings.max_response_bytes, "Cluster");
    onResponse?.(response);
    if (response.status !== 200) {
      const refusal = Refusal.parse(JSON.parse(utf8.decode(raw)));
      throw new ClusterServiceOwnershipError(`Cluster refused request: ${refusal.code}`);
    }
    return raw;
  }

  async function timeRequest<T>(
    task: Parameters<ReturnType<typeof observeStoryOperations>["timeRequest"]>[0],
    path: string,
    request: unknown,
    timeoutMs: number | undefined,
    verify: (raw: Uint8Array) => T,
    expectsSelection = false,
  ): Promise<T> {
    const timing = input.timing;
    if (timing === undefined) return verify(await read(path, request, timeoutMs));
    return timing.timeRequest(task, expectsSelection, input.signal, async (headers, receive) =>
      verify(await read(path, request, timeoutMs, headers, receive)));
  }

  async function close(): Promise<void> {
    return closing ??= (async () => {
      let pipeFailure: unknown;
      const pipe = Promise.resolve()
        .then(() => child.stdin.end())
        .catch(error => {
          if (
            !(error instanceof Error)
            || !("code" in error)
            || !["EPIPE", "ERR_STREAM_DESTROYED"].includes(String(error.code))
          ) {
            pipeFailure = error;
          }
        });
      try {
        const [code] = await beforeDeadline(
          Promise.all([child.exited, pipe]),
          settings.host.shutdown_timeout_ms,
          "Cluster required forced shutdown",
        );
        if (code !== 0 && admitted) {
          throw new ClusterServiceOwnershipError("Cluster did not shut down cleanly");
        }
        if (pipeFailure !== undefined) throw pipeFailure;
      } catch (error) {
        if (child.exitCode === null) {
          try {
            child.kill("SIGKILL");
            await beforeDeadline(
              child.exited,
              settings.force_shutdown_timeout_ms,
              "Cluster forced cleanup could not be verified",
            );
          } catch (cleanup) {
            throw new AggregateError([error, cleanup], "Cluster operation and cleanup failed");
          }
        }
        throw error;
      }
    })();
  }

  const startupDeadline = performance.now() + settings.startup_timeout_ms;
  try {
    for (;;) {
      if (child.exitCode !== null) {
        throw new ClusterServiceOwnershipError("Cluster child exited before readiness");
      }
      const remaining = startupDeadline - performance.now();
      if (remaining <= 0) {
        throw new ClusterServiceOwnershipError("Cluster startup exceeded its bound");
      }
      let rawHealth: Uint8Array;
      try {
        rawHealth = await read(HEALTH_PATH, undefined, Math.min(remaining, settings.request_timeout_ms));
      } catch (error) {
        if (error instanceof ClusterServiceOwnershipError) throw error;
        await sleep(Math.min(settings.probe_interval_ms, remaining), undefined, { signal: startupSignal });
        continue;
      }
      const ready = Health.parse(JSON.parse(utf8.decode(rawHealth)));
      if (
        ready.pid !== childPid
        || !isDeepStrictEqual(ready.recipe, expected)
        || ready.status !== "ready"
        || child.exitCode !== null
      ) {
        throw new ClusterServiceOwnershipError("Cluster readiness belongs to a different child");
      }
      admitted = true;
      break;
    }
  } catch (error) {
    try {
      await close();
    } catch (cleanup) {
      throw new AggregateError([error, cleanup], "Cluster startup and cleanup failed");
    }
    throw error;
  }

  return {
    origin,
    pid: childPid,
    lease,
    settings,
    recipe,
    expected,
    configDir,
    read,
    async cluster(request, timeoutMs) {
      const raw = await read(CLUSTER_PATH, request, timeoutMs);
      const result = ClusterStoriesResult.parse(JSON.parse(utf8.decode(raw)));
      const sortedFresh = [...request.uuid.admitted_fresh_keys].sort(compareIdentities);
      if (
        !isDeepStrictEqual(result.recipe, expected)
        || result.candidate.accepted_base !== request.uuid.accepted_base
        || result.candidate.source_delivery !== request.uuid.source_delivery
        || result.candidate.cutoff !== request.cutoff
        || !isDeepStrictEqual(result.candidate.admitted_fresh_keys, sortedFresh)
      ) {
        throw new ClusterServiceOwnershipError("Cluster reply differs from its admitted request");
      }
      return result;
    },
    async assembleStoryDay(request, timeoutMs) {
      return timeRequest("assemble-story-day", ASSEMBLE_STORY_DAY_PATH, request, timeoutMs, raw => {
        const result = PreparedStoryDay.parse(JSON.parse(utf8.decode(raw)));
        if (!isDeepStrictEqual(result.recipe, expected) || result.date !== request.date) {
          throw new ClusterServiceOwnershipError("Prepared story day reply differs from its admitted request");
        }
        return result;
      }, request.top_stories !== null && request.top_stories !== undefined);
    },
    async recordStoryClusters(request, timeoutMs) {
      return timeRequest("record-story-clusters", RECORD_STORY_CLUSTERS_PATH, request, timeoutMs, raw => {
        const result = RecordStoryClustersResult.parse(JSON.parse(utf8.decode(raw)));
        if (result.version !== ASSEMBLE_STORY_DAY_VERSION) {
          throw new ClusterServiceOwnershipError("Record story clusters reply version mismatch");
        }
        return result;
      });
    },
    close,
  };
}

export type OwnedStoryServices = {
  binding: StoryServicesBinding;
  bindingPath: string;
  bindingRelPath: string;
  cluster: OwnedClusterListener;
  topStoriesOrigin: string;
};

export async function ownStoryServices<T>(input: {
  root: string;
  settingsFile?: string;
  configDir?: string;
  preset?: string;
  runId: string;
  attempt: number;
  topStoriesPort?: number;
  clusterStderr?: "inherit" | "ignore" | number;
  signal?: AbortSignal;
  performance?: StoryPerformance;
  execute: (services: OwnedStoryServices, signal: AbortSignal) => Promise<T>;
}): Promise<{ exitCode: number; value: T | undefined }> {
  delete process.env.IDHAZH_TOP_STORIES_API_ORIGIN;
  delete process.env.IDHAZH_TOP_STORIES_API_TIMEOUT_MS;
  delete process.env.IDHAZH_TOP_STORIES_API_MAX_RESPONSE_BYTES;
  delete process.env.CLUSTER_STORIES_LEASE;

  const realRoot = resolve(input.root);
  const settingsFile = input.settingsFile !== undefined
    ? resolve(input.settingsFile)
    : await resolveClusterConfig(realRoot, SETTINGS_FILE);
  const settings = await loadClusterSettings(settingsFile);
  const recipe = await loadClusterRecipe(realRoot, settings);
  if (input.preset !== undefined && input.preset !== recipe.encoder_preset_file) {
    throw new ClusterServiceOwnershipError("Supplied encoder preset differs from the cluster recipe");
  }

  const encoderModuleUrl = pathToFileURL(
    join(realRoot, "services", "text-encoder", "src", "run-text-encoder-task.ts"),
  ).href;
  const topStoriesModuleUrl = pathToFileURL(
    join(realRoot, "services", "top-stories", "src", "supervise-top-stories-task.ts"),
  ).href;
  const [{ runTextEncoderTask }, { superviseTopStoriesTask }] = await Promise.all([
    import(encoderModuleUrl).then(mod => EncoderTaskModuleSchema.parse(mod)),
    import(topStoriesModuleUrl).then(mod => TopStoriesModuleSchema.parse(mod)),
  ]);

  const baseServer = await loadHonoSettings(realRoot, "top-stories");
  const server = input.topStoriesPort === undefined
    ? baseServer
    : { ...baseServer, port: input.topStoriesPort };
  const expectedTopStoriesOrigin = input.topStoriesPort === undefined
    ? await readCommittedTopStoriesOrigin(realRoot)
    : formatLoopbackOrigin(server.hostname as "127.0.0.1" | "::1", input.topStoriesPort);

  let capturedValue: T | undefined;
  let capturedError: unknown;
  const observer = input.performance === undefined ? undefined : observeStoryOperations(input.performance);

  const exitCode = await runTextEncoderTask(
    {
      root: realRoot,
      preset: recipe.encoder_preset_file,
      help: false,
      command: [],
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    },
    async (_encoderBinding, encoderDir, encoderSignal) => {
      const varRoot = join(realRoot, "backend", "var");
      await mkdir(varRoot, { recursive: true });
      const topStoriesPrivateDir = await mkdtemp(join(varRoot, "top-stories-task-"));
      const topStoriesRelDir = relative(realRoot, topStoriesPrivateDir).replaceAll("\\", "/");
      try {
        return await superviseTopStoriesTask({
          root: realRoot,
          signal: encoderSignal,
          ...(observer === undefined ? {} : { observeSelection: observer.recordSelection }),
          startup: {
            group: "top-stories",
            nonce: randomUUID(),
            server,
            directory: topStoriesRelDir,
            run: {
              run_id: input.runId,
              attempt: input.attempt,
              started_at: new Date().toISOString(),
              context: createRootContext(),
            },
          },
          request: async (topStoriesOrigin, topStoriesSignal, topStoriesReady) => {
            if (topStoriesReady.pid <= 0 || topStoriesOrigin !== expectedTopStoriesOrigin) {
              throw new ClusterServiceOwnershipError("Top stories readiness origin or PID did not match");
            }
            const cluster = await ownClusterListener({
              root: realRoot,
              settingsFile,
              encoderBindingFile: join(encoderDir, "encoder-binding.json"),
              topStoriesOrigin,
              ...(input.configDir === undefined ? {} : { configDir: input.configDir }),
              ...(input.clusterStderr === undefined ? {} : { stderr: input.clusterStderr }),
              signal: topStoriesSignal,
              ...(observer === undefined ? {} : { timing: observer }),
            });
            const servicesDir = await mkdtemp(join(varRoot, "story-services-"));
            const bindingPath = join(servicesDir, "story-services-binding.json");
            const bindingRelPath = relative(realRoot, bindingPath).replaceAll("\\", "/");
            const binding = StoryServicesBinding.parse({
              version: ASSEMBLE_STORY_DAY_VERSION,
              cluster_origin: cluster.origin,
              cluster_pid: cluster.pid,
              lease: cluster.lease,
              recipe_sha256: cluster.expected.recipe_sha256,
              window_hours: cluster.recipe.window_hours,
              max_lifecycle_entries: cluster.settings.max_lifecycle_entries,
              request_timeout_ms: cluster.settings.request_timeout_ms,
              max_response_bytes: cluster.settings.max_response_bytes,
              top_stories_origin: topStoriesOrigin,
            });
            let wroteBinding = false;
            let callerError: unknown;
            try {
              await writeFile(bindingPath, JSON.stringify(binding), { flag: "wx", mode: 0o600 });
              wroteBinding = true;
              capturedValue = await input.execute(
                { binding, bindingPath, bindingRelPath, cluster, topStoriesOrigin },
                topStoriesSignal,
              );
              return typeof capturedValue === "number" ? capturedValue : 0;
            } catch (error) {
              callerError = error;
              capturedError = error;
              throw error;
            } finally {
              let cleanupError: unknown;
              if (wroteBinding) {
                try {
                  await unlink(bindingPath);
                } catch (error) {
                  cleanupError = error;
                }
              }
              try {
                await cluster.close();
              } catch (error) {
                cleanupError = cleanupError === undefined ? error : new AggregateError([cleanupError, error]);
              }
              await rm(servicesDir, { recursive: true, force: true });
              if (cleanupError !== undefined) {
                if (callerError !== undefined) {
                  const combined = new AggregateError([callerError, cleanupError], "Story services operation and cleanup failed");
                  capturedError = combined;
                  throw combined;
                }
                capturedError = cleanupError;
                throw cleanupError;
              }
            }
          },
        });
      } finally {
        await rm(topStoriesPrivateDir, { recursive: true, force: true });
      }
    },
  ).finally(() => observer?.close());

  if (capturedError !== undefined) throw capturedError;
  return { exitCode, value: capturedValue };
}
