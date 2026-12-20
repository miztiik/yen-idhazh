import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { commitPreparedBatch, PreparedBatchDeliveryError } from "@idhazh/data-delivery";
import { PublisherBaseSnapshot } from "../src/publisher-base-snapshot";

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

test("prepares exact-base operations from a private fetched snapshot and rebuilds on movement", async () => {
  const root = await mkdtemp(join(process.cwd(), "publisher-base-test-"));
  const remote = join(root, "origin.git");
  const repo = join(root, "repo");
  const snapshots: PublisherBaseSnapshot[] = [];
  try {
    git(root, "init", "--bare", remote);
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", remote);
    await mkdir(join(repo, "data"));
    await writeFile(join(repo, "data", "mutable"), "old");
    await writeFile(join(repo, "data", "delete"), "remove");
    await writeFile(join(repo, "data", "immutable"), "fixed");
    await mkdir(join(repo, "data", "fragments"));
    await writeFile(join(repo, "data", "fragments", "one.json"), "{}");
    await writeFile(join(repo, "data", "fragments", "one.parquet"), "data");
    await writeFile(join(repo, "data", "fragments", "ignored.txt"), "not a fragment");
    await mkdir(join(repo, "data", "fragments", "nested"));
    await writeFile(join(repo, "data", "fragments", "nested", "outside.json"), "{}");
    git(repo, "add", "data");
    const unsafeOid = git(repo, "hash-object", "-w", "data/immutable");
    git(repo, "update-index", "--add", "--cacheinfo", `120000,${unsafeOid},data/unsafe/bad.json`);
    git(repo, "commit", "-m", "base");
    git(repo, "push", "origin", "main");
    const originalHead = git(repo, "rev-parse", "HEAD");
    const originalBranch = git(repo, "symbolic-ref", "HEAD");
    const originalIndex = await readFile(join(repo, ".git", "index"));
    const fetchHead = join(repo, ".git", "FETCH_HEAD");
    await writeFile(fetchHead, "unchanged fetch head\n");
    const tracking = git(repo, "rev-parse", "refs/remotes/origin/main");
    const create = async () => {
      const snapshot = await PublisherBaseSnapshot.create({
        repository: repo, scratchParent: root,
        control: { deadline: performance.now() + 60_000 },
        limits: { maxFiles: 20, maxFileBytes: 1024, maxTotalBytes: 4096 },
      });
      snapshots.push(snapshot);
      return snapshot;
    };
    const first = await create();
    expect(await first.hasDirectory("data")).toBe(true);
    expect(await first.hasDirectory("absent")).toBe(false);
    await expect(first.hasDirectory("data/mutable")).rejects.toThrow("not a directory");
    expect(await first.listDayFiles("data/fragments", ".json")).toEqual(["data/fragments/one.json"]);
    expect(await first.listDayFiles("data/fragments", ".parquet")).toEqual(["data/fragments/one.parquet"]);
    const namedDays = await first.listNamedDayEntries(["data/fragments", "data/missing", "data/unsafe"]);
    expect([...namedDays]).toEqual([
      ["data/fragments", [
        { path: "data/fragments/ignored.txt", mode: "100644", type: "blob" },
        { path: "data/fragments/nested", mode: "040000", type: "tree" },
        { path: "data/fragments/one.json", mode: "100644", type: "blob" },
        { path: "data/fragments/one.parquet", mode: "100644", type: "blob" },
      ]],
      ["data/missing", []],
      ["data/unsafe", [{ path: "data/unsafe/bad.json", mode: "120000", type: "blob" }]],
    ]);
    await expect(first.listNamedDayEntries(["data/fragments", "data/unsafe/bad.json/child"]))
      .rejects.toThrow("Non-directory base parent");
    expect(await first.listDayFiles("absent", ".json")).toEqual([]);
    await expect(first.listDayFiles("data/unsafe", ".json")).rejects.toThrow("not a plain file");
    const mixed = await first.readNamed([
      "data/mutable", "data/fragments/one.json", "data/missing/child", "data/absent",
    ]);
    expect(mixed.get("data/mutable")?.bytes.toString()).toBe("old");
    expect(mixed.get("data/fragments/one.json")?.bytes.toString()).toBe("{}");
    expect(mixed.get("data/missing/child")).toBeNull();
    expect(mixed.get("data/absent")).toBeNull();
    await expect(first.readNamed(["data/mutable/child"])).rejects.toThrow("Non-directory");
    await expect(first.readNamed(["data/unsafe/bad.json/child"])).rejects.toThrow("Non-directory");
    const files = await first.materializeNamed(["data/mutable", "data/absent"]);
    expect(files.get("data/mutable")?.bytes.toString()).toBe("old");
    expect(files.get("data/absent")).toBeNull();
    expect(await readFile(join(first.inputRoot, "data", "mutable"), "utf8")).toBe("old");
    await writeFile(join(first.outputRoot, "new"), "new");
    await writeFile(join(first.outputRoot, "updated"), "updated");
    await writeFile(join(first.outputRoot, "created"), "created");
    const permissions = { add: ["data/new"], replace: ["data/mutable", "data/created"], delete: ["data/delete"] };
    const request = {
      writes: [
        { kind: "add" as const, path: "data/new", sourcePath: "new" },
        { kind: "replace" as const, path: "data/mutable", sourcePath: "updated" },
        { kind: "replace" as const, path: "data/created", sourcePath: "created" },
      ],
      deletions: ["data/delete"], permissions,
    };
    const batch = await first.prepare(request);
    expect(batch.base_commit).toBe(originalHead);
    expect(batch.operations[1]).toMatchObject({
      kind: "replace", baseline: { mode: "100644", oid: git(repo, "rev-parse", "HEAD:data/mutable") },
    });
    expect(batch.operations[2]).toMatchObject({ kind: "replace", baseline: null });
    expect(batch.operations[3]).toMatchObject({
      kind: "delete", baseline: { mode: "100644", oid: git(repo, "rev-parse", "HEAD:data/delete") },
    });
    await expect(first.prepare({
      writes: [{ kind: "add", path: "data/immutable", sourcePath: "new" }],
      deletions: [], permissions: { add: ["data/immutable"], replace: [], delete: [] },
    })).rejects.toThrow("Immutable target");
    await expect(first.prepare({ ...request, permissions: { ...permissions, delete: [] } })).rejects.toThrow("Unauthorized delete");
    await expect(first.prepare({ ...request, permissions: { ...permissions, add: ["data/ne"] } })).rejects.toThrow("Unauthorized add");
    expect(git(repo, "rev-parse", "HEAD")).toBe(originalHead);
    expect(git(root, "--git-dir", remote, "rev-parse", "main")).toBe(originalHead);
    expect(git(repo, "symbolic-ref", "HEAD")).toBe(originalBranch);
    expect(await readFile(join(repo, ".git", "index"))).toEqual(originalIndex);
    expect(await readFile(fetchHead, "utf8")).toBe("unchanged fetch head\n");
    expect(git(repo, "rev-parse", "refs/remotes/origin/main")).toBe(tracking);
    expect(git(repo, "for-each-ref", "--format=%(refname)", "refs/digest-publisher-fetch")).toBe("");

    const rival = join(root, "rival");
    git(root, "clone", "--quiet", "--branch", "main", remote, rival);
    git(rival, "config", "user.name", "Publisher test");
    git(rival, "config", "user.email", "test@example.com");
    await writeFile(join(rival, "data", "mutable"), "concurrent");
    await writeFile(join(rival, "data", "fragments", "two.json"), "{}");
    git(rival, "add", "data/mutable", "data/fragments/two.json");
    git(rival, "commit", "-m", "move main");
    git(rival, "push", "origin", "main");
    const moved = git(rival, "rev-parse", "HEAD");
    expect(git(repo, "rev-parse", "refs/remotes/origin/main")).toBe(tracking);
    const deliver = (snapshot: PublisherBaseSnapshot, candidate: typeof batch) => commitPreparedBatch({
      repository: repo, sourceRoot: snapshot.outputRoot,
      permittedPaths: ["data/new", "data/mutable", "data/created", "data/delete"],
      batch: candidate, committer: { name: "Publisher test", email: "test@example.com" },
      message: "publish", remainingDeadlineSeconds: 60,
    });
    try {
      await deliver(first, batch);
      throw new Error("Expected base movement");
    } catch (error) {
      expect(error).toBeInstanceOf(PreparedBatchDeliveryError);
      expect((error as PreparedBatchDeliveryError).code).toBe("base_moved");
      expect((error as PreparedBatchDeliveryError).observedTip).toBe(moved);
    }
    expect(git(repo, "rev-parse", "refs/remotes/origin/main")).toBe(tracking);
    const second = await create();
    expect(second.baseCommit).toBe(moved);
    expect(git(repo, "rev-parse", "refs/remotes/origin/main")).toBe(tracking);
    expect(await first.listDayFiles("data/fragments", ".json")).toEqual(["data/fragments/one.json"]);
    expect(await second.listDayFiles("data/fragments", ".json")).toEqual([
      "data/fragments/one.json", "data/fragments/two.json",
    ]);
    for (const [path, content] of [["new", "new"], ["updated", "updated"], ["created", "created"]] as const) {
      await writeFile(join(second.outputRoot, path), content);
    }
    const rebuilt = await second.prepare(request);
    expect(rebuilt.base_commit).toBe(moved);
    expect(rebuilt.operations[1]).toMatchObject({ baseline: { oid: git(repo, "rev-parse", `${moved}:data/mutable`) } });
    const result = await deliver(second, rebuilt);
    expect(result.status).toBe("landed");
    expect(git(repo, "rev-parse", "HEAD")).toBe(originalHead);
    expect(git(root, "--git-dir", remote, "show", "main:data/new")).toBe("new");
    expect(git(root, "--git-dir", remote, "show", "main:data/mutable")).toBe("updated");
    expect(git(root, "--git-dir", remote, "show", "main:data/created")).toBe("created");
    expect(git(root, "--git-dir", remote, "ls-tree", "main", "--", "data/delete")).toBe("");
  } finally {
    for (const snapshot of snapshots) await snapshot.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

test("rejects unsafe base entries, excessive inputs and cancellation", async () => {
  const root = await mkdtemp(join(process.cwd(), "publisher-base-test-"));
  let snapshot: PublisherBaseSnapshot | undefined;
  try {
    const remote = join(root, "origin.git");
    const repo = join(root, "repo");
    git(root, "init", "--bare", remote);
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", remote);
    await writeFile(join(repo, "file"), "contents");
    await writeFile(join(repo, "same"), "contents");
    git(repo, "add", "file", "same");
    const oid = git(repo, "hash-object", "-w", "file");
    git(repo, "update-index", "--add", "--cacheinfo", `120000,${oid},link`);
    git(repo, "commit", "-m", "base");
    git(repo, "push", "origin", "main");
    const limits = { maxFiles: 1, maxFileBytes: 4, maxTotalBytes: 4 };
    snapshot = await PublisherBaseSnapshot.create({
      repository: repo, scratchParent: root, control: { deadline: performance.now() + 60_000 }, limits,
    });
    await expect(snapshot.readNamed(["link"])).rejects.toThrow("not a plain file");
    await expect(snapshot.readNamed(["link/child"])).rejects.toThrow("Non-directory");
    await expect(snapshot.readNamed(["file"])).rejects.toThrow("exceeds limit");
    await expect(snapshot.readNamed(["file", "link"])).rejects.toThrow("exceed limits");
    await expect(snapshot.readNamed(["../file"])).rejects.toThrow();
    const bounded = await PublisherBaseSnapshot.fromCheckedOutCommit({
      repository: repo, expectedCommit: git(repo, "rev-parse", "HEAD"), scratchParent: root,
      control: { deadline: performance.now() + 60_000 },
      limits: { maxFiles: 2, maxFileBytes: 8, maxTotalBytes: 12 },
    });
    try {
      expect((await bounded.readNamed(["file", "missing"])).get("file")?.bytes.toString()).toBe("contents");
      await expect(bounded.readNamed(["file", "same"])).rejects.toThrow("exceed total limit");
    } finally {
      await bounded.dispose();
    }
    const active = new AbortController();
    const cancelled = await PublisherBaseSnapshot.create({
      repository: repo, scratchParent: root,
      control: { deadline: performance.now() + 60_000, signal: active.signal }, limits,
    });
    active.abort();
    try {
      await expect(cancelled.readNamed(["file"])).rejects.toThrow();
    } finally {
      await cancelled.dispose();
    }
    const controller = new AbortController();
    controller.abort();
    await expect(PublisherBaseSnapshot.create({
      repository: repo, scratchParent: root,
      control: { deadline: performance.now() + 60_000, signal: controller.signal }, limits,
    })).rejects.toThrow();
  } finally {
    await snapshot?.dispose();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);

test("inherits process-scoped Git configuration for the fetched base", async () => {
  const root = await mkdtemp(join(process.cwd(), "publisher-base-test-"));
  const saved = new Map<string, string>();
  const isScopedConfig = (key: string) => key === "GIT_CONFIG_COUNT" || key === "GIT_CONFIG_PARAMETERS"
    || /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key);
  for (const [key, value] of Object.entries(process.env)) {
    if (isScopedConfig(key) && value !== undefined) saved.set(key, value);
  }
  const clearConfig = () => {
    for (const key of Object.keys(process.env)) if (isScopedConfig(key)) delete process.env[key];
  };
  try {
    const remote = join(root, "origin.git");
    const repo = join(root, "repo");
    git(root, "init", "--bare", remote);
    git(root, "init", "-b", "main", repo);
    git(repo, "config", "user.name", "Publisher test");
    git(repo, "config", "user.email", "test@example.com");
    git(repo, "remote", "add", "origin", remote);
    await writeFile(join(repo, "file"), "contents");
    git(repo, "add", "file");
    git(repo, "commit", "-m", "base");
    git(repo, "push", "origin", "main");
    git(repo, "config", "protocol.file.allow", "never");
    const create = () => PublisherBaseSnapshot.create({
      repository: repo, scratchParent: root, control: { deadline: performance.now() + 60_000 },
      limits: { maxFiles: 1, maxFileBytes: 64, maxTotalBytes: 64 },
    });
    clearConfig();
    await expect(create()).rejects.toThrow("Git fetch failed");
    process.env.GIT_CONFIG_COUNT = "1";
    process.env.GIT_CONFIG_KEY_0 = "protocol.file.allow";
    process.env.GIT_CONFIG_VALUE_0 = "always";
    const counted = await create();
    try {
      expect((await counted.readNamed(["file"])).get("file")?.bytes.toString()).toBe("contents");
    } finally {
      await counted.dispose();
    }
    clearConfig();
    process.env.GIT_CONFIG_PARAMETERS = "'protocol.file.allow'='always'";
    const parameters = await create();
    try {
      expect((await parameters.readNamed(["file"])).get("file")?.bytes.toString()).toBe("contents");
    } finally {
      await parameters.dispose();
    }
  } finally {
    clearConfig();
    for (const [key, value] of saved) process.env[key] = value;
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
