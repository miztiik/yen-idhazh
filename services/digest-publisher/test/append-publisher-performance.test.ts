/** Does verified terminal evidence stay private or append after content, without changing the edition? */
import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRootContext } from "@idhazh/common-contracts";
import {
  createTaskPerformanceHandler, RECORD_TASK_PERFORMANCE_PATH,
  RecordTaskPerformanceRequestSchema, RecordTaskPerformanceResponseSchema,
} from "@idhazh/task-performance/api";
import { loadTaskPerformanceSettings } from "@idhazh/task-performance/config";
import { appendPublisherPerformance } from "../src/append-publisher-performance";
import { retainTaskPerformance } from "../src/retain-publisher-performance";

function git(root: string, ...args: string[]): Buffer {
  const { GIT_DIR: _gitDir, GIT_WORK_TREE: _tree, GIT_INDEX_FILE: _index, ...env } = process.env;
  const run = Bun.spawnSync([
    "git", "-c", "user.name=Test fixture", "-c", "user.email=fixture@example.test", "-c", "commit.gpgsign=false", ...args,
  ], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`Local Git fixture refused ${args[0]}: ${run.stderr.toString().trim()}`);
  return run.stdout;
}

test("check-only leaves local main unchanged; publish adds only verified raw evidence after content", async () => {
  const temporary = await mkdtemp(join(tmpdir(), "publisher-append-"));
  const source = fileURLToPath(new URL("../../../", import.meta.url));
  const root = join(temporary, "checkout");
  const origin = join(temporary, "main.git");
  const directory = "backend/var/attempt";
  const evidenceRoot = join(root, directory, "task-performance");
  const sourceRoot = join(root, directory, "machine-state");
  const day = "2026-12-19";
  const registryPath = join(root, "config", "ledgers.json");
  const bare = (...args: string[]) => git(root, "--git-dir", origin, ...args);
  try {
    await mkdir(join(root, "config"), { recursive: true });
    git(temporary, "init", "--bare", "--initial-branch=main", origin);
    git(root, "init", "--initial-branch=main");
    await writeFile(join(root, "edition.json"), "{\"published\":false}\n");
    git(root, "add", "--", "edition.json");
    git(root, "commit", "-m", "Create edition base");
    git(root, "remote", "add", "origin", origin);
    git(root, "push", "origin", "HEAD:refs/heads/main");
    const revision = git(root, "rev-parse", "HEAD").toString().trim();
    await writeFile(join(root, "edition.json"), "{\"published\":true}\n");
    git(root, "add", "--", "edition.json");
    git(root, "commit", "-m", "Publish edition");
    git(root, "push", "origin", "HEAD:refs/heads/main");
    const publishedTip = bare("rev-parse", "main").toString().trim();

    for (const file of ["data-delivery-service.json", "data-delivery.json", "push-retry.json", "ledgers.json", "idhazh.json"]) {
      await copyFile(join(source, "config", file), join(root, "config", file));
    }
    const portReservation = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
    const port = portReservation.port;
    await portReservation.stop(true);
    const settings = JSON.parse(await readFile(join(source, "config", "hono-server.json"), "utf8"));
    settings.listeners.delivery.port = port;
    await writeFile(join(root, "config", "hono-server.json"), JSON.stringify(settings));

    const execution = { run_id: `${day}-19`, attempt: 1, pipeline_name: "digest", shard: 0, git_sha: revision };
    const request = RecordTaskPerformanceRequestSchema.parse({
      date: day, writer: { ...execution, task_name: "publish-digest-day" },
      measurement: { task_kind: "workflow-task", outcome: "success", elapsed_ms: 22 },
    });
    const recorder = createTaskPerformanceHandler({
      maxRequestBodyBytes: 4096,
      recording: {
        outputRoot: sourceRoot, registryPath, execution: { ...execution, accounting_days: [day] },
        settings: await loadTaskPerformanceSettings(join(root, "config", "idhazh.json")),
      },
      report() {},
    });
    try {
      const reply = await recorder.fetch(new Request(`http://localhost${RECORD_TASK_PERFORMANCE_PATH}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      }));
      const response = RecordTaskPerformanceResponseSchema.parse(await reply.json());
      const file = await retainTaskPerformance({ sourceRoot, evidenceRoot, registryPath, request, response });
      if (file === null) throw new Error("Expected the live recorder's Parquet receipt");
      const input = {
        root, directory, evidenceRoot, date: day, revision,
        run: { run_id: "19", attempt: 1, started_at: `${day}T08:00:00Z`, context: createRootContext() },
        signal: new AbortController().signal, files: [file],
      };
      await appendPublisherPerformance({ ...input, allowWrites: false });
      expect(bare("rev-parse", "main").toString().trim()).toBe(publishedTip);
      expect(await Bun.file(join(evidenceRoot, "publish-digest-day.json")).exists()).toBe(true);

      await appendPublisherPerformance({ ...input, allowWrites: true });
      expect(bare("rev-parse", "main^").toString().trim()).toBe(publishedTip);
      expect(bare("diff", "--name-only", publishedTip, "main").toString().trim()).toBe(file.target_path);
      expect(bare("show", `main:${file.target_path}`)).toEqual(await readFile(join(evidenceRoot, file.source_path)));
      expect(bare("show", "main:edition.json").toString()).toBe("{\"published\":true}\n");
    } finally {
      await recorder.close();
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}, 120_000);
