/** How are named base inputs and independently authorized output operations prepared? */
import { createHash } from "node:crypto";
import { chmod, lstat, mkdir, mkdtemp, open, realpath, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import {
  DeliveryPermittedPathsSchema, permitsDeliveryTarget, PreparedDeliveryBatchSchema,
} from "./safe-persist-data-contract";
import type { PreparedBatchOperation, PreparedDeliveryBatch } from "./safe-persist-data-contract";
import { checkControl, checkNamedCount, namedPath, PublisherBaseGit } from "./publisher-base-git";
import type { PublisherBaseControl, PublisherBaseLimits } from "./publisher-base-git";

export type PublisherWrite = { kind: "add" | "replace"; path: string; sourcePath: string };
export type PublisherPermissions = {
  add: readonly string[];
  replace: readonly string[];
  delete: readonly string[];
};
export type PublisherNamedFile = { path: string; bytes: Buffer; baseline: { mode: "100644"; oid: string } };

function within(root: string, target: string): boolean {
  const path = relative(root, target);
  return path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path);
}

async function sourceBytes(root: string, path: string, control: PublisherBaseControl, maxBytes: number): Promise<Buffer> {
  namedPath(path);
  let current = root;
  const parts = path.split("/");
  for (const [index, part] of parts.entries()) {
    checkControl(control);
    current = join(current, part);
    const info = await lstat(current);
    if (info.isSymbolicLink() || !(index === parts.length - 1 ? info.isFile() : info.isDirectory())) {
      throw new Error(`Output source is not a plain file: ${path}`);
    }
    if (index === parts.length - 1 && (info.size > maxBytes
      || (process.platform !== "win32" && (info.mode & 0o111) !== 0))) {
      throw new Error(`Output source exceeds limit or is executable: ${path}`);
    }
  }
  if (!within(root, await realpath(current))) throw new Error("Output source escapes scratch");
  const file = await open(current, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > maxBytes) throw new Error("Output source exceeds limit");
    const buffer = Buffer.alloc(info.size + 1);
    let length = 0;
    while (length < buffer.length) {
      checkControl(control);
      const read = await file.read(buffer, length, buffer.length - length, length);
      if (read.bytesRead === 0) break;
      length += read.bytesRead;
    }
    if (length !== info.size) throw new Error("Output source changed while reading");
    return buffer.subarray(0, length);
  } finally {
    await file.close();
  }
}

export class PublisherBaseSnapshot {
  private constructor(
    readonly git: PublisherBaseGit,
    private readonly control: PublisherBaseControl,
    readonly scratchRoot: string,
    readonly inputRoot: string,
    readonly outputRoot: string,
  ) {}

  get baseCommit(): string { return this.git.commit; }
  get repositoryRoot(): string { return this.git.repository; }

  withinBudget(control: PublisherBaseControl): PublisherBaseSnapshot {
    return new PublisherBaseSnapshot(
      this.git.withinBudget(control), control, this.scratchRoot, this.inputRoot, this.outputRoot,
    );
  }

  hasDirectory(path: string): Promise<boolean> { return this.git.hasDirectory(path); }

  listDayEntries(path: string) { return this.git.listDayEntries(path); }

  listNamedDayEntries(paths: readonly string[]) { return this.git.listNamedDayEntries(paths); }

  listDayFiles(path: string, suffix: ".json" | ".parquet"): Promise<string[]> {
    return this.git.listDayFiles(path, suffix);
  }

  static async create(input: {
    repository: string;
    scratchParent: string;
    control: PublisherBaseControl;
    limits: PublisherBaseLimits;
  }): Promise<PublisherBaseSnapshot> {
    if (!isAbsolute(input.scratchParent)) throw new Error("Scratch parent must be absolute");
    const git = await PublisherBaseGit.fetch(input.repository, input.control, input.limits);
    return this.fromGit(git, input.scratchParent, input.control);
  }

  static async fromCheckedOutCommit(input: {
    repository: string;
    expectedCommit: string;
    scratchParent: string;
    control: PublisherBaseControl;
    limits: PublisherBaseLimits;
  }): Promise<PublisherBaseSnapshot> {
    if (!isAbsolute(input.scratchParent)) throw new Error("Scratch parent must be absolute");
    const git = await PublisherBaseGit.fromCheckedOutCommit(
      input.repository, input.expectedCommit, input.control, input.limits,
    );
    return this.fromGit(git, input.scratchParent, input.control);
  }

  static async fromObservedMain(input: {
    repository: string;
    observedTip: string;
    scratchParent: string;
    control: PublisherBaseControl;
    limits: PublisherBaseLimits;
  }): Promise<PublisherBaseSnapshot> {
    if (!isAbsolute(input.scratchParent)) throw new Error("Scratch parent must be absolute");
    const git = await PublisherBaseGit.fromObservedMain(
      input.repository, input.observedTip, input.control, input.limits,
    );
    return this.fromGit(git, input.scratchParent, input.control);
  }

  private static async fromGit(
    git: PublisherBaseGit, scratchParent: string, control: PublisherBaseControl,
  ): Promise<PublisherBaseSnapshot> {
    if (!isAbsolute(scratchParent)) throw new Error("Scratch parent must be absolute");
    const parent = await realpath(scratchParent);
    const scratch = await mkdtemp(join(parent, "digest-publisher-"));
    try {
      await chmod(scratch, 0o700);
      const inputs = join(scratch, "inputs");
      const outputs = join(scratch, "outputs");
      await mkdir(inputs, { mode: 0o700 });
      await mkdir(outputs, { mode: 0o700 });
      checkControl(control);
      return new PublisherBaseSnapshot(git, control, scratch, inputs, outputs);
    } catch (error) {
      await rm(scratch, { recursive: true, force: true });
      throw error;
    }
  }

  async readNamed(paths: readonly string[]): Promise<Map<string, PublisherNamedFile | null>> {
    checkNamedCount(paths, this.git.limits);
    const result = new Map<string, PublisherNamedFile | null>();
    const entries = await this.git.entries(paths);
    const blobs = await this.git.readMany([...entries.values()].flatMap(entry => entry === null ? [] : [entry]));
    for (const path of paths) {
      const entry = entries.get(path);
      if (!entry) { result.set(path, null); continue; }
      result.set(path, { path, bytes: blobs.get(entry.oid)!, baseline: { mode: "100644", oid: entry.oid } });
    }
    return result;
  }

  async materializeNamed(paths: readonly string[]): Promise<Map<string, PublisherNamedFile | null>> {
    const files = await this.readNamed(paths);
    for (const [path, file] of files) {
      if (file === null) continue;
      await this.writeInput(path, file.bytes);
    }
    return files;
  }

  /** Writes files the base does not hold into the input tree, beside its named files. */
  async materializeFiles(files: readonly { path: string; bytes: Uint8Array }[]): Promise<void> {
    checkNamedCount(files.map(file => file.path), this.git.limits);
    for (const file of files) await this.writeInput(file.path, file.bytes);
  }

  private async writeInput(path: string, bytes: Uint8Array): Promise<void> {
    checkControl(this.control);
    const target = join(this.inputRoot, ...namedPath(path).split("/"));
    let parent = this.inputRoot;
    for (const part of path.split("/").slice(0, -1)) {
      parent = join(parent, part);
      try { await mkdir(parent, { mode: 0o700 }); } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
      const info = await lstat(parent);
      if (info.isSymbolicLink() || !info.isDirectory()) throw new Error("Input parent is not a directory");
    }
    await writeFile(target, bytes, { flag: "wx", mode: 0o600, signal: this.control.signal });
  }

  async prepare(input: {
    writes: readonly PublisherWrite[];
    deletions: readonly string[];
    permissions: PublisherPermissions;
  }): Promise<PreparedDeliveryBatch> {
    const targets = [...input.writes.map(write => write.path), ...input.deletions];
    checkNamedCount(targets, this.git.limits);
    checkNamedCount(input.writes.map(write => write.sourcePath), this.git.limits);
    const permissions = {
      add: DeliveryPermittedPathsSchema.parse(input.permissions.add),
      replace: DeliveryPermittedPathsSchema.parse(input.permissions.replace),
      delete: DeliveryPermittedPathsSchema.parse(input.permissions.delete),
    };
    for (const write of input.writes) {
      if (write.kind !== "add" && write.kind !== "replace") throw new Error("Invalid write kind");
      if (!permitsDeliveryTarget(write.path, permissions[write.kind])) throw new Error(`Unauthorized ${write.kind}: ${write.path}`);
    }
    for (const path of input.deletions) {
      if (!permitsDeliveryTarget(path, permissions.delete)) throw new Error(`Unauthorized delete: ${path}`);
    }
    const entries = await this.git.entries(targets);
    const operations: PreparedBatchOperation[] = [];
    let total = 0;
    for (const write of input.writes) {
      const entry = entries.get(write.path) ?? null;
      if (write.kind === "add" && entry !== null) throw new Error(`Immutable target already exists: ${write.path}`);
      const bytes = await sourceBytes(this.outputRoot, write.sourcePath, this.control, this.git.limits.maxFileBytes);
      total += bytes.length;
      if (total > this.git.limits.maxTotalBytes) throw new Error("Output files exceed total limit");
      const common = { path: write.path, source_path: write.sourcePath, sha256: createHash("sha256").update(bytes).digest("hex") };
      operations.push(write.kind === "add"
        ? { kind: "add", ...common }
        : { kind: "replace", ...common, baseline: entry === null ? null : { mode: "100644", oid: entry.oid } });
    }
    for (const path of input.deletions) {
      const entry = entries.get(path) ?? null;
      if (entry === null) throw new Error(`Delete target is absent: ${path}`);
      operations.push({ kind: "delete", path, baseline: { mode: "100644", oid: entry.oid } });
    }
    checkControl(this.control);
    return PreparedDeliveryBatchSchema.parse({ base_commit: this.baseCommit, operations });
  }

  async dispose(): Promise<void> {
    await rm(this.scratchRoot, { recursive: true, force: true });
  }
}
