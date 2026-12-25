/** Do the standardized data-delivery HTTP routes enforce permissions, idle-timeout opt-out, CloudEvents, and real Git delivery? */
import { expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createChildContext, createRootContext, writeTraceContext } from "@idhazh/common-contracts";
import { createApiApp, serveApiApp } from "@idhazh/serve-pipeline-apis/app";
import { serverLogFilename } from "@idhazh/serve-pipeline-apis/evidence";
import { ApiReadySchema, enabledModules } from "@idhazh/serve-pipeline-apis/startup";
import { VerifiedDataDeliveryFailure } from "../src/capture-delivery-failure";
import { createDataDeliveryApp } from "../src/create-delivery-app";
import { createDataDeliveryFailedEvent, readDataDeliveryDiagnostic } from "../src/create-delivery-event";
import type { DataDeliveryDiagnosticEvent } from "../src/create-delivery-event";
import {
  DATA_DELIVERY_API_DATE,
  GET_DATA_DELIVERY_HEALTH_PATH,
  PERSIST_DATA_PATH,
} from "../src/declare-api-paths";
import type { VerifiedDeliveryBatch } from "../src/declare-delivery-contracts";
import { deliverDataOverHttp } from "../src/deliver-data-client";
import type { DataDeliveryServiceConfig } from "../src/load-delivery-service-config";
import { trackVerifiedDeliveryFailure } from "../src/track-verified-delivery-failure";
import { trackVerifiedDeliveryOutcome, verifiedOutcomeEvidence } from "../src/track-verified-delivery-outcome";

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
  minimum_confirm_seconds: 30,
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

async function deliveryFixture() {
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
    const run = {
      run_id: "900",
      attempt: 1,
      started_at: "2026-12-06T00:00:00Z",
      context: createRootContext(),
    };
    return { workspace, bare, repo, runDir, scratchState, run };
  } catch (error) {
    await rm(workspace, { recursive: true, force: true });
    throw error;
  }
}

test("deliverDataOverHttp lands files from isolated scratch into a real Git repository and confirms idempotency", async () => {
  const { workspace, bare, repo, runDir, scratchState, run } = await deliveryFixture();
  try {
    const relSource = "raw/model-guardrails/canary-runs/2026/12/06/sample.parquet";
    const relTarget = `state/${relSource}`;
    await mkdir(join(scratchState, "raw", "model-guardrails", "canary-runs", "2026", "12", "06"), { recursive: true });
    await writeFile(join(scratchState, relSource), Buffer.from("recorded-parquet-bytes", "utf8"));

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
    expect(first).not.toHaveProperty("pushes");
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

test("the owned child delivers only the exact verified batch and reports failure without new HTTP fields", async () => {
  const { workspace, bare, repo, runDir, scratchState, run } = await deliveryFixture();
  const remote = ["--git-dir", bare];
  const readMain = () => runGitSync([...remote, "rev-parse", "main"], workspace);
  const sha256 = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
  const immutablePath = "state/raw/example/item.txt";
  const mutablePath = "state/compact/example/current.json";
  const absentPath = "state/compact/example/new.json";
  try {
    await mkdir(join(repo, "state", "compact", "example"), { recursive: true });
    await writeFile(join(repo, mutablePath), "old reading");
    runGitSync(["add", "--", mutablePath], repo);
    runGitSync(["commit", "-m", "Add the original reading"], repo);
    runGitSync(["push", "origin", "main"], repo);
    const base = readMain();
    const expectedContents = ["completed item", "updated reading", "new reading"];
    const files = [
      { source_path: "item.txt", target_path: immutablePath },
      { source_path: "current.json", target_path: mutablePath },
      { source_path: "new.json", target_path: absentPath },
    ];
    await mkdir(scratchState, { recursive: true });
    await Promise.all(files.map((file, index) => writeFile(join(scratchState, file.source_path), expectedContents[index]!)));
    const verifiedBatch: VerifiedDeliveryBatch = {
      base_commit: base,
      files: [
        { ...files[0]!, sha256: sha256(expectedContents[0]!) },
        {
          ...files[1]!,
          sha256: sha256(expectedContents[1]!),
          replacement_baseline: { mode: "100644", oid: runGitSync(["rev-parse", `${base}:${mutablePath}`], repo) },
        },
        { ...files[2]!, sha256: sha256(expectedContents[2]!), replacement_baseline: null },
      ],
    };
    const request = {
      root: repo,
      directory: runDir,
      sourceRoot: scratchState,
      permittedPaths: ["state/raw/example", "state/compact/example"],
      files,
      verifiedBatch,
      message: "Publish verified readings",
      run,
    };

    await expect(deliverDataOverHttp({
      ...request,
      verifiedBatch: { ...verifiedBatch, files: [verifiedBatch.files[0]!, verifiedBatch.files[0]!] },
    })).rejects.toThrow("Verified source and target paths must each be unique");
    await expect(deliverDataOverHttp({
      ...request,
      verifiedBatch: {
        ...verifiedBatch,
        files: [{ ...verifiedBatch.files[0]!, source_path: "a".repeat(TEST_SERVICE_CONFIG.max_control_bytes) }],
      },
    })).rejects.toThrow("private control byte limit");
    await expect(deliverDataOverHttp({ ...request, files: files.slice(0, 1) })).rejects.toMatchObject({
      code: "DATA_DELIVERY_HTTP_FAILED", message: "Data delivery API returned HTTP 400",
    });
    expect(readMain()).toBe(base);
    await writeFile(join(scratchState, files[1]!.source_path), "not the verified reading");
    const wrongBytes = await deliverDataOverHttp(request).catch((error: unknown) => error);
    expect(wrongBytes).toBeInstanceOf(VerifiedDataDeliveryFailure);
    expect(wrongBytes).toMatchObject({ code: "DATA_DELIVERY_INTEGRITY_REFUSED", pushes: 0 });
    expect(readMain()).toBe(base);
    await writeFile(join(scratchState, files[1]!.source_path), expectedContents[1]!);

    const first = await deliverDataOverHttp(request);
    expect(first).toMatchObject({ status: "landed", files: files.length, paths: files.map(file => file.target_path), pushes: 1 });
    expect(readMain()).toBe(first.commit!);
    expect(files.map(file => runGitSync([...remote, "show", `main:${file.target_path}`], workspace))).toEqual(expectedContents);
    expect(await deliverDataOverHttp({ ...request, files: [...files].reverse() })).toMatchObject({
      status: "already-on-main", commit: first.commit, pushes: 0,
    });

    runGitSync(["pull", "--ff-only", "origin", "main"], repo);
    await writeFile(join(repo, mutablePath), "a newer reading");
    runGitSync(["add", "--", mutablePath], repo);
    runGitSync(["commit", "-m", "Record a newer reading"], repo);
    runGitSync(["push", "origin", "main"], repo);
    const newer = readMain();
    const stale = await deliverDataOverHttp(request).catch((error: unknown) => error);
    expect(stale).toBeInstanceOf(VerifiedDataDeliveryFailure);
    expect(stale).toMatchObject({
      code: "DATA_DELIVERY_STALE", message: "Data delivery API returned HTTP 500", pushes: 0,
    });
    const rebasedWithoutAuthority = {
      ...verifiedBatch,
      files: [
        verifiedBatch.files[0]!,
        {
          ...verifiedBatch.files[1]!,
          replacement_baseline: {
            mode: "100644" as const, oid: runGitSync(["rev-parse", `${newer}:${mutablePath}`], repo),
          },
        },
        verifiedBatch.files[2]!,
      ],
    };
    await expect(deliverDataOverHttp({ ...request, verifiedBatch: rebasedWithoutAuthority })).rejects.toMatchObject({
      code: "DATA_DELIVERY_INTEGRITY_REFUSED",
    });
    await writeFile(join(scratchState, files[0]!.source_path), "different completed item");
    const collision = {
      ...verifiedBatch,
      files: [{ ...verifiedBatch.files[0]!, sha256: sha256("different completed item") }, ...verifiedBatch.files.slice(1)],
    };
    await expect(deliverDataOverHttp({ ...request, verifiedBatch: collision })).rejects.toMatchObject({
      code: "DATA_DELIVERY_INTEGRITY_REFUSED",
    });
    expect(readMain()).toBe(newer);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}, 120_000);

test("a verified sparse delivery retains promised objects and reports every actual push", async () => {
  const { workspace, bare, repo, run } = await deliveryFixture();
  const priorLazyFetch = process.env.GIT_NO_LAZY_FETCH;
  const sha256 = (bytes: string) => createHash("sha256").update(bytes).digest("hex");
  const compact = "state/compact/example/current.json";
  const raw = "state/raw/example";
  const untouched = `${raw}/archive.json`;
  const executable = `${raw}/executable.json`;
  const fresh = `${raw}/new.json`;
  const remote = ["--git-dir", bare];
  try {
    await mkdir(join(repo, "state", "compact", "example"), { recursive: true });
    await mkdir(join(repo, "state", "raw", "example"), { recursive: true });
    await writeFile(join(repo, compact), "original");
    await writeFile(join(repo, untouched), "keep these promised bytes");
    await writeFile(join(repo, executable), "not a plain Git entry");
    runGitSync(["add", "--", compact, untouched, executable], repo);
    runGitSync(["update-index", "--chmod=+x", "--", executable], repo);
    runGitSync(["commit", "-m", "Add three archive entries"], repo);
    runGitSync(["push", "origin", "main"], repo);
    const base = runGitSync(["rev-parse", "HEAD"], repo);
    const baseline = { mode: "100644" as const, oid: runGitSync(["rev-parse", `${base}:${compact}`], repo) };
    const sparse = join(workspace, "sparse");
    runGitSync([...remote, "config", "uploadpack.allowFilter", "true"], workspace);
    runGitSync([...remote, "config", "uploadpack.allowAnySHA1InWant", "true"], workspace);
    delete process.env.GIT_NO_LAZY_FETCH;
    runGitSync(["clone", "--depth=1", "--filter=blob:none", "--no-checkout", pathToFileURL(bare).href, sparse], workspace);
    runGitSync(["sparse-checkout", "set", "--sparse-index", "config"], sparse);
    runGitSync(["checkout", "main"], sparse);
    process.env.GIT_NO_LAZY_FETCH = "1";
    const checkAbsentBlob = (path: string) =>
      expect(() => runGitSync(["cat-file", "-t", `${base}:${path}`], sparse)).toThrow();
    checkAbsentBlob(compact);
    checkAbsentBlob(untouched);
    const directory = join(sparse, "backend", "var", "delivery-test");
    const sourceRoot = join(directory, "state");
    await mkdir(sourceRoot, { recursive: true });
    await writeFile(join(sourceRoot, "update.json"), "new completed reading");
    await writeFile(join(sourceRoot, "added.json"), "fresh completed row");
    const files = [{ source_path: "update.json", target_path: compact }, { source_path: "added.json", target_path: fresh }];
    const verifiedBatch = { base_commit: base, files: [
      { ...files[0]!, sha256: sha256("new completed reading"), replacement_baseline: baseline },
      { ...files[1]!, sha256: sha256("fresh completed row") },
    ] };
    const request = {
      root: sparse, directory, sourceRoot, permittedPaths: [raw, compact], run, message: "Publish sparse readings",
    };
    for (const target_path of [untouched, executable]) {
      const file = { source_path: "added.json", target_path };
      await expect(deliverDataOverHttp({
        ...request, files: [file],
        verifiedBatch: { base_commit: base, files: [{ ...file, sha256: sha256("fresh completed row") }] },
      })).rejects.toMatchObject({ code: "DATA_DELIVERY_INTEGRITY_REFUSED", pushes: 0 });
    }
    const hook = join(bare, "hooks", "pre-receive");
    const attempts = join(bare, "delivery-attempts");
    await writeFile(hook, [
      "#!/bin/sh",
      "printf 'attempt\\n' >> delivery-attempts",
      'test "$(wc -l < delivery-attempts)" -gt 1',
      "",
    ].join("\n"), { mode: 0o755 });
    const delivered = await deliverDataOverHttp({ ...request, files, verifiedBatch });
    expect(delivered).toMatchObject({ status: "landed", pushes: 2, paths: [compact, fresh] });
    expect(await readFile(attempts, "utf8")).toBe("attempt\nattempt\n");
    expect(runGitSync([...remote, "show", `main:${untouched}`], workspace)).toBe("keep these promised bytes");
    expect(runGitSync([...remote, "show", `main:${compact}`], workspace)).toBe("new completed reading");
    expect(runGitSync([...remote, "show", `main:${fresh}`], workspace)).toBe("fresh completed row");
    checkAbsentBlob(untouched);
    expect(await deliverDataOverHttp({ ...request, files, verifiedBatch })).toMatchObject({ status: "already-on-main", pushes: 0 });
    expect(await readFile(attempts, "utf8")).toBe("attempt\nattempt\n");

    await writeFile(hook, "#!/bin/sh\nprintf 'refused\\n' >> delivery-attempts\nexit 1\n", { mode: 0o755 });
    await writeFile(join(sparse, "config", "push-retry.json"), JSON.stringify({
      ...TEST_RETRY, deadline_seconds: { default: 12 }, base_step_seconds: 12, ceiling_seconds: 12,
    }));
    const notLanded = { source_path: "added.json", target_path: `${raw}/refused.json` };
    await expect(deliverDataOverHttp({
      ...request, files: [notLanded],
      verifiedBatch: { base_commit: base, files: [{ ...notLanded, sha256: sha256("fresh completed row") }] },
    })).rejects.toMatchObject({ code: "DATA_DELIVERY_PUSH_REFUSED", pushes: 1 });
    expect(await readFile(attempts, "utf8")).toBe("attempt\nattempt\nrefused\n");
    expect(runGitSync([...remote, "rev-parse", "main"], workspace)).toBe(delivered.commit!);

    await rm(hook);
    await writeFile(join(bare, "hooks", "post-receive"), [
      "#!/bin/sh",
      "set -eu",
      "read -r old candidate ref",
      "printf 'lost\\n' >> delivery-attempts",
      'undo=$(git -c user.name=Fixture -c user.email=fixture@example.test commit-tree "$old^{tree}" -p "$candidate" -m "Remove delivered files")',
      'git update-ref "$ref" "$undo" "$candidate"',
      "",
    ].join("\n"), { mode: 0o755 });
    await expect(deliverDataOverHttp({
      ...request, files: [notLanded],
      verifiedBatch: { base_commit: base, files: [{ ...notLanded, sha256: sha256("fresh completed row") }] },
    })).rejects.toMatchObject({ code: "DATA_DELIVERY_LOST", pushes: 1 });
    expect(await readFile(attempts, "utf8")).toBe("attempt\nattempt\nrefused\nlost\n");
    expect(runGitSync([...remote, "rev-parse", "main^{tree}"], workspace))
      .toBe(runGitSync([...remote, "rev-parse", `${delivered.commit}^{tree}`], workspace));
  } finally {
    if (priorLazyFetch === undefined) delete process.env.GIT_NO_LAZY_FETCH;
    else process.env.GIT_NO_LAZY_FETCH = priorLazyFetch;
    await rm(workspace, { recursive: true, force: true });
  }
}, 120_000);

test("only one private count can corroborate the exact owned response", () => {
  const request = createRootContext(), response = createChildContext(request), nonce = randomUUID();
  const result = {
    destination: "git", status: "landed", commit: "b".repeat(40), files: 1, paths: ["state/raw/example/current.json"],
  } as const;
  const confirmed = { ...result, paths: [...result.paths] };
  const packet = verifiedOutcomeEvidence(nonce, response, 2, confirmed);
  const trace = writeTraceContext(response).traceparent ?? null;
  const track = trackVerifiedDeliveryOutcome(nonce, request);
  expect(track.pushesForResult(trace, confirmed)).toBeUndefined();
  track.readDiagnostic(verifiedOutcomeEvidence(randomUUID(), response, 3, confirmed));
  expect(track.pushesForResult(trace, confirmed)).toBeUndefined();
  track.readDiagnostic(packet);
  expect(track.pushesForResult(null, confirmed)).toBeUndefined();
  expect(track.pushesForResult(trace, { ...confirmed, commit: "c".repeat(40) })).toBeUndefined();
  expect(track.pushesForResult(trace, confirmed)).toBe(2);
  track.readDiagnostic(packet);
  expect(track.pushesForResult(trace, confirmed)).toBeUndefined();
});

test("a verified outcome requires one owned diagnostic for the exact HTTP response trace", () => {
  const request = createRootContext();
  const failureEvent = createDataDeliveryFailedEvent({
    context: createChildContext(request), code: "DATA_DELIVERY_PUSH_REFUSED", status: 500, duration_ms: 1,
  });
  const matchingTrace = failureEvent.traceparent;
  const tracker = trackVerifiedDeliveryFailure(request);
  expect(tracker.codeForResponse(matchingTrace)).toBeUndefined();
  tracker.readDiagnostic({ ...failureEvent, source: "/unrelated" });
  expect(tracker.codeForResponse(matchingTrace)).toBeUndefined();
  tracker.readDiagnostic(failureEvent);
  expect(tracker.codeForResponse("wrong trace")).toBeUndefined();
  expect(tracker.codeForResponse(matchingTrace)).toBe("DATA_DELIVERY_PUSH_REFUSED");
  tracker.readDiagnostic(failureEvent);
  expect(tracker.codeForResponse(matchingTrace)).toBeUndefined();

  const corrupt = trackVerifiedDeliveryFailure(request);
  corrupt.readDiagnostic({ ...failureEvent, data: { ...failureEvent.data, status: 409 } });
  expect(corrupt.codeForResponse(matchingTrace)).toBeUndefined();
});
