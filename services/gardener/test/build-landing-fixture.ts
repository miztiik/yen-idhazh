/** Which real repositories, declarations and shard files do the landing tests build, and how is every git command held to the sandbox's settings? */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TaskPolicySchema } from "@idhazh/common-contracts";
import { parseLedgerCatalog } from "@idhazh/common-contracts/ledger-catalog";
import type { ShardTask } from "../src/decide-shard-claims";
import { landShardCommit, SHARD_LANDING_TASK_KEY } from "../src/land-shard-commit";
import type { LandShardCommitInput, ShardLanded } from "../src/land-shard-commit";
import { readLandingAuthority } from "../src/read-landing-authority";
import { buildOrigin, fullClone, git, makeSandbox, partialClone } from "./build-git-sandbox";
import type { GitSandbox } from "./build-git-sandbox";
import { plantFiles } from "./make-checkout";

// A landing starts a few dozen git processes. The budget is for a machine where starting one takes a second; on a quiet
// one a case takes a few seconds.
export const LANDING_TIMEOUT_MS = 180_000;

export const TODAY = "2026-09-27";
export const RECORD = "state/raw/gardener/2026/09/27/record.json";
export const AGED = "state/old/2026-01-01.txt";
export const KEPT = "state/old/2026-09-26.txt";
export const MESSAGE = `gardener: old on ${TODAY}`;
export const IDENTITY = { name: "Landing Fixture", email: "landing@example.test" };

// Every file holds different bytes, because git keeps equal files as one object. The retry waits are short, so a case
// that retries does not wait out the committed ones. The `.gitignore` is what makes a write one git would not stage.
export const SEEDED: Readonly<Record<string, string>> = {
  "config/data-delivery.json": `${JSON.stringify(IDENTITY)}\n`,
  "config/push-retry.json": `${JSON.stringify({ deadline_seconds: { default: 120 }, base_step_seconds: 0.01, ceiling_seconds: 0.02, ceiling_after: 2 })}\n`,
  ".gitignore": "*.skip\n",
  [AGED]: "aged\n",
  [KEPT]: "kept\n",
  "state/dir/a.txt": "a\n",
};

// A task that owns two plain folders, so a landing is held to declarations a case can read at a glance.
export const OLD_TASK: ShardTask = {
  name: "old",
  policy: TaskPolicySchema.parse({
    kind: "retention", lifecycle_status: "active", window: { unit: "days", value: 7 }, dry_run: false, max_deletes_per_run: null,
    owns: ["state/old", "state/dir"],
  }),
  ownedLedgers: [],
};

const REPO_ROOT = fileURLToPath(new URL("../../..", import.meta.url));
// The registry the repository commits, so the Gardener's own record folder is the one a shard really files into.
export const CATALOG = parseLedgerCatalog(JSON.parse(readFileSync(join(REPO_ROOT, "config", "ledgers.json"), "utf8")));

// A pre-receive hook that moves main to the next of another writer's prepared commits, `refs/race/<n>` on the n-th push,
// and then refuses that push: on every try another writer lands first. It steps out of the quarantine the pushed objects
// wait in, because git refuses a ref update from inside it.
export const MOVE_MAIN_THEN_REFUSE = [
  'race=$(( $(cat "$GIT_DIR/race-count" 2>/dev/null || echo 0) + 1 ))',
  'echo "$race" > "$GIT_DIR/race-count"',
  "unset GIT_QUARANTINE_PATH GIT_OBJECT_DIRECTORY GIT_ALTERNATE_OBJECT_DIRECTORIES",
  'git update-ref refs/heads/main "refs/race/$race" || exit 2',
  "exit 1",
].join("\n");
// The same, once: the first push loses to another writer, and every later one is let through.
export const MOVE_MAIN_ONCE_THEN_REFUSE = ['if [ -f "$GIT_DIR/raced" ]; then exit 0; fi', 'touch "$GIT_DIR/raced"', MOVE_MAIN_THEN_REFUSE].join("\n");

// The settings that make git read nothing of the machine, and the variables that would point it elsewhere.
const HELD = ["HOME", "USERPROFILE", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM", "GIT_TERMINAL_PROMPT"] as const;

/**
 * Hold this process's git to the sandbox's settings until the returned function is called. data-delivery starts its git
 * commands with this process's own environment and takes none, so a test that runs a landing sets the environment here,
 * where a developer's own configuration - a signing key, an identity, line-ending conversion - cannot reach it.
 */
function holdProcessGitToSandbox(sandbox: GitSandbox): () => void {
  const saved = Object.entries(process.env).filter(([name]) => name.startsWith("GIT_") || (HELD as readonly string[]).includes(name));
  for (const [name] of saved) delete process.env[name];
  for (const name of HELD) process.env[name] = sandbox.env[name] ?? "";
  return () => {
    for (const name of Object.keys(process.env)) if (name.startsWith("GIT_")) delete process.env[name];
    for (const name of HELD) delete process.env[name];
    for (const [name, value] of saved) if (value !== undefined) process.env[name] = value;
  };
}

/** A shard's two repositories: the bare origin it lands on and the checkout it ran in. */
export type LandingShard = Readonly<{ origin: string; checkout: string }>;

export type ShardWork = Readonly<{
  written: readonly string[]; deleted?: readonly string[]; record?: string; evidence?: LandShardCommitInput["evidence"];
}>;

export type LandingOptions = Readonly<{
  // The most pushes the landing may make.
  attempts?: number;
  // The commit the shard says it ran on, when it is not the checkout's own.
  revision?: string;
  // The files the commit listing held, when they are not just the files deleted.
  listed?: ReadonlySet<string>;
  // The tasks the shard ran, when they are not the fixture's own.
  tasks?: readonly ShardTask[];
  // A file for `GIT_TRACE`, which git writes every command it starts to.
  trace?: string;
}>;

export class LandingWorld {
  private made = 0;

  private constructor(readonly sandbox: GitSandbox, private readonly template: string, private readonly release: () => void) {}

  /** One sandbox, and an origin holding these files that every shard of the world copies. */
  static async create(files: Readonly<Record<string, string | Uint8Array>> = SEEDED): Promise<LandingWorld> {
    const sandbox = await makeSandbox();
    const release = holdProcessGitToSandbox(sandbox);
    return new LandingWorld(sandbox, buildOrigin(sandbox, files), release);
  }

  private copyOrigin(): string {
    const origin = join(this.sandbox.root, `origin-${this.made += 1}.git`);
    cpSync(this.template, origin, { recursive: true });
    return origin;
  }

  /** A private copy of the origin, and a full clone of it where the shard's tasks ran. */
  shard(): LandingShard {
    const origin = this.copyOrigin();
    return { origin, checkout: fullClone(this.sandbox, origin, `checkout-${this.made}`) };
  }

  /** The same, with a depth-one partial clone that holds only these folders, as a wake's shard does. */
  partialShard(...cone: string[]): LandingShard {
    const origin = this.copyOrigin();
    return { origin, checkout: partialClone(this.sandbox, origin, `checkout-${this.made}`, ...cone) };
  }

  git(cwd: string, ...args: string[]): string {
    return git(this.sandbox, cwd, ...args);
  }

  /** The tip of main on the origin. */
  tip(shard: LandingShard): string {
    return this.git(shard.origin, "rev-parse", "main").trim();
  }

  /** A file of main on the origin, or null when main holds none there. */
  onOrigin(shard: LandingShard, path: string): string | null {
    try {
      return this.git(shard.origin, "show", `main:${path}`);
    } catch {
      return null;
    }
  }

  revisionOf(shard: LandingShard): string {
    return this.git(shard.checkout, "rev-parse", "HEAD").trim();
  }

  async plant(shard: LandingShard, files: Readonly<Record<string, string>>): Promise<void> {
    await plantFiles(shard.checkout, files);
  }

  remove(shard: LandingShard, ...paths: string[]): void {
    for (const path of paths) rmSync(join(shard.checkout, ...path.split("/")), { force: true, recursive: true });
  }

  /** Another writer's commit on top of main, made in a clone of the origin and pushed to `ref`. Returns the commit. */
  advance(shard: LandingShard, changes: { write?: Readonly<Record<string, string>>; remove?: readonly string[] }, subject: string, ref = "refs/heads/main"): string {
    const writer = fullClone(this.sandbox, shard.origin, `writer-${this.made += 1}`);
    for (const [path, text] of Object.entries(changes.write ?? {})) {
      mkdirSync(dirname(join(writer, ...path.split("/"))), { recursive: true });
      writeFileSync(join(writer, ...path.split("/")), text, "utf8");
    }
    for (const path of changes.remove ?? []) rmSync(join(writer, ...path.split("/")), { force: true });
    this.git(writer, "add", "--all");
    this.git(writer, "commit", "--quiet", "-m", subject);
    this.git(writer, "push", "--quiet", "origin", `HEAD:${ref}`);
    return this.git(writer, "rev-parse", "HEAD").trim();
  }

  /** Commits stacked on main by another writer, each pushed to `refs/race/<n>` for a hook to move main to. */
  race(shard: LandingShard, count: number): string[] {
    const writer = fullClone(this.sandbox, shard.origin, `racer-${this.made += 1}`);
    const commits: string[] = [];
    for (let race = 1; race <= count; race += 1) {
      mkdirSync(join(writer, "docs"), { recursive: true });
      writeFileSync(join(writer, "docs", `race-${race}.md`), `writer ${race}\n`, "utf8");
      this.git(writer, "add", "--all");
      this.git(writer, "commit", "--quiet", "-m", `writer ${race} landed`);
      this.git(writer, "push", "--quiet", "origin", `HEAD:refs/race/${race}`);
      commits.push(this.git(writer, "rev-parse", "HEAD").trim());
    }
    return commits;
  }

  /** A hook of the origin, which runs in git's own shell whatever the machine is. */
  hook(shard: LandingShard, name: string, body: string): void {
    const path = join(shard.origin, "hooks", name);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `#!/bin/sh\n${body}\n`, { encoding: "ascii", mode: 0o755 });
  }

  /** Land what this shard did, under the committed authority the shard's own checkout holds. */
  async land(shard: LandingShard, work: ShardWork, options: LandingOptions = {}): Promise<ShardLanded> {
    const authority = await readLandingAuthority(shard.checkout, { taskKey: SHARD_LANDING_TASK_KEY, maxPushes: options.attempts ?? 6 });
    const deleted = work.deleted ?? [];
    const traced = options.trace === undefined ? undefined : process.env.GIT_TRACE;
    if (options.trace !== undefined) process.env.GIT_TRACE = options.trace;
    try {
      return await landShardCommit({
        root: shard.checkout, revision: options.revision ?? this.revisionOf(shard), today: TODAY, tasks: options.tasks ?? [OLD_TASK], catalog: CATALOG,
        record: work.record ?? RECORD, written: work.written, deleted, listed: options.listed ?? new Set(deleted), authority,
        ...(work.evidence === undefined ? {} : { evidence: work.evidence }),
      });
    } finally {
      if (options.trace !== undefined) {
        if (traced === undefined) delete process.env.GIT_TRACE;
        else process.env.GIT_TRACE = traced;
      }
    }
  }

  /** Give the process its own environment back. The folders are removed with the other test folders. */
  close(): void {
    this.release();
  }
}
