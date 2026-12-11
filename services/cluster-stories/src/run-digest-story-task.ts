/** Run a Digest assembly, publication, or recovery command inside its owned story services. */
import { join, resolve } from "node:path";
import { ClusterServiceOwnershipError, ownStoryServices } from "./own-story-services";

export type DigestStoryOperation = "assemble" | "publish" | "recover";

export type DigestStoryTaskOptions = {
  root: string;
  settingsFile?: string;
  preset?: string;
  runId: string;
  attempt: number;
  python?: string;
  operation: DigestStoryOperation;
  args: readonly string[];
  signal?: AbortSignal;
};

const OPERATIONS = new Set<DigestStoryOperation>(["assemble", "publish", "recover"]);

export function parseDigestStoryTaskArgs(argv: readonly string[]): DigestStoryTaskOptions {
  let root = process.cwd();
  let settingsFile: string | undefined;
  let preset: string | undefined;
  let runId = process.env.GITHUB_RUN_ID ?? "local";
  let attempt = Number(process.env.GITHUB_RUN_ATTEMPT ?? "1");
  let python = process.env.IDHAZH_PYTHON ?? "python";

  let index = 0;
  while (index < argv.length) {
    const token = argv[index]!;
    if (token === "--") {
      index++;
      break;
    }
    if (!token.startsWith("--")) break;
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`Option ${token} requires a value`);
    if (token === "--root") root = value;
    else if (token === "--settings") settingsFile = value;
    else if (token === "--preset") preset = value;
    else if (token === "--run-id") runId = value;
    else if (token === "--attempt") attempt = Number(value);
    else if (token === "--python") python = value;
    else throw new Error(`Unknown supervisor option ${token}`);
    index += 2;
  }

  const operationToken = argv[index];
  if (operationToken === undefined || !OPERATIONS.has(operationToken as DigestStoryOperation)) {
    throw new Error("Expected digest story operation: assemble, publish, or recover");
  }
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error("Attempt must be a positive integer");
  }
  const args = argv.slice(index + 1);
  if (args.some(arg => arg === "--story-services-binding" || arg.startsWith("--story-services-binding="))) {
    throw new ClusterServiceOwnershipError("Story services binding is owned by the supervisor");
  }

  return {
    root: resolve(root),
    settingsFile,
    preset,
    runId,
    attempt,
    python,
    operation: operationToken as DigestStoryOperation,
    args,
  };
}

export async function runDigestStoryTask(options: DigestStoryTaskOptions): Promise<number> {
  if (options.args.some(arg => arg === "--story-services-binding" || arg.startsWith("--story-services-binding="))) {
    throw new ClusterServiceOwnershipError("Story services binding is owned by the supervisor");
  }
  const realRoot = resolve(options.root);
  const pythonExe = options.python ?? process.env.IDHAZH_PYTHON ?? "python";

  const { exitCode } = await ownStoryServices({
    root: realRoot,
    settingsFile: options.settingsFile,
    preset: options.preset,
    runId: options.runId,
    attempt: options.attempt,
    signal: options.signal,
    execute: async (services, signal) => {
      signal.throwIfAborted();
      const command = options.operation === "recover"
        ? [
          pythonExe,
          join(realRoot, "backend", "utilities", "digest_recover.py"),
          "--story-services-binding", services.bindingRelPath,
          ...options.args,
        ]
        : [
          pythonExe,
          join(realRoot, "backend", "utilities", "digest_publish.py"),
          "--story-services-binding", services.bindingRelPath,
          ...(options.operation === "assemble" ? ["run", "assemble"] : ["assemble"]),
          ...options.args,
        ];

      const childEnv: NodeJS.ProcessEnv = { ...process.env };
      delete childEnv.IDHAZH_TOP_STORIES_API_ORIGIN;
      delete childEnv.IDHAZH_TOP_STORIES_API_TIMEOUT_MS;
      delete childEnv.IDHAZH_TOP_STORIES_API_MAX_RESPONSE_BYTES;
      delete childEnv.CLUSTER_STORIES_LEASE;

      const child = Bun.spawn(command, {
        cwd: realRoot,
        env: childEnv,
        stdin: "inherit",
        stdout: "inherit",
        stderr: "inherit",
      });
      let forced = false;
      let forceTimer: ReturnType<typeof setTimeout> | undefined;
      const cancel = () => {
        if (child.exitCode !== null || forceTimer !== undefined) return;
        child.kill("SIGTERM");
        forceTimer = setTimeout(() => {
          if (child.exitCode !== null) return;
          forced = true;
          child.kill("SIGKILL");
        }, services.cluster.settings.host.shutdown_timeout_ms);
      };
      signal.addEventListener("abort", cancel, { once: true });
      try {
        if (signal.aborted) cancel();
        const code = await child.exited;
        if (forced) {
          throw new ClusterServiceOwnershipError("Digest story caller required forced exit");
        }
        return child.signalCode === "SIGINT" ? 130 : child.signalCode === "SIGTERM" ? 143 : code;
      } finally {
        clearTimeout(forceTimer);
        signal.removeEventListener("abort", cancel);
      }
    },
  });

  return exitCode;
}

if (import.meta.main) {
  try {
    const options = parseDigestStoryTaskArgs(Bun.argv.slice(2));
    process.exitCode = await runDigestStoryTask(options);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Digest story task failed";
    process.stderr.write(`digest-story-task: ${message}\n`);
    process.exitCode = 1;
  }
}
