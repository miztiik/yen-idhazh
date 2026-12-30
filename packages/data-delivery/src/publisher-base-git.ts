/** How does the publisher read exact files from verified Git revisions? */
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { realpath } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
import { DeliveryPathSchema } from "./safe-persist-data-contract";
import { readPublisherGitBlobs } from "./read-publisher-git-blobs";

const exec = promisify(execFile);
const objectId = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
// CreateProcessW limits one command line to 32,767 UTF-16 code units.
const WINDOWS_COMMAND_LINE_LIMIT = 32_767;
const environmentKeys = [
  "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_INDEX_VERSION",
  "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_PREFIX",
];

export type PublisherBaseLimits = {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
};
export type PublisherDayEntry = { path: string; mode: string; type: string };
export type PublisherBaseControl = {
  deadline: number;
  signal?: AbortSignal;
};
export type BaseEntry = { mode: string; type: string; oid: string };

export function checkControl(control: PublisherBaseControl): number {
  control.signal?.throwIfAborted();
  const remaining = Math.ceil(control.deadline - performance.now());
  if (!Number.isFinite(remaining) || remaining <= 0) throw new Error("Publisher base deadline exhausted");
  return remaining;
}

export function checkLimits(limits: PublisherBaseLimits): void {
  for (const value of Object.values(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) throw new Error("Invalid publisher base limit");
  }
}

export function namedPath(path: string): string {
  return DeliveryPathSchema.parse(path);
}

export function checkNamedCount(paths: readonly string[], limits: PublisherBaseLimits): void {
  if (paths.length > limits.maxFiles || new Set(paths).size !== paths.length) {
    throw new Error("Named publisher paths exceed limits or contain duplicates");
  }
  for (const path of paths) namedPath(path);
}

function* gitPathChunks(paths: Iterable<string>, commit: string): Iterable<string[]> {
  const overhead = commit.length + 1024;
  let chunk: string[] = [];
  let length = overhead;
  for (const path of paths) {
    // Quoting can double each input character; keep the whole command below the OS limit.
    const cost = path.length * 2 + 3;
    if (overhead + cost >= WINDOWS_COMMAND_LINE_LIMIT) throw new Error("Named Git path exceeds command limit");
    if (length + cost >= WINDOWS_COMMAND_LINE_LIMIT) {
      yield chunk;
      chunk = [];
      length = overhead;
    }
    chunk.push(path);
    length += cost;
  }
  if (chunk.length > 0) yield chunk;
}

function readTreeEntries(output: Buffer): (BaseEntry & { path: string })[] {
  if (output.length === 0) return [];
  const text = new TextDecoder("utf-8", { fatal: true }).decode(output);
  if (!text.endsWith("\0")) throw new Error("Invalid Git tree listing");
  return text.slice(0, -1).split("\0").map(line => {
    const match = /^(100644|100755|120000|040000|160000) (blob|tree|commit) ([a-f0-9]{40}|[a-f0-9]{64})\t([\s\S]+)$/.exec(line);
    if (!match) throw new Error("Unexpected Git tree entry");
    return { mode: match[1]!, type: match[2]!, oid: match[3]!, path: match[4]! };
  });
}

export class PublisherBaseGit {
  private readonly treeEntries = new Map<string, BaseEntry | null>();

  private constructor(
    readonly repository: string,
    readonly commit: string,
    private readonly control: PublisherBaseControl,
    readonly limits: PublisherBaseLimits,
    private readonly allowLazyFetch: boolean,
  ) {}

  private static async git(
    repository: string, args: string[], control: PublisherBaseControl, maxBuffer: number, lazyFetch = false,
    input?: Buffer,
  ): Promise<Buffer> {
    const env: NodeJS.ProcessEnv = {
      ...process.env, GIT_LITERAL_PATHSPECS: "1", GIT_NO_REPLACE_OBJECTS: "1",
      GIT_NO_LAZY_FETCH: "1", GIT_TERMINAL_PROMPT: "0",
    };
    for (const key of environmentKeys) delete env[key];
    if (lazyFetch) delete env.GIT_NO_LAZY_FETCH;
    let result: Awaited<ReturnType<typeof exec>>;
    try {
      const command = exec("git", args, {
        cwd: repository, env, encoding: "buffer", timeout: checkControl(control),
        signal: control.signal, maxBuffer, windowsHide: true, killSignal: "SIGKILL",
      });
      if (input === undefined) result = await command;
      else {
        const writing = new Promise<void>((resolve, reject) => {
          const stdin = command.child.stdin;
          if (stdin === null) {
            command.child.kill("SIGKILL");
            reject(new Error("Git batch has no input stream"));
            return;
          }
          stdin.once("error", error => {
            command.child.kill("SIGKILL");
            reject(error);
          });
          stdin.end(input, resolve);
        });
        const [executed, sent] = await Promise.allSettled([command, writing]);
        if (executed.status === "rejected") throw executed.reason;
        if (sent.status === "rejected") throw sent.reason;
        result = executed.value;
      }
    } catch {
      checkControl(control);
      throw new Error(`Git ${args[0] ?? "operation"} failed`);
    }
    checkControl(control);
    return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout);
  }

  private run(args: string[], maxBuffer = 1024 * 1024, lazyFetch = false, input?: Buffer): Promise<Buffer> {
    return PublisherBaseGit.git(this.repository, args, this.control, maxBuffer, lazyFetch, input);
  }

  private static async checkOrigin(run: (args: string[]) => Promise<Buffer>): Promise<string> {
    const fetchUrl = (await run(["remote", "get-url", "--all", "origin"])).toString();
    const pushUrl = (await run(["remote", "get-url", "--push", "--all", "origin"])).toString();
    if (!/^[^\r\n]+\r?\n$/.test(fetchUrl) || fetchUrl !== pushUrl) {
      throw new Error("Fetch and push authority must match");
    }
    return fetchUrl.replace(/\r?\n$/, "");
  }

  async validateOrigin(): Promise<void> {
    await this.readVerifiedOrigin();
  }

  readVerifiedOrigin(): Promise<string> {
    return PublisherBaseGit.checkOrigin(args => this.run(args));
  }

  private static async openRepository(
    repository: string, control: PublisherBaseControl, limits: PublisherBaseLimits,
  ) {
    checkControl(control);
    checkLimits(limits);
    if (!isAbsolute(repository)) throw new Error("Repository must be absolute");
    const root = await realpath(repository);
    const run = (args: string[], input?: Buffer) =>
      PublisherBaseGit.git(root, args, control, 1024 * 1024, false, input);
    const top = (await run(["rev-parse", "--show-toplevel"])).toString().trim();
    if (await realpath(top) !== root) throw new Error("Repository must be the worktree root");
    return { root, run };
  }

  static async fromCheckedOutCommit(
    repository: string, expectedCommit: string, control: PublisherBaseControl, limits: PublisherBaseLimits,
  ): Promise<PublisherBaseGit> {
    if (!objectId.test(expectedCommit)) throw new Error("A full checked-out commit is required");
    const { root, run } = await PublisherBaseGit.openRepository(repository, control, limits);
    const commit = (await run(["rev-parse", "--verify", "HEAD^{commit}"])).toString().trim();
    if (commit !== expectedCommit) throw new Error("Checked-out commit differs from the trusted revision");
    return new PublisherBaseGit(root, commit, control, limits, false);
  }

  /** The revision comes from admitted source evidence, never from a route argument. */
  static async fromVerifiedSourceRevision(
    repository: string, revision: string, control: PublisherBaseControl, limits: PublisherBaseLimits,
  ): Promise<PublisherBaseGit> {
    if (!objectId.test(revision)) throw new Error("A full source revision is required");
    const { root, run } = await PublisherBaseGit.openRepository(repository, control, limits);
    const observed = (await run(
      ["cat-file", "--batch-check=%(objectname) %(objecttype)"], Buffer.from(`${revision}\n`),
    )).toString().trim();
    if (observed !== `${revision} commit`) {
      if (observed !== `${revision} missing`) throw new Error("Source revision is not a commit");
      await PublisherBaseGit.checkOrigin(run);
      const ref = `refs/digest-publisher-fetch/${randomUUID()}`;
      try {
        try {
          await run(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--refmap=", "--no-recurse-submodules", "--depth=1",
            "--filter=blob:none", "origin", `${revision}:${ref}`]);
        } catch (error) {
          checkControl(control);
          throw new Error(`Cannot read admitted source revision ${revision} from origin`, { cause: error });
        }
        const fetched = (await run(["rev-parse", "--verify", `${ref}^{commit}`])).toString().trim();
        if (fetched !== revision) throw new Error("Fetched commit differs from the admitted source revision");
      } finally {
        await PublisherBaseGit.git(root, ["update-ref", "--no-deref", "-d", ref],
          { deadline: performance.now() + 30_000 }, 1024 * 1024);
      }
    }
    return new PublisherBaseGit(root, revision, control, limits, true);
  }

  static async fetch(
    repository: string, control: PublisherBaseControl, limits: PublisherBaseLimits,
  ): Promise<PublisherBaseGit> {
    const { root, run } = await PublisherBaseGit.openRepository(repository, control, limits);
    await PublisherBaseGit.checkOrigin(run);
    const ref = `refs/digest-publisher-fetch/${randomUUID()}`;
    let commit: string;
    try {
      await run(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--refmap=",
        "origin", `refs/heads/main:${ref}`]);
      commit = (await run(["rev-parse", "--verify", `${ref}^{commit}`])).toString().trim();
      if (!objectId.test(commit)) throw new Error("Invalid fetched commit");
    } finally {
      // Ref cleanup is independent of cancellation so a cancelled fetch leaves no private ref.
      await PublisherBaseGit.git(root, ["update-ref", "--no-deref", "-d", ref],
        { deadline: performance.now() + 30_000 }, 1024 * 1024);
    }
    return new PublisherBaseGit(root, commit, control, limits, true);
  }

  static async fromObservedMain(
    repository: string, observedTip: string, control: PublisherBaseControl, limits: PublisherBaseLimits,
  ): Promise<PublisherBaseGit> {
    if (!objectId.test(observedTip)) throw new Error("A full observed publication revision is required");
    const main = await PublisherBaseGit.fetch(repository, control, limits);
    if (observedTip === main.commit) return main;
    const commit = (await main.run(["rev-parse", "--verify", `${observedTip}^{commit}`])).toString().trim();
    if (commit !== observedTip) throw new Error("Observed publication revision is not a commit");
    await main.run(["merge-base", "--is-ancestor", observedTip, main.commit]);
    return new PublisherBaseGit(main.repository, observedTip, control, limits, true);
  }

  withinBudget(control: PublisherBaseControl): PublisherBaseGit {
    const signals = [this.control.signal, control.signal].filter((signal): signal is AbortSignal => signal !== undefined);
    return new PublisherBaseGit(this.repository, this.commit, {
      deadline: Math.min(this.control.deadline, control.deadline),
      signal: AbortSignal.any(signals),
    }, this.limits, this.allowLazyFetch);
  }

  async atPinnedCommit(expected: string): Promise<PublisherBaseGit> {
    if (!objectId.test(expected)) throw new Error("A full pinned commit is required");
    const commit = (await this.run(["rev-parse", "--verify", `${expected}^{commit}`])).toString().trim();
    if (commit !== expected) throw new Error("Pinned revision is not a commit");
    return new PublisherBaseGit(this.repository, commit, this.control, this.limits, this.allowLazyFetch);
  }

  async requireAncestor(revision: string): Promise<void> {
    if (!objectId.test(revision)) throw new Error("A full publication revision is required");
    await this.run(["merge-base", "--is-ancestor", revision, this.commit]);
  }

  private async lookup(path: string, kind: "file" | "directory"): Promise<BaseEntry | null> {
    return (await this.namedEntries([path], kind)).get(path) ?? null;
  }

  entry(path: string): Promise<BaseEntry | null> {
    return this.lookup(path, "file");
  }

  entries(paths: readonly string[]): Promise<Map<string, BaseEntry | null>> {
    return this.namedEntries(paths, "file");
  }

  private async namedEntries(
    paths: readonly string[], kind: "file" | "directory",
  ): Promise<Map<string, BaseEntry | null>> {
    checkControl(this.control);
    checkNamedCount(paths, this.limits);
    const levels = new Map<number, Set<string>>();
    for (const path of paths) {
      const parts = path.split("/");
      for (let depth = 1; depth <= parts.length; depth++) {
        const names = levels.get(depth) ?? new Set<string>();
        names.add(parts.slice(0, depth).join("/"));
        levels.set(depth, names);
      }
    }
    const found = this.treeEntries;
    for (const [depth, names] of levels) {
      const reachable = [...names].filter(name => {
        if (found.has(name)) return false;
        if (depth === 1) return true;
        const parent = found.get(name.slice(0, name.lastIndexOf("/")));
        return parent?.mode === "040000" && parent.type === "tree";
      });
      for (const chunk of gitPathChunks(reachable, this.commit)) {
        const allowed = new Set(chunk);
        const seen = new Set<string>();
        const maxBuffer = Math.max(1024, chunk.reduce(
          (sum, path) => sum + Buffer.byteLength(path) + this.commit.length + 20, 0,
        ));
        const output = await this.run(["ls-tree", "-z", this.commit, "--", ...chunk], maxBuffer);
        for (const { path, ...entry } of readTreeEntries(output)) {
          if (!allowed.has(path) || seen.has(path)) {
            throw new Error("Unexpected named Git entry");
          }
          seen.add(path);
          found.set(path, entry);
        }
        for (const path of chunk) if (!seen.has(path)) found.set(path, null);
      }
    }
    const result = new Map<string, BaseEntry | null>();
    for (const path of paths) {
      const parts = path.split("/");
      let missing = false;
      for (let depth = 1; depth < parts.length; depth++) {
        const parent = found.get(parts.slice(0, depth).join("/"));
        if (!parent) { missing = true; break; }
        if (parent.mode !== "040000" || parent.type !== "tree") {
          throw new Error(`Non-directory base parent: ${path}`);
        }
      }
      const entry = missing ? undefined : found.get(path);
      if (entry && kind === "file" && (entry.mode !== "100644" || entry.type !== "blob")) {
        throw new Error(`Base entry is not a plain file: ${path}`);
      }
      if (entry && kind === "directory" && (entry.mode !== "040000" || entry.type !== "tree")) {
        throw new Error(`Base entry is not a directory: ${path}`);
      }
      result.set(path, entry ?? null);
    }
    return result;
  }

  async hasDirectory(path: string): Promise<boolean> {
    return (await this.lookup(path, "directory")) !== null;
  }

  private async listDirectory(path: string): Promise<{ name: string; mode: string; type: string }[]> {
    const directory = await this.lookup(path, "directory");
    if (directory === null) return [];
    const output = await this.run(["ls-tree", "-z", directory.oid], this.limits.maxTotalBytes, this.allowLazyFetch);
    return readTreeEntries(output).map(({ path: name, mode, type }) => {
      if (name.includes("/")) throw new Error("Unexpected Git directory entry");
      return { name, mode, type };
    });
  }

  /** List immediate members of explicit directories without a Git walk per date. */
  async listNamedDayEntries(paths: readonly string[]): Promise<Map<string, PublisherDayEntry[]>> {
    const result = new Map<string, PublisherDayEntry[]>(paths.map(path => [namedPath(path), []]));
    if (result.size !== paths.length) throw new Error("Named publisher directories contain duplicates");
    for (let start = 0; start < paths.length; start += this.limits.maxFiles) {
      const directories = await this.namedEntries(paths.slice(start, start + this.limits.maxFiles), "directory");
      const present = [...directories].flatMap(([path, entry]) => entry === null ? [] : [`${path}/`]);
      for (const chunk of gitPathChunks(present, this.commit)) {
        const allowed = new Set(chunk.map(path => path.slice(0, -1)));
        const seen = new Set<string>();
        const output = await this.run(["ls-tree", "-z", this.commit, "--", ...chunk],
          this.limits.maxTotalBytes, this.allowLazyFetch);
        for (const { path, mode, type } of readTreeEntries(output)) {
          const parent = path.slice(0, path.lastIndexOf("/"));
          const entries = result.get(parent);
          if (!allowed.has(parent) || entries === undefined || seen.has(path)) {
            throw new Error("Unexpected Git directory entry");
          }
          if (entries.length >= this.limits.maxFiles) throw new Error("Named publisher paths exceed limits");
          seen.add(path);
          entries.push({ path: namedPath(path), mode, type });
        }
      }
    }
    return result;
  }

  async listDayEntries(path: string): Promise<PublisherDayEntry[]> {
    return (await this.listNamedDayEntries([path])).get(path)!;
  }

  /** Read only the matching file names directly under one named day directory. */
  async listDayFiles(path: string, suffix: ".json" | ".parquet"): Promise<string[]> {
    if (suffix !== ".json" && suffix !== ".parquet") throw new Error("Unsupported day file format");
    const names: string[] = [];
    for (const entry of await this.listDirectory(path)) {
      if (!entry.name.endsWith(suffix)) continue;
      if (entry.mode !== "100644" || entry.type !== "blob") {
        throw new Error("Named day entry is not a plain file");
      }
      names.push(namedPath(`${path}/${entry.name}`));
      if (names.length > this.limits.maxFiles) throw new Error("Named publisher paths exceed limits");
    }
    return names;
  }

  async read(entry: BaseEntry, maxBytes = this.limits.maxFileBytes): Promise<Buffer> {
    return (await this.readMany([entry], maxBytes)).get(entry.oid)!;
  }

  readMany(
    entries: readonly BaseEntry[], maxFileBytes = this.limits.maxFileBytes,
    expectedBytes?: ReadonlyMap<string, number>,
  ): Promise<Map<string, Buffer>> {
    return readPublisherGitBlobs(entries, {
      ...this.limits, maxFileBytes: Math.min(maxFileBytes, this.limits.maxFileBytes),
    }, (args, input, maxBytes) =>
      this.run(args, maxBytes, this.allowLazyFetch, input), expectedBytes);
  }
}
