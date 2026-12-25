/** Does Publisher authority come from trusted execution and its checked-out configuration? */
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { admitDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import {
  DATE, selectedArticle, selection, shard, workerPayloads,
} from "../../../backend/digest-publication/test/read-worker-fixtures";
import { admitCurrentPublisherSource } from "../src/admit-current-publisher-source";
import { admitPublisherSource } from "../src/admit-publisher-source";
import { admitRetainedPublisherSource } from "../src/admit-retained-publisher-source";
import { PublisherTaskError } from "../src/capture-publisher-failure";
import { preparePublisherAuthority } from "../src/prepare-publisher-authority";
import { preparePublisherStartup } from "../src/prepare-publisher-startup";
import { loadDigestPublisherSettings, publisherCommandBudgetMs } from "../src/read-digest-publisher-settings";
import { verifyActionsRepository } from "../src/verify-actions-repository";

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("derives writer and delivery budget from the trusted execution, not retained source or edited config", async () => {
  const root = await mkdtemp(join(process.cwd(), "publisher-authority-"));
  const repository = join(root, "repo");
  try {
    git(root, "init", "--bare", join(root, "origin.git"));
    git(root, "init", "-b", "main", repository);
    git(repository, "config", "user.name", "Test");
    git(repository, "config", "user.email", "test@example.com");
    git(repository, "remote", "add", "origin", join(root, "origin.git"));
    await mkdir(join(repository, "config"));
    const config = (assemble: number) => JSON.stringify({
      deadline_seconds: { default: 10, assemble, work: 9 },
      base_step_seconds: 1, ceiling_seconds: 2, ceiling_after: 1,
    });
    const baseConfig = (maxFiles: number) => JSON.stringify({
      version: "2026-12-19", base: { max_files: maxFiles, max_file_bytes: 4096, max_total_bytes: 8192 },
      http: { max_request_bytes: 4096, max_response_bytes: 32_768, body_timeout_ms: 5000 },
    });
    await writeFile(join(repository, "config", "push-retry.json"), config(4));
    await writeFile(join(repository, "config", "digest-publisher.json"), baseConfig(10));
    git(repository, "add", "config/push-retry.json", "config/digest-publisher.json");
    git(repository, "commit", "-m", "config");
    const revision = git(repository, "rev-parse", "HEAD");
    await writeFile(join(repository, "config", "push-retry.json"), config(20));
    await writeFile(join(repository, "config", "digest-publisher.json"), baseConfig(20));
    const limits = { maxFiles: 10, maxFileBytes: 4096, maxTotalBytes: 4096 };
    const startupControl = { deadline: performance.now() + 180_000 };
    const settings = await loadDigestPublisherSettings({ repository, revision, control: startupControl });
    expect(settings.limits).toEqual({ ...limits, maxTotalBytes: 8192 });
    expect(settings.retry.deadline_seconds).toEqual({ default: 10, assemble: 4, work: 9 });
    expect(publisherCommandBudgetMs(settings)).toBe(4_000);
    const commandBudget = (deadline_seconds: Record<string, number>) =>
      publisherCommandBudgetMs({ ...settings, retry: { ...settings.retry, deadline_seconds } });
    expect(commandBudget({ default: 10, work: 9 })).toBe(10_000);
    expect(() => commandBudget({})).toThrow(expect.objectContaining({ code: "INPUT" }));
    expect(() => commandBudget({})).toThrow(PublisherTaskError);
    const execution = { executionId: "18", attempt: 2, job: "assemble" as const, revision, writesAllowed: false };
    const prepare = (held = execution) => preparePublisherAuthority({ repository, execution: held, startupControl, limits });
    await expect(prepare({ ...execution, revision: "b".repeat(revision.length) })).rejects.toThrow("trusted revision");
    git(repository, "remote", "set-url", "--push", "origin", join(root, "other.git"));
    await expect(prepare()).rejects.toThrow("Fetch and push authority must match");
    git(repository, "config", "--unset-all", "remote.origin.pushurl");
    const authority = await prepare();
    const sourceRevision = "a".repeat(40);
    const retained = admitDigestInput({
      source: { runId: "17", attempt: 1, revision: sourceRevision },
      selection: selection([]), dispatchCount: 1, accountingDate: DATE, completedShards: [],
    });
    const request = { source: "retained" as const, source_run_id: "17", mode: "check-only" as const };
    expect(authority.authorize(request, retained)).toMatchObject({
      run_id: `${DATE}-18`, attempt: 2, job: "assemble",
      pipeline_name: "digest", task_name: "assemble", shard: 0, git_sha: revision,
    });
    expect(() => authority.authorize({ ...request, mode: "publish" }, retained)).toThrow("does not permit writes");
    expect(() => authority.authorize({ ...request, source_run_id: "19" }, retained)).toThrow("Retained source");
    const before = performance.now();
    const controller = new AbortController();
    const control = authority.startPublication(controller.signal);
    expect(control.deadline).toBeGreaterThanOrEqual(before + 4000);
    expect(control.deadline).toBeLessThan(performance.now() + 5000);
    expect(control.signal).toBe(controller.signal);
    expect(() => authority.startPublication(controller.signal)).toThrow("deadline already started");
    controller.abort();
    expect(() => authority.startPublication(controller.signal)).toThrow();

    const allowed = await prepare({ ...execution, executionId: "17", attempt: 1, writesAllowed: true });
    const current = admitDigestInput({
      source: { runId: "17", attempt: 1, revision },
      selection: { ...selection([]), producer_sha: revision }, dispatchCount: 1,
      accountingDate: DATE, completedShards: [],
    });
    expect(allowed.authorize({ source: "current", mode: "publish" }, current).git_sha).toBe(revision);
    expect(() => allowed.authorize({ source: "current", mode: "publish" }, retained)).toThrow("Current source");
    expect(() => allowed.authorize(request, retained)).toThrow("independent execution");

    const selectionPath = join(root, "selected-articles.json");
    const article = selectedArticle(1);
    const currentSource = {
      ...selection([article]), run_id: `${DATE}-18`, attempt: 2, producer_sha: revision,
    };
    await writeFile(selectionPath, JSON.stringify(currentSource));
    const privateRoot = join(repository, "backend", "var", "private-publisher");
    const shardRoot = join(privateRoot, "items-0");
    await mkdir(shardRoot, { recursive: true });
    for (const member of shard(0, workerPayloads(article)).members) {
      if (member.name.endsWith(".article.json") || member.name.endsWith(".summary.json")) {
        await writeFile(join(shardRoot, member.name), member.bytes);
      }
    }
    const startup = {
      group: "digest-publisher" as const,
      nonce: randomUUID(),
      server: await loadHonoSettings(fileURLToPath(new URL("../../../", import.meta.url)), "digest-publisher"),
      directory: "backend/var/private-publisher",
      workspace: "backend/var/private-publisher",
      revision,
      job: "assemble" as const,
      runner: "local",
      writesAllowed: false,
      current: { selectionPath, artifactRoot: "backend/var/private-publisher", dispatchCount: 1 },
      run: { run_id: "18", attempt: 2, started_at: new Date().toISOString(), context: createRootContext() },
    };
    const prepared = await preparePublisherStartup({
      root: repository, startup, pid: process.pid, control: startupControl, limits,
    });
    expect(prepared.identity).toMatchObject({
      nonce: startup.nonce, group: "digest-publisher", modules: ["digest-publisher"], pid: process.pid,
    });
    expect(prepared.authority.authorize(request, retained).run_id).toBe(`${DATE}-18`);
    expect(prepared.currentSelection?.run_id).toBe(`${DATE}-18`);
    expect(prepared.currentArtifactRoot).toBe(await realpath(join(repository, "backend", "var", "private-publisher")));
    await expect(admitCurrentPublisherSource({
      prepared, limits: { maxMembers: 10, maxFileBytes: 4096, maxTotalBytes: 4096 },
      signal: new AbortController().signal,
    })).rejects.toThrow("does not permit writes");
    const writable = await preparePublisherStartup({
      root: repository, startup: { ...startup, writesAllowed: true }, pid: process.pid, control: startupControl, limits,
    });
    const admitted = await admitCurrentPublisherSource({
      prepared: writable, limits: { maxMembers: 10, maxFileBytes: 4096, maxTotalBytes: 4096 },
      signal: new AbortController().signal,
    });
    expect(admitted.admission.source).toEqual({ runId: "18", attempt: 2, revision });
    expect(admitted.admission.workers.items[0]?.summary?.status).toBe("ok");
    expect(admitted.writer).toMatchObject({ run_id: `${DATE}-18`, attempt: 2, git_sha: revision });
    const admittedThroughCommand = await admitPublisherSource({
      prepared: writable, request: { source: "current", mode: "publish" },
      limits: {
        work: { maxMembers: 10, maxFileBytes: 4096, maxTotalBytes: 4096 },
        retained: {
          maxMembers: 10, maxFileBytes: 4096, maxExpandedBytes: 4096, maxResponseBytes: 4096,
          maxArchiveBytes: 4096, maxTotalArchiveBytes: 8192, maxInventoryEntries: 10,
        },
      },
      control: { ...startupControl, signal: new AbortController().signal },
    });
    expect(admittedThroughCommand.admission.source).toEqual(admitted.admission.source);
    expect(admittedThroughCommand.writer).toEqual(admitted.writer);
    expect(admittedThroughCommand.dispose).toBeUndefined();
    await expect(preparePublisherStartup({
      root: repository, startup: { ...startup, current: { ...startup.current, artifactRoot: "config" } },
      pid: process.pid, control: startupControl, limits,
    })).rejects.toThrow("inside the private Publisher workspace");
    await expect(preparePublisherStartup({
      root: repository, startup: { ...startup, directory: "../outside" }, pid: process.pid, control: startupControl, limits,
    })).rejects.toThrow();
    await expect(preparePublisherStartup({
      root: repository, startup: { ...startup, workspace: "config" }, pid: process.pid, control: startupControl, limits,
    })).rejects.toThrow("private directory");
    await writeFile(selectionPath, JSON.stringify({ ...currentSource, attempt: 1 }));
    await expect(preparePublisherStartup({
      root: repository, startup, pid: process.pid, control: startupControl, limits,
    })).rejects.toThrow("Current selection does not match");

    git(repository, "remote", "set-url", "origin", "https://github.example/project/digest.git");
    const remoteAuthority = await prepare();
    const identity = { serverUrl: "https://github.example", repository: "project/digest" };
    expect(await remoteAuthority.retainedRepository(identity, startupControl)).toEqual({
      hostname: "github.example", repository: "project/digest",
    });
    await expect(remoteAuthority.retainedRepository({ ...identity, repository: "other/digest" }, startupControl))
      .rejects.toThrow("does not match");
    const { current: _current, ...retainedStartup } = startup;
    const retainedPrepared = await preparePublisherStartup({
      root: repository, startup: { ...retainedStartup, actions: identity },
      pid: process.pid, control: startupControl, limits,
    });
    expect(retainedPrepared.retainedRepository).toEqual({ hostname: "github.example", repository: "project/digest" });
    await expect(admitRetainedPublisherSource({
      prepared: retainedPrepared, request: { source: "retained", source_run_id: "17", mode: "publish" },
      limits: {
        maxMembers: 10, maxFileBytes: 4096, maxExpandedBytes: 4096, maxResponseBytes: 4096,
        maxArchiveBytes: 4096, maxTotalArchiveBytes: 8192, maxInventoryEntries: 10,
      },
      control: { ...startupControl, signal: new AbortController().signal },
    })).rejects.toThrow("does not permit writes");
    git(repository, "remote", "set-url", "origin", "https://github.example/other/digest.git");
    await expect(remoteAuthority.retainedRepository(identity, startupControl)).rejects.toThrow("changed after Publisher startup");
    expect(verifyActionsRepository({
      origin: "git@github.example:project/digest.git", ...identity,
    })).toEqual({ hostname: "github.example", repository: "project/digest" });
    expect(() => verifyActionsRepository({
      origin: "https://other.example/project/digest.git", ...identity,
    })).toThrow();
    expect(() => verifyActionsRepository({
      origin: "https://secret@github.example/project/digest.git", ...identity,
    })).toThrow();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}, 240_000);
