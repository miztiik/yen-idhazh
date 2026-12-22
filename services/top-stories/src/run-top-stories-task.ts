/** Run one trusted assembly command inside the owned Top stories listener's lifetime. */
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, relative } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import { loadHonoSettings } from "@idhazh/serve-pipeline-apis/settings";
import { loadTopStoriesConfig } from "./load-top-stories-config";
import { superviseTopStoriesTask } from "./supervise-top-stories-task";

export type TopStoriesTaskRunOptions = {
  root: string;
  runId: string;
  attempt: number;
  command: readonly string[];
  env?: NodeJS.ProcessEnv;
};

export async function runTopStoriesTask(options: TopStoriesTaskRunOptions): Promise<number> {
  if (options.command.length === 0) {
    throw new Error("A trusted assembly command is required");
  }
  const env: NodeJS.ProcessEnv = { ...(options.env ?? process.env) };
  delete env.IDHAZH_TOP_STORIES_API_ORIGIN;
  delete env.IDHAZH_TOP_STORIES_API_TIMEOUT_MS;
  delete env.IDHAZH_TOP_STORIES_API_MAX_RESPONSE_BYTES;

  const cancellation = new AbortController();
  let signalChild: ((signal: NodeJS.Signals) => void) | undefined;
  let commandExit: Promise<number> | undefined;

  const interrupt = () => {
    if (signalChild === undefined) cancellation.abort(new Error("Assembly task cancelled before work started"));
    else signalChild("SIGINT");
  };
  const terminate = () => {
    if (signalChild === undefined) cancellation.abort(new Error("Assembly task stopped before work started"));
    else signalChild("SIGTERM");
  };
  process.on("SIGINT", interrupt);
  process.on("SIGTERM", terminate);

  const execute = (settings: Record<string, string>) => {
    if (commandExit !== undefined) throw new Error("The assembly command already started");
    const owned = Bun.spawn([...options.command], {
      cwd: options.root,
      env: { ...env, ...settings },
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    signalChild = signal => {
      if (owned.exitCode === null) owned.kill(signal);
    };
    commandExit = owned.exited.then(code => {
      if (owned.signalCode === "SIGINT") return 130;
      if (owned.signalCode === "SIGTERM") return 143;
      return code;
    });
    return commandExit;
  };

  let privateDir: string | undefined;
  try {
    const [server, config] = await Promise.all([
      loadHonoSettings(options.root, "top-stories"),
      loadTopStoriesConfig(join(options.root, "config", "top-stories.json")),
    ]);
    const varRoot = join(options.root, "backend", "var");
    await mkdir(varRoot, { recursive: true });
    privateDir = await mkdtemp(join(varRoot, "top-stories-task-"));
    const directory = relative(options.root, privateDir).replaceAll("\\", "/");
    return await superviseTopStoriesTask({
      root: options.root,
      signal: cancellation.signal,
      startup: {
        group: "top-stories",
        nonce: randomUUID(),
        server,
        directory,
        run: {
          run_id: options.runId,
          attempt: options.attempt,
          started_at: new Date().toISOString(),
          context: createRootContext(),
        },
      },
      request: origin => execute({
        IDHAZH_TOP_STORIES_API_ORIGIN: origin,
        IDHAZH_TOP_STORIES_API_TIMEOUT_MS: String(Math.max(
          server.supervision.readiness_timeout_ms,
          config.body_read_timeout_ms,
        )),
        IDHAZH_TOP_STORIES_API_MAX_RESPONSE_BYTES: String(config.max_request_bytes),
      }),
    });
  } finally {
    process.off("SIGINT", interrupt);
    process.off("SIGTERM", terminate);
    if (privateDir !== undefined) {
      await rm(privateDir, { recursive: true, force: true });
    }
  }
}

if (import.meta.main) {
  const [runIdArg, attemptArg, ...rest] = Bun.argv.slice(2);
  const command = rest[0] === "--" ? rest.slice(1) : rest;
  const runId = runIdArg ?? process.env.GITHUB_RUN_ID ?? "local";
  const attempt = Number(attemptArg ?? process.env.GITHUB_RUN_ATTEMPT ?? "1");
  process.exitCode = await runTopStoriesTask({
    root: process.cwd(),
    runId,
    attempt,
    command,
  });
}
