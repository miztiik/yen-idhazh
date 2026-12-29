/** How does one git command run for the history rewrite: no shell, an explicit minimal environment, and a failure that names only its subcommand? */
import { resolve } from "node:path";
import { CommitShaSchema } from "@idhazh/common-contracts";
import { writeLogText } from "@idhazh/common-contracts/write-log-line";

// The remote and the branch the history job rewrites. Protocol names and not knobs: the job's checkout
// action names its remote `origin`, and the one branch the repository publishes from is `main`.
export const HISTORY_REMOTE = "origin";
export const HISTORY_BRANCH = "main";
export const HISTORY_REF = `refs/heads/${HISTORY_BRANCH}`;

// Every subcommand this rewrite runs. The list is closed, so the text of a failure, which names the
// subcommand, can only ever hold one of these words and never anything read from a repository.
export const GIT_SUBCOMMANDS = [
  "add", "cat-file", "commit", "commit-tree", "diff", "fetch", "for-each-ref", "log", "ls-remote", "merge-base", "push",
  "rev-list", "rev-parse", "reset", "status",
] as const;
export type GitSubcommand = (typeof GIT_SUBCOMMANDS)[number];

/** A git command ended with a code the rewrite cannot go on from. It carries the subcommand and the code, never git's words. */
export class HistoryGitFailure extends Error {
  constructor(readonly subcommand: GitSubcommand, readonly exitCode: number) {
    super(`git ${subcommand} failed with exit code ${exitCode}`);
    this.name = "HistoryGitFailure";
  }
}

/** A git command succeeded and printed something the rewrite cannot read. Nothing it printed is kept. */
export class HistoryGitOutputRefused extends Error {
  constructor(readonly subcommand: GitSubcommand) {
    super(`git ${subcommand} printed output this program cannot read`);
    this.name = "HistoryGitOutputRefused";
  }
}

// What git needs from the machine to find itself, its configuration, its temporary files and its network,
// by name. Nothing else is passed on, so a variable the runner set for another program (GIT_DIR,
// GIT_INDEX_FILE, GIT_CONFIG_COUNT, GIT_AUTHOR_NAME and the like) cannot point a command of a rewrite at
// another repository, change its configuration or sign it. Names are compared in upper case because
// Windows spells the same variable `Path` and `PATH`.
const MACHINE_VARIABLES: ReadonlySet<string> = new Set([
  "PATH", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "XDG_CONFIG_HOME", "SYSTEMROOT", "WINDIR", "COMSPEC",
  "PATHEXT", "TEMP", "TMP", "TMPDIR", "HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "SSL_CERT_FILE",
  "SSL_CERT_DIR",
]);

// Set on every command: a recorded path is a path and never a pattern, a replace ref cannot change which
// commit is read, and no prompt can wait for a person in a job that has none.
const FIXED_VARIABLES = {
  GIT_LITERAL_PATHSPECS: "1",
  GIT_NO_REPLACE_OBJECTS: "1",
  GIT_TERMINAL_PROMPT: "0",
} as const;

const VARIABLE_NAME = /^[A-Z][A-Z0-9_]*$/;

export type GitCall = {
  readonly subcommand: GitSubcommand;
  readonly args?: readonly string[];
  // Identity and dates for the commands that make a commit.
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: Uint8Array;
  // Only a command that talks to the remote may download objects it lacks; every other one is held to
  // what the clone has.
  readonly network?: boolean;
  // Hand git's own words to the diagnostic sink whatever the exit code: the push a person reads when it fails.
  readonly forwardOutput?: boolean;
};

export type GitRun = { readonly code: number; readonly stdout: Uint8Array };

export type HistoryGit = {
  /** The exit code is the caller's to judge: some commands answer a question by failing. */
  readonly attempt: (call: GitCall) => Promise<GitRun>;
  /** The output of a command that must succeed; a failure throws `HistoryGitFailure`. */
  readonly require: (call: GitCall) => Promise<Uint8Array>;
  /** The text of a command that must succeed. */
  readonly readText: (call: GitCall) => Promise<string>;
};

export type HistoryGitOptions = {
  // The checkout that is rewritten. Data only: nothing is read from it to run.
  readonly repo: string;
  // Variables handed to every command on purpose, over the minimal base. A test that must not see the
  // machine's own git configuration passes the variables that relocate it here.
  readonly environment?: Readonly<Record<string, string>>;
  // Where git's own words go when a command fails or a push ends. Never into an error. The default is the
  // step log.
  readonly writeDiagnostic?: (text: string) => void;
};

/** The environment one command runs in: the machine's few named variables, the fixed ones, the caller's, then the call's. */
export function buildHistoryGitEnvironment(
  machine: Readonly<Record<string, string | undefined>>,
  extra: Readonly<Record<string, string>>,
  call: Pick<GitCall, "env" | "network">,
): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const [name, value] of Object.entries(machine)) {
    if (value !== undefined && MACHINE_VARIABLES.has(name.toUpperCase())) environment[name] = value;
  }
  Object.assign(environment, FIXED_VARIABLES);
  if (call.network !== true) environment.GIT_NO_LAZY_FETCH = "1";
  return Object.assign(environment, extra, call.env);
}

function requireVariables(variables: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
  for (const [name, value] of Object.entries(variables)) {
    if (!VARIABLE_NAME.test(name) || value.includes("\0")) throw new RangeError("a git environment variable is not a plain name and value");
  }
  return variables;
}

/** Read what a command printed as UTF-8 text, refusing bytes that are not text. */
export function decodeGitText(bytes: Uint8Array, subcommand: GitSubcommand): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new HistoryGitOutputRefused(subcommand);
  }
}

/** Read one commit id off the first line a command printed, refusing anything that is not one. */
export function readCommitSha(text: string, subcommand: GitSubcommand): string {
  const parsed = CommitShaSchema.safeParse(text.trim());
  if (!parsed.success) throw new HistoryGitOutputRefused(subcommand);
  return parsed.data;
}

/** Open one checkout for the commands of a rewrite. */
export function createHistoryGit(options: HistoryGitOptions): HistoryGit {
  const cwd = resolve(options.repo);
  const extra = requireVariables(options.environment ?? {});
  const forward = (stderr: Uint8Array): void => {
    if (stderr.byteLength === 0) return;
    const text = new TextDecoder().decode(stderr);
    if (options.writeDiagnostic === undefined) writeLogText(text);
    else options.writeDiagnostic(text);
  };

  async function run(call: GitCall): Promise<GitRun & { readonly stderr: Uint8Array }> {
    const child = Bun.spawn(["git", call.subcommand, ...(call.args ?? [])], {
      cwd,
      env: buildHistoryGitEnvironment(process.env, extra, call),
      stdin: call.input === undefined ? "ignore" : "pipe",
      stdout: "pipe",
      stderr: "pipe",
    });
    if (call.input !== undefined) {
      if (child.stdin === undefined || child.stdin === null) throw new HistoryGitOutputRefused(call.subcommand);
      child.stdin.write(call.input);
      child.stdin.end();
    }
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).arrayBuffer(),
      new Response(child.stderr).arrayBuffer(),
      child.exited,
    ]);
    return { code, stdout: new Uint8Array(stdout), stderr: new Uint8Array(stderr) };
  }

  async function requireOutput(call: GitCall): Promise<Uint8Array> {
    const done = await run(call);
    if (done.code !== 0) {
      forward(done.stderr);
      throw new HistoryGitFailure(call.subcommand, done.code);
    }
    return done.stdout;
  }

  return {
    async attempt(call) {
      const done = await run(call);
      if (call.forwardOutput === true) forward(done.stderr);
      return { code: done.code, stdout: done.stdout };
    },
    require: requireOutput,
    async readText(call) {
      return decodeGitText(await requireOutput(call), call.subcommand);
    },
  };
}
