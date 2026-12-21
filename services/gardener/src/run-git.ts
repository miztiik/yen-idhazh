/** How does the Gardener run one git command in a checkout, with lazy fetching off unless the call is the one that widens it? */

// Git runs as an argument array and never through a shell, so no argument can be read as anything but an
// argument. A path the Gardener hands git comes from recomputed identity, and `--literal-pathspecs` keeps even
// that from being read as a pattern.
//
// This duplicates the small environment rule of `services/digest-publisher` (publisher-base-git.ts) and of
// `packages/data-delivery`: the first is a publisher class and the second keeps its runner private, and a
// service does not import another service.

export type GitResult = Readonly<{ stdout: string; stderr: string; code: number }>;

export type GitCall = Readonly<{
  // Standard input, for names that must never be read as an option.
  input?: string;
  // True only for the one command that widens the checkout, which is allowed to download what the clone lacks.
  fetches?: boolean;
}>;

/** Runs one git command and hands back what it printed and how it ended. It does not raise for a non-zero exit. */
export type RunGit = (args: readonly string[], call?: GitCall) => Promise<GitResult>;

/** A git command that ended non-zero where the caller needed it to work. The message names the command, its exit code and git's own first words, and is never put in an event. */
export class GitCommandError extends Error {
  readonly code: number;

  constructor(subcommand: string, code: number, stderr = "") {
    const said = stderr.trim().split("\n")[0]?.slice(0, 200) ?? "";
    super(`git ${subcommand} ended with ${code}${said === "" ? "" : `: ${said}`}`);
    this.name = "GitCommandError";
    this.code = code;
  }
}

// The variables that would point git somewhere other than the checkout the caller named.
const REDIRECTING_VARIABLES = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_INDEX_VERSION",
  "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX",
] as const;

// Git's own switch that stops a partial clone downloading an object it lacks. A protocol name.
const NO_LAZY_FETCH = "GIT_NO_LAZY_FETCH";

/**
 * The environment one git call runs with: the base environment (the caller's, so the sparse-index and trace
 * settings a job supplies reach git) without the variables that redirect it, literal pathspecs, no replace
 * objects, no prompt, and lazy fetching off unless the call fetches.
 */
export function gitEnvironment(base: Readonly<Record<string, string | undefined>>, fetches: boolean): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && !(REDIRECTING_VARIABLES as readonly string[]).includes(name)) environment[name] = value;
  }
  environment.GIT_LITERAL_PATHSPECS = "1";
  environment.GIT_NO_REPLACE_OBJECTS = "1";
  environment.GIT_TERMINAL_PROMPT = "0";
  if (fetches) delete environment[NO_LAZY_FETCH];
  else environment[NO_LAZY_FETCH] = "1";
  return environment;
}

const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true });

/** A runner of git in `repoRoot`, which must be a checkout the caller owns. */
export function createGitRunner(
  repoRoot: string, options: { env?: Readonly<Record<string, string | undefined>>; signal?: AbortSignal } = {},
): RunGit {
  return async (args, call = {}) => {
    const child = Bun.spawn(["git", ...args], {
      cwd: repoRoot,
      env: gitEnvironment(options.env ?? process.env, call.fetches === true),
      stdin: call.input === undefined ? "ignore" : new TextEncoder().encode(call.input),
      stdout: "pipe",
      stderr: "pipe",
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).arrayBuffer(),
      new Response(child.stderr).arrayBuffer(),
      child.exited,
    ]);
    return { stdout: STRICT_UTF8.decode(stdout), stderr: new TextDecoder().decode(stderr), code };
  };
}

/** Run one command and hand back what it printed, or raise a `GitCommandError`. */
export async function runGitChecked(run: RunGit, args: readonly string[], call?: GitCall): Promise<string> {
  const done = await run(args, call);
  if (done.code !== 0) throw new GitCommandError(args[0] ?? "command", done.code, done.stderr);
  return done.stdout;
}
