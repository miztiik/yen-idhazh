/** Do the standardized data-delivery HTTP routes enforce permissions, idle-timeout opt-out, CloudEvents, and real Git delivery? */
import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { serverLogFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { createDataDeliveryApp } from "../src/create-delivery-app";
import { readDataDeliveryDiagnostic } from "../src/create-delivery-event";
import type { DataDeliveryDiagnosticEvent } from "../src/create-delivery-event";
import {
  DATA_DELIVERY_API_DATE,
  GET_DATA_DELIVERY_HEALTH_PATH,
  PERSIST_DATA_PATH,
} from "../src/declare-api-paths";
import { deliverDataOverHttp } from "../src/deliver-data-client";
import type { DataDeliveryServiceConfig } from "../src/load-delivery-service-config";

const TEST_SERVICE_CONFIG: DataDeliveryServiceConfig = {
  version: DATA_DELIVERY_API_DATE,
  max_request_bytes: 65_536,
  body_read_timeout_ms: 5_000,
  max_control_bytes: 65_536,
  max_message_chars: 200,
};
const TEST_COMMITTER = { name: "Test Bot", email: "bot@example.com" };
const TEST_RETRY = {
  deadline_seconds: { default: 60 },
  base_step_seconds: 1,
  ceiling_seconds: 4,
  ceiling_after: 2,
};

function runGitSync(args: string[], cwd: string): string {
  const proc = Bun.spawnSync(["git", ...args], {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: TEST_COMMITTER.name,
      GIT_AUTHOR_EMAIL: TEST_COMMITTER.email,
      GIT_COMMITTER_NAME: TEST_COMMITTER.name,
      GIT_COMMITTER_EMAIL: TEST_COMMITTER.email,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${new TextDecoder().decode(proc.stderr)}`);
  }
  return new TextDecoder().decode(proc.stdout).trim();
}

async function freeLoopbackPort(): Promise<number> {
  const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = probe.port!;
  await probe.stop(true);
  return port;
}

test("standardized delivery app enforces methods, retired routes, permissions, and CloudEvents", async () => {
  const events: DataDeliveryDiagnosticEvent[] = [];
  const identity = ApiReadySchema.parse({
    event: "typescript_api_ready",
    nonce: randomUUID(),
    pid: process.pid,
    port: 8789,
    group: "delivery",
    modules: enabledModules("delivery"),
    enabled: true,
  });
  const app = createDataDeliveryApp({
    identity,
    repositoryRoot: "/tmp/unused-repo",
    sourceRoot: "/tmp/unused-scratch",
    permittedPaths: ["state/raw/model-guardrails/canary-runs"],
    config: TEST_SERVICE_CONFIG,
    committer: TEST_COMMITTER,
    retry: TEST_RETRY,
    writeEvent: event => events.push(event),
    persist: async input => ({
      destination: "git",
      status: "landed",
      commit: "a".repeat(40),
      files: input.files.length,
      paths: input.files.map(file => file.targetPath),
    }),
  });

  try {
    const health = await app.fetch(new Request(`http://127.0.0.1${GET_DATA_DELIVERY_HEALTH_PATH}`), {});
    expect(health.status).toBe(200);
    expect(health.headers.get("Cache-Control")).toBe("no-store");
    expect(await health.json()).toEqual({
      status: "ok",
      version: DATA_DELIVERY_API_DATE,
      identity,
      permitted_paths: ["state/raw/model-guardrails/canary-runs"],
    });

    const wrongHealth = await app.fetch(
      new Request(`http://127.0.0.1${GET_DATA_DELIVERY_HEALTH_PATH}`, { method: "POST" }),
      {},
    );
    expect(wrongHealth.status).toBe(405);
    expect(wrongHealth.headers.get("Allow")).toBe("GET");

    const wrongPersist = await app.fetch(
      new Request(`http://127.0.0.1${PERSIST_DATA_PATH}`, { method: "GET" }),
      {},
    );
    expect(wrongPersist.status).toBe(405);
    expect(wrongPersist.headers.get("Allow")).toBe("POST");

    for (const retired of [
      "/api/2026-12-05/persist-data",
      "/api/2026-12-05/get-data-delivery-health",
      `${PERSIST_DATA_PATH}/`,
    ]) {
      const response = await app.fetch(new Request(`http://127.0.0.1${retired}`, { method: "POST" }), {});
      expect(response.status, retired).toBe(404);
    }

    const forbidden = await app.fetch(
      new Request(`http://127.0.0.1${PERSIST_DATA_PATH}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          files: [{
            source_path: "raw/model-guardrails/canary-verdicts/2026/12/06/file.parquet",
            target_path: "state/raw/model-guardrails/canary-verdicts/2026/12/06/file.parquet",
          }],
          message: "should be refused",
        }),
      }),
      {},
    );
    expect(forbidden.status).toBe(400);
    expect(events.at(-1)?.type).toBe("data_delivery_failed");
    expect(readDataDeliveryDiagnostic(events.at(-1)).kind).toBe("native_event");

    const ok = await app.fetch(
      new Request(`http://127.0.0.1${PERSIST_DATA_PATH}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          traceparent: "00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-00",
        },
        body: JSON.stringify({
          files: [{
            source_path: "raw/model-guardrails/canary-runs/2026/12/06/file.parquet",
            target_path: "state/raw/model-guardrails/canary-runs/2026/12/06/file.parquet",
          }],
          message: "model-guardrails: canary runs 2026-12-06",
        }),
      }),
      {},
    );
    expect(ok.status).toBe(200);
    expect(ok.headers.get("traceparent")).toMatch(/^00-4bf92f3577b34da6a3ce929d0e0e4736-/);
    expect(events.at(-1)?.type).toBe("data_delivery_completed");
    expect(events.at(-1)?.source).toBe("/services/data-delivery");
    expect(readDataDeliveryDiagnostic(events.at(-1)).kind).toBe("native_event");
  } finally {
    await app.close();
  }
});

test("persist-data disables the shared server idle timeout past idle_timeout_seconds", async () => {
  const port = await freeLoopbackPort();
  const identity = ApiReadySchema.parse({
    event: "typescript_api_ready",
    nonce: randomUUID(),
    pid: process.pid,
    port,
    group: "delivery",
    modules: enabledModules("delivery"),
    enabled: true,
  });
  const server = await serveApiApp(
    {
      hostname: "127.0.0.1",
      port,
      idle_timeout_seconds: 1,
      supervision: { readiness_timeout_ms: 5_000, shutdown_timeout_ms: 5_000, forced_exit_timeout_ms: 2_000 },
    },
    createApiApp({
      identity,
      create: () => createDataDeliveryApp({
        identity,
        repositoryRoot: "/tmp/unused-repo",
        sourceRoot: "/tmp/unused-scratch",
        permittedPaths: ["state/raw/model-guardrails/canary-runs"],
        config: TEST_SERVICE_CONFIG,
        committer: TEST_COMMITTER,
        retry: TEST_RETRY,
        writeEvent: () => {},
        persist: async input => {
          await Bun.sleep(1_300);
          return {
            destination: "git",
            status: "landed",
            commit: "b".repeat(40),
            files: input.files.length,
            paths: input.files.map(file => file.targetPath),
          };
        },
      }),
    }),
  );

  try {
    const response = await fetch(`http://127.0.0.1:${server.port}${PERSIST_DATA_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        files: [{
          source_path: "raw/model-guardrails/canary-runs/2026/12/06/slow.parquet",
          target_path: "state/raw/model-guardrails/canary-runs/2026/12/06/slow.parquet",
        }],
        message: "slow delivery check",
      }),
      timeout: false,
    });
    expect(response.status).toBe(200);
    expect((await response.json() as { status: string }).status).toBe("landed");
  } finally {
    await server.stop(true);
  }
});

test("deliverDataOverHttp lands files from isolated scratch into a real Git repository and confirms idempotency", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "data-delivery-api-"));
  const bare = join(workspace, "origin.git");
  const repo = join(workspace, "checkout");
  try {
    await mkdir(bare, { recursive: true });
    runGitSync(["init", "--bare", "--initial-branch=main", bare], workspace);
    runGitSync(["clone", bare, repo], workspace);
    runGitSync(["checkout", "-B", "main"], repo);

    const deliveryPort = await freeLoopbackPort();
    const configDir = join(repo, "config");
    await mkdir(configDir, { recursive: true });
    await Promise.all([
      writeFile(join(configDir, "data-delivery.json"), JSON.stringify(TEST_COMMITTER)),
      writeFile(join(configDir, "push-retry.json"), JSON.stringify(TEST_RETRY)),
      writeFile(join(configDir, "data-delivery-service.json"), JSON.stringify(TEST_SERVICE_CONFIG)),
      writeFile(join(configDir, "hono-server.json"), JSON.stringify({
        version: "2026-12-06",
        listeners: {
          planning: { hostname: "127.0.0.1", port: 18787 },
          machine: { hostname: "127.0.0.1", port: 18788 },
          delivery: { hostname: "127.0.0.1", port: deliveryPort },
          assembly: { hostname: "127.0.0.1", port: 18790 },
          guardrails: { hostname: "127.0.0.1", port: 18791 },
          corpus: { hostname: "127.0.0.1", port: 18792 },
        },
        idle_timeout_seconds: 30,
        supervision: { readiness_timeout_ms: 15_000, shutdown_timeout_ms: 5_000, forced_exit_timeout_ms: 2_000 },
      })),
    ]);
    runGitSync(["add", "config/"], repo);
    runGitSync(["commit", "-m", "seed config"], repo);
    runGitSync(["push", "-u", "origin", "main"], repo);

    const runDir = join(repo, "backend", "var", "delivery-test");
    const scratchState = join(runDir, "state");
    const relSource = "raw/model-guardrails/canary-runs/2026/12/06/sample.parquet";
    const relTarget = `state/${relSource}`;
    await mkdir(join(scratchState, "raw", "model-guardrails", "canary-runs", "2026", "12", "06"), { recursive: true });
    await writeFile(join(scratchState, relSource), Buffer.from("recorded-parquet-bytes", "utf8"));

    const run = {
      run_id: "900",
      attempt: 1,
      started_at: "2026-12-06T00:00:00Z",
      context: createRootContext(),
    };

    const first = await deliverDataOverHttp({
      root: repo,
      directory: runDir,
      sourceRoot: scratchState,
      permittedPaths: ["state/raw/model-guardrails/canary-runs"],
      files: [{ source_path: relSource, target_path: relTarget }],
      message: "model-guardrails: canary runs 2026-12-06",
      run,
    });
    expect(first.status).toBe("landed");
    expect(first.files).toBe(1);
    expect(first.paths).toEqual([relTarget]);
    expect(first.commit).toMatch(/^[a-f0-9]{40,64}$/);

    // Checkout worktree state/ remains untouched while origin/main received the committed bytes.
    expect(await Bun.file(join(repo, relTarget)).exists()).toBe(false);
    const landedBytes = runGitSync(["--git-dir", bare, "show", `main:${relTarget}`], workspace);
    expect(landedBytes).toBe("recorded-parquet-bytes");

    const logContent = await readFile(join(runDir, serverLogFilename("delivery", run)), "utf8");
    expect(logContent).toContain("\"type\":\"data_delivery_completed\"");
    expect(logContent).toContain("\"source\":\"/services/data-delivery\"");

    // Re-delivering identical immutable bytes confirms already-on-main without creating a second commit.
    const second = await deliverDataOverHttp({
      root: repo,
      directory: runDir,
      sourceRoot: scratchState,
      permittedPaths: ["state/raw/model-guardrails/canary-runs"],
      files: [{ source_path: relSource, target_path: relTarget }],
      message: "model-guardrails: canary runs 2026-12-06",
      run,
    });
    expect(second.status).toBe("already-on-main");
    expect(second.commit).toBe(first.commit);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
