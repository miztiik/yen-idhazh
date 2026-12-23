/** How does one Git command run in this checkout, with bytes in and bytes out? */
export type GitResult = Readonly<{ code: number; stdout: Uint8Array }>;
export type GitOptions = Readonly<{ input?: string | Uint8Array; env?: Readonly<Record<string, string>> }>;
export type GitRun = (args: readonly string[], options?: GitOptions) => Promise<GitResult>;

export class LiveGitError extends Error {
  constructor(readonly command: string, readonly exitCode: number) {
    super(`git ${command} failed with exit ${exitCode}`);
    this.name = "LiveGitError";
  }
}

export function createGitRunner(options: { root: string; timeoutMs: number; signal?: AbortSignal }): GitRun {
  return async (args, run = {}) => {
    const timeout = AbortSignal.timeout(options.timeoutMs);
    // A caller's private index must never leak into a command that did not ask for one.
    const { GIT_INDEX_FILE: _ignored, ...inherited } = process.env;
    const input = run.input ?? "";
    const child = Bun.spawn(["git", ...args], {
      cwd: options.root, env: { ...inherited, ...run.env },
      stdin: typeof input === "string" ? new TextEncoder().encode(input) : input, stdout: "pipe", stderr: "ignore",
      signal: options.signal === undefined ? timeout : AbortSignal.any([timeout, options.signal]),
    });
    // `Response.bytes()` can answer an ArrayBuffer on Linux, which the Parquet reader takes as empty input.
    const [stdout, code] = await Promise.all([new Response(child.stdout).arrayBuffer(), child.exited]);
    if (timeout.aborted) throw new Error("Git exceeded its live telemetry time limit");
    return { code, stdout: new Uint8Array(stdout) };
  };
}

export async function gitText(git: GitRun, args: readonly string[], options?: GitOptions): Promise<string> {
  const done = await git(args, options);
  if (done.code !== 0) throw new LiveGitError(args.find(argument => !argument.startsWith("-") && !argument.includes("=")) ?? "git", done.code);
  return new TextDecoder().decode(done.stdout);
}
