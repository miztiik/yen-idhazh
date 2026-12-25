/** Which real git repositories do the Gardener's tests build: a bare origin, and a clone of it the way a wake clones? */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { makeFolder } from "./make-checkout";

// Git runs with no machine configuration to fall back on, so a developer's own settings - a signing key, a hook,
// an identity, line-ending conversion - cannot make a test pass or fail.
export type GitSandbox = Readonly<{ root: string; env: Record<string, string> }>;

export async function makeSandbox(): Promise<GitSandbox> {
  const root = await makeFolder("gardener-git-");
  const home = join(root, "home");
  mkdirSync(home);
  writeFileSync(join(home, "gitconfig"), "[core]\n\tlongpaths = true\n", "ascii");
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) {
    if (value !== undefined && !name.startsWith("GIT_") && !name.startsWith("GITHUB_")) env[name] = value;
  }
  Object.assign(env, {
    HOME: home, USERPROFILE: home, GIT_CONFIG_GLOBAL: join(home, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0",
  });
  return { root, env };
}

// The seed's author, so a commit a test makes is never taken for anyone's own.
const SEED_IDENTITY = ["-c", "user.name=Scripted Origin", "-c", "user.email=origin@example.invalid"];

/** One git command in `cwd` as the seed's author, raising with git's words on failure. */
export function git(sandbox: GitSandbox, cwd: string, ...args: string[]): string {
  const done = Bun.spawnSync(["git", ...SEED_IDENTITY, ...args], { cwd, env: sandbox.env, stdout: "pipe", stderr: "pipe" });
  if (done.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${done.stderr.toString()}`);
  return done.stdout.toString();
}

function write(root: string, relative: string, content: string | Uint8Array): void {
  const path = join(root, ...relative.split("/"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/**
 * A bare origin holding these files in one commit, as text or as bytes. Every file holds different bytes: git keeps equal files as
 * one object, and a file outside the checkout whose bytes matched one inside it would be in the clone after all.
 * The origin serves the filter a partial clone asks for, and the objects it asks for later.
 */
export function buildOrigin(sandbox: GitSandbox, files: Readonly<Record<string, string | Uint8Array>>): string {
  const seed = join(sandbox.root, "seed");
  mkdirSync(seed);
  git(sandbox, seed, "init", "--quiet", "-b", "main");
  for (const [relative, text] of Object.entries({ ".gitattributes": "* text=auto eol=lf\n", "README.md": "seed\n", ...files })) write(seed, relative, text);
  git(sandbox, seed, "add", "--all");
  git(sandbox, seed, "commit", "--quiet", "-m", "seed");
  const origin = join(sandbox.root, "origin.git");
  git(sandbox, sandbox.root, "clone", "--quiet", "--bare", seed, origin);
  git(sandbox, origin, "config", "uploadpack.allowFilter", "true");
  git(sandbox, origin, "config", "uploadpack.allowAnySHA1InWant", "true");
  return origin;
}

/** A full clone of the origin: every file is in it, so git prints every size. */
export function fullClone(sandbox: GitSandbox, origin: string, name: string): string {
  const checkout = join(sandbox.root, name);
  git(sandbox, sandbox.root, "clone", "--quiet", origin, checkout);
  return checkout;
}

/**
 * A wake's shard: a depth-1 partial clone of the origin whose checkout holds only `cone`. A `file://` address,
 * because a plain local clone copies every file and would hide a file the shard never downloaded.
 */
export function partialClone(sandbox: GitSandbox, origin: string, name: string, ...cone: string[]): string {
  const shard = join(sandbox.root, name);
  git(sandbox, sandbox.root, "clone", "--quiet", "--filter=blob:none", "--depth=1", "--sparse", pathToFileURL(origin).href, shard);
  git(sandbox, shard, "sparse-checkout", "set", "--cone", ...cone);
  git(sandbox, shard, "config", "index.sparse", "true");
  return shard;
}

// One download a partial clone starts for itself, as a `GIT_TRACE` log records it: a fetch handed the ids of the files it lacks.
const LAZY_FETCH = /run_command: .*fetch.*--filter=blob:none --stdin/;

/** How many downloads a partial clone started for itself, in a `GIT_TRACE` log. */
export function lazyFetches(trace: string): number {
  if (!existsSync(trace)) return 0;
  return readFileSync(trace, "utf8").split("\n").filter(line => LAZY_FETCH.test(line)).length;
}

/** GitHub's nonrecursive tree metadata, answered by the origin's own git objects, with every request kept. */
export function originTrees(sandbox: GitSandbox, origin: string, changes: { dropSizes?: boolean } = {}) {
  const asked: string[] = [];
  const read = async (treeId: string): Promise<unknown> => {
    asked.push(treeId);
    const members = git(sandbox, origin, "ls-tree", "-l", "-z", treeId).split("\0").filter(row => row !== "").map(row => {
      const [metadata = "", path = ""] = row.split("\t");
      const [mode = "", type = "", sha = "", size = ""] = metadata.split(/\s+/);
      return { mode, type, sha, path, ...(type === "blob" && changes.dropSizes !== true ? { size: Number(size) } : {}) };
    });
    return { sha: treeId, tree: members, truncated: false };
  };
  return { asked, read };
}
