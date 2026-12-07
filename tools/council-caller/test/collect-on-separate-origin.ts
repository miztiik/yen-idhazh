/** Give the TypeScript collector the exact same Git base and artifacts as the Python oracle. */
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { CouncilSelectionSchema, WriterIdentitySchema } from "@idhazh/common-contracts";
import { measureBytes } from "@idhazh/serve-pipeline-apis/council-files";
import { TASK_PERFORMANCE_PRODUCER } from "@idhazh/task-performance/api";
import { expect } from "bun:test";
import { collectorEventFile } from "../src/council-report-slots";
import { COUNCIL_MACHINE_PIPELINE, machineReceiptPath } from "../src/retain-council-machine-evidence";
import { command, git, ROOT } from "./prepare-council-oracle";

export async function collectOnSeparateOrigin(input: {
  root: string; origin: string; env: NodeJS.ProcessEnv; expected: number; machine?: boolean;
}) {
  const { root, origin, env, expected } = input;
  const isolated = await mkdtemp(join(dirname(origin), "typescript-origin-"));
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", isolated);
  git(root, "push", "--quiet", isolated, "HEAD:refs/heads/main");
  git(root, "remote", "set-url", "origin", isolated);
  const configPath = join(root, "config", "hono-server.json");
  const configBytes = await readFile(configPath);
  const config = JSON.parse(configBytes.toString("utf8"));
  const held = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  config.listeners.delivery.port = held.port;
  await held.stop(true);
  await writeFile(configPath, JSON.stringify(config));
  const council = join(root, "backend", "var", "council");
  const run = env.COUNCIL_RUN_ID!;
  const attempt = env.GITHUB_RUN_ATTEMPT!;
  const cleanup = [join(council, "runs", run, attempt), join(council, "trials", run, attempt),
    join(council, "events"), join(council, "publication"), join(root, collectorEventFile)];
  if (input.machine) {
    // Keep the opening from this runner, but not the Python oracle's already-closed task.
    const settlement = join(council, "outgoing", "save_council_results");
    cleanup.push(join(council, "outgoing", "collector", "reporting"));
    const { judges, run_id, git_sha } = CouncilSelectionSchema.parse(JSON.parse(env.COUNCIL_SELECTION!));
    for (const { tenant, dates } of judges) {
      for (const date of dates) {
        const writer = WriterIdentitySchema.parse({
          run_id, git_sha, attempt: Number(attempt), job: null,
          pipeline_name: COUNCIL_MACHINE_PIPELINE, task_name: `settle-${tenant}`, shard: 0, producer: TASK_PERFORMANCE_PRODUCER,
        });
        cleanup.push(join(settlement, machineReceiptPath({ date, writer }, "task-performance")));
      }
    }
  }
  const head = git(root, "rev-parse", "HEAD");
  try {
    for (const path of cleanup) await rm(path, { force: true, recursive: true });
    const collector = ["bun", "run", "--no-install", join(ROOT, "tools", "council-caller", "src", "collect-council-results.ts")];
    const args = input.machine ? [
      "bun", "run", "--no-install", join(ROOT, "tools", "council-caller", "src", "run-council-machine-task.ts"), "run", "--", ...collector,
    ] : collector;
    const result = command(root, { ...env, COUNCIL_EVENT_FILE: collectorEventFile }, args, expected);
    const revision = git(root, "--git-dir", isolated, "rev-parse", "main");
    const paths = git(root, "--git-dir", isolated, "diff", "--name-only", head, revision).split(/\r?\n/).filter(Boolean);
    const source = join(council, "runs", run, attempt, "settlement", "state");
    const remoteBytes = (path: string) => command(root, env,
      ["git", "--git-dir", isolated, "show", `${revision}:${path}`]).stdout;
    for (const path of paths) {
      expect(path).toStartWith("state/raw/");
      const bytes = await readFile(join(source, ...path.split("/").slice(1)));
      expect(measureBytes(remoteBytes(path))).toEqual(measureBytes(bytes));
    }
    const events = (await readFile(join(root, collectorEventFile), "utf8")).trimEnd().split("\n").map(line => JSON.parse(line));
    expect(events.at(-1)).toMatchObject({ event: "program-finished", program: "publish", code: expected });
    return { revision, paths, events, remoteBytes, result };
  } finally {
    git(root, "remote", "set-url", "origin", origin);
    await writeFile(configPath, configBytes);
  }
}
