import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { PublicationInventoryDefaults } from "../../../packages/common-contracts/src/schemas/publication-inventory.schema";
import { WriterIdentitySchema } from "../../../packages/common-contracts/src/schemas/envelope.schema";
import { materializePublishedInputs } from "../src/materialize-published-inputs";

const scratchRoots: string[] = [];

function isolatedGitEnvironment(): NodeJS.ProcessEnv {
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) {
    if (key === "GIT_DIR" || key === "GIT_WORK_TREE" || key === "GIT_COMMON_DIR"
      || key === "GIT_INDEX_FILE" || key === "GIT_CONFIG" || key === "GIT_CONFIG_COUNT"
      || key === "GIT_CONFIG_PARAMETERS" || key === "GIT_CONFIG_GLOBAL"
      || key === "GIT_CONFIG_SYSTEM" || key === "GIT_EXEC_PATH"
      || key.startsWith("GIT_CONFIG_KEY_") || key.startsWith("GIT_CONFIG_VALUE_")) {
      delete environment[key];
    }
  }
  environment.GIT_CONFIG_NOSYSTEM = "1";
  environment.GIT_OPTIONAL_LOCKS = "0";
  environment.GIT_TERMINAL_PROMPT = "0";
  environment.GIT_LITERAL_PATHSPECS = "1";
  environment.GIT_CONFIG_COUNT = "1";
  environment.GIT_CONFIG_KEY_0 = "core.fsmonitor";
  environment.GIT_CONFIG_VALUE_0 = "false";
  return environment;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    env: isolatedGitEnvironment(),
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

async function createRepository(): Promise<string> {
  const root = await mkdtemp(join(dirname(import.meta.dir), ".materialize-published-inputs-"));
  scratchRoots.push(root);
  const repository = join(root, "repo");
  await mkdir(repository);
  git(repository, "init", "--quiet", "-b", "main");
  git(repository, "config", "user.name", "Materializer test");
  git(repository, "config", "user.email", "materializer@example.test");
  git(repository, "config", "core.fsmonitor", "false");
  git(repository, "config", "maintenance.auto", "false");
  git(repository, "config", "gc.auto", "0");
  if (await realpath(git(repository, "rev-parse", "--show-toplevel")) !== await realpath(repository)) {
    throw new Error("Git fixture escaped its test-owned repository");
  }
  return repository;
}

async function writeNamed(repository: string, path: string, content: string): Promise<void> {
  const target = join(repository, ...path.split("/"));
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

function inventoryFor(publicPaths: readonly string[], statePath?: string): string {
  const entries = [
    ...publicPaths.map(path => ({
      root: "public" as const,
      path,
      bytes: Buffer.byteLength(path),
      items: 0,
    })),
    ...(statePath === undefined
      ? []
      : [{ root: "state" as const, path: statePath, bytes: 1, items: 0 }]),
  ].sort((left, right) =>
    left.root < right.root ? -1 : left.root > right.root ? 1
      : left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  const publicEntries = entries.filter(entry => entry.root === "public");
  return `${JSON.stringify({
    ...PublicationInventoryDefaults,
    dates: [],
    entries,
    total_bytes: publicEntries.reduce((sum, entry) => sum + entry.bytes, 0),
    total_items: 0,
  })}\n`;
}

function commit(repository: string, message: string): string {
  git(repository, "add", "--all");
  git(repository, "commit", "--quiet", "-m", message);
  return git(repository, "rev-parse", "HEAD");
}

afterEach(async () => {
  await Promise.all(scratchRoots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

test("imports only the observed inventory and caller-named state inputs", async () => {
  const repository = await createRepository();
  const stateScope = "state/day-metrics/2026/12/19";
  await writeNamed(repository, "frontend/public/publication.json", inventoryFor(["visible.json"], "not-an-input.json"));
  await writeNamed(repository, "frontend/public/visible.json", "published version\n");
  await writeNamed(repository, "frontend/public/unlisted.json", "older unlisted version\n");
  await writeNamed(repository, "state/not-an-input.json", "older inventory-only state\n");
  await writeNamed(repository, `${stateScope}/day.json`, "published state\n");
  await writeNamed(repository, "state/unrelated/keep.json", "unrelated state\n");
  const observedTip = commit(repository, "published input");

  await writeNamed(repository, "frontend/public/visible.json", "checkout version\n");
  await writeNamed(repository, "frontend/public/unlisted.json", "checkout unlisted version\n");
  await writeNamed(repository, "state/not-an-input.json", "checkout inventory-only state\n");
  await writeNamed(repository, `${stateScope}/day.json`, "checkout state\n");
  const checkoutHead = commit(repository, "advance checkout");
  const indexBefore = await readFile(join(repository, ".git", "index"));

  const result = await materializePublishedInputs({
    repositoryRoot: repository,
    observedTip,
    stateInputs: [stateScope],
  });

  expect(result.observedTip).toBe(observedTip);
  expect(result.publicInputs).toEqual([
    "frontend/public/publication.json",
    "frontend/public/visible.json",
  ]);
  expect(await readFile(join(repository, "frontend", "public", "visible.json"), "utf8"))
    .toBe("published version\n");
  expect(await readFile(join(repository, "frontend", "public", "unlisted.json"), "utf8"))
    .toBe("checkout unlisted version\n");
  expect(await readFile(join(repository, "state", "not-an-input.json"), "utf8"))
    .toBe("checkout inventory-only state\n");
  expect(await readFile(join(repository, "state", "day-metrics", "2026", "12", "19", "day.json"), "utf8"))
    .toBe("published state\n");
  expect(await readFile(join(repository, ".git", "index"))).toEqual(indexBefore);
  expect(git(repository, "rev-parse", "HEAD")).toBe(checkoutHead);
  expect(git(repository, "diff", "--cached", "--name-only")).toBe("");
  expect(git(repository, "rev-parse", IMPORTED_STATE_REF)).toBe(observedTip);
});

const IMPORTED_STATE_REF = "refs/worktree/publication-input-state";

test("uses its prior imported-state baseline on repeat and deletes stale named state", async () => {
  const repository = await createRepository();
  const stateScope = "state/day-metrics/2026/12/19";
  await writeNamed(repository, "frontend/public/publication.json", inventoryFor(["visible.json"]));
  await writeNamed(repository, "frontend/public/visible.json", "edition B\n");
  await writeNamed(repository, `${stateScope}/keep.json`, "state B\n");
  await writeNamed(repository, `${stateScope}/stale.json`, "stale B\n");
  await writeNamed(repository, "state/unrelated/keep.json", "keep unrelated\n");
  const editionB = commit(repository, "edition B");
  git(repository, "branch", "published", editionB);

  await materializePublishedInputs({
    repositoryRoot: repository,
    observedTip: editionB,
    stateInputs: [stateScope],
  });

  await writeNamed(repository, `${stateScope}/keep.json`, "checkout C\n");
  const checkoutC = commit(repository, "checkout C");

  git(repository, "switch", "--quiet", "published");
  await writeNamed(repository, `${stateScope}/keep.json`, "state D\n");
  await rm(join(repository, ...`${stateScope}/stale.json`.split("/")));
  await writeNamed(repository, `${stateScope}/new.json`, "new D\n");
  const editionD = commit(repository, "edition D");
  git(repository, "switch", "--quiet", "main");
  await writeNamed(repository, `${stateScope}/keep.json`, "state B\n");
  await writeNamed(repository, `${stateScope}/stale.json`, "stale B\n");

  const result = await materializePublishedInputs({
    repositoryRoot: repository,
    observedTip: editionD,
    stateInputs: [stateScope],
  });

  expect(git(repository, "rev-parse", "HEAD")).toBe(checkoutC);
  expect(result.removedStateInputs).toEqual([`${stateScope}/stale.json`]);
  expect(await readFile(join(repository, ...`${stateScope}/keep.json`.split("/")), "utf8"))
    .toBe("state D\n");
  expect(await readFile(join(repository, ...`${stateScope}/new.json`.split("/")), "utf8"))
    .toBe("new D\n");
  await expect(readFile(join(repository, ...`${stateScope}/stale.json`.split("/")))).rejects.toMatchObject({
    code: "ENOENT",
  });
  expect(await readFile(join(repository, "state", "unrelated", "keep.json"), "utf8"))
    .toBe("keep unrelated\n");
  expect(git(repository, "rev-parse", IMPORTED_STATE_REF)).toBe(editionD);
});

test("rejects foreign staged or local bytes before writing any named input", async () => {
  const repository = await createRepository();
  await writeNamed(repository, "frontend/public/publication.json", inventoryFor(["visible.json"]));
  await writeNamed(repository, "frontend/public/visible.json", "published\n");
  const observedTip = commit(repository, "published");

  await writeNamed(repository, "frontend/public/visible.json", "staged foreign bytes\n");
  git(repository, "add", "frontend/public/visible.json");
  await expect(materializePublishedInputs({
    repositoryRoot: repository,
    observedTip,
    stateInputs: [],
  })).rejects.toThrow("foreign staged changes");
  expect(await readFile(join(repository, "frontend", "public", "visible.json"), "utf8"))
    .toBe("staged foreign bytes\n");

  git(repository, "reset", "--quiet", "HEAD", "--", "frontend/public/visible.json");
  await writeNamed(repository, "frontend/public/visible.json", "unstaged foreign bytes\n");
  await expect(materializePublishedInputs({
    repositoryRoot: repository,
    observedTip,
    stateInputs: [],
  })).rejects.toThrow("foreign local changes");
  expect(await readFile(join(repository, "frontend", "public", "visible.json"), "utf8"))
    .toBe("unstaged foreign bytes\n");
});

test("does not import any files when a named blob is unavailable", async () => {
  const repository = await createRepository();
  const publicFile = "frontend/public/visible.json";
  const stateFile = "state/day-metrics/2026/12/19.json";
  await writeNamed(repository, "frontend/public/publication.json", inventoryFor(["visible.json"]));
  await writeNamed(repository, publicFile, "checkout edition\n");
  await writeNamed(repository, stateFile, "checkout measurement\n");
  const checkoutHead = commit(repository, "checkout edition");
  await writeNamed(repository, publicFile, "published edition\n");
  await writeNamed(repository, stateFile, "published measurement\n");
  const observedTip = commit(repository, "published edition");
  const blob = git(repository, "rev-parse", `${observedTip}:${stateFile}`);
  expect(blob).toMatch(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/);
  git(repository, "switch", "--quiet", "--detach", checkoutHead);
  await rm(join(repository, ".git", "objects", blob.slice(0, 2), blob.slice(2)));
  const indexBefore = await readFile(join(repository, ".git", "index"));

  await expect(materializePublishedInputs({
    repositoryRoot: repository, observedTip, stateInputs: [stateFile],
  })).rejects.toThrow("invalid blob batch entry");
  expect(await readFile(join(repository, ...publicFile.split("/")), "utf8")).toBe("checkout edition\n");
  expect(await readFile(join(repository, ...stateFile.split("/")), "utf8")).toBe("checkout measurement\n");
  expect(await readFile(join(repository, ".git", "index"))).toEqual(indexBefore);
});

test("rejects broad caller-supplied state scopes", async () => {
  const repository = await createRepository();
  await writeNamed(repository, "frontend/public/publication.json", inventoryFor([]));
  const observedTip = commit(repository, "empty publication");

  await expect(materializePublishedInputs({
    repositoryRoot: repository,
    observedTip,
    stateInputs: ["state/raw/ledger"],
  })).rejects.toThrow("State input is too broad");
});

test("accepts only current receipt bytes from the independently identified invocation", async () => {
  const repository = await createRepository();
  await writeNamed(repository, "frontend/public/publication.json", inventoryFor(["visible.json"]));
  await writeNamed(repository, "frontend/public/visible.json", "published\n");
  const observedTip = commit(repository, "published");
  const identity = WriterIdentitySchema.parse({
    run_id: "2026-12-19-700",
    attempt: 2,
    job: "assemble",
    shard: 0,
    producer: "utilities.digest_publish",
    git_sha: observedTip,
  });
  const localBytes = "completed local output\n";
  const targetPath = "frontend/public/visible.json";
  const receiptPath = "backend/var/publication/assemble/assemble-0.json";
  await writeNamed(repository, targetPath, localBytes);
  const writeReceipt = async (attempt: number, stamp: { version?: string } = { version: "2026-10-09" }) => {
    await writeNamed(repository, receiptPath, `${JSON.stringify({
      ...stamp,
      identity: { ...identity, attempt },
      writes: {
        [targetPath]: createHash("sha256").update(localBytes).digest("hex"),
      },
    })}\n`);
  };
  await writeReceipt(identity.attempt);

  await materializePublishedInputs({
    repositoryRoot: repository,
    observedTip,
    stateInputs: [],
    receipt: { job: "assemble", identity },
  });
  expect(await readFile(join(repository, "frontend", "public", "visible.json"), "utf8"))
    .toBe("published\n");

  await writeNamed(repository, targetPath, localBytes);
  await writeReceipt(identity.attempt - 1);
  await expect(materializePublishedInputs({
    repositoryRoot: repository,
    observedTip,
    stateInputs: [],
    receipt: { job: "assemble", identity },
  })).rejects.toThrow("another invocation");

  for (const stamp of [{}, { version: "2026-10-08" }]) {
    await writeReceipt(identity.attempt, stamp);
    await expect(materializePublishedInputs({
      repositoryRoot: repository,
      observedTip,
      stateInputs: [],
      receipt: { job: "assemble", identity },
    })).rejects.toThrow('"version"');
  }
});

test("rejects source symlinks, local symlinks, and non-file targets", async () => {
  const repository = await createRepository();
  await writeNamed(repository, "frontend/public/publication.json", inventoryFor(["visible.json"]));
  await writeNamed(repository, "frontend/public/visible.json", "published\n");
  await writeNamed(repository, "frontend/public/link-target.txt", "target\n");
  const regularTip = commit(repository, "regular input");
  const linkedBlob = execFileSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: repository,
    env: isolatedGitEnvironment(),
    input: Buffer.from("link-target.txt\n"),
    encoding: "utf8",
  }).trim();
  git(repository, "update-index", "--add", "--cacheinfo", `120000,${linkedBlob},frontend/public/visible.json`);
  git(repository, "add", "frontend/public/publication.json", "frontend/public/link-target.txt");
  git(repository, "commit", "--quiet", "-m", "source symlink");
  const observedTip = git(repository, "rev-parse", "HEAD");

  await expect(materializePublishedInputs({
    repositoryRoot: repository,
    observedTip,
    stateInputs: [],
  })).rejects.toThrow("plain data file");
  expect(git(repository, "rev-parse", "HEAD")).toBe(observedTip);

  git(repository, "switch", "--quiet", "--force", "--detach", regularTip);
  await rm(join(repository, "frontend", "public", "visible.json"));
  let canCreateSymlink = true;
  try {
    await symlink(join(repository, "frontend", "public", "link-target.txt"),
      join(repository, "frontend", "public", "visible.json"));
  } catch (error) {
    if (error !== null && typeof error === "object" && "code" in error
      && (error.code === "EPERM" || error.code === "EACCES" || error.code === "ENOTSUP")) {
      canCreateSymlink = false;
    } else {
      throw error;
    }
  }
  if (canCreateSymlink) {
    await expect(materializePublishedInputs({
      repositoryRoot: repository,
      observedTip: regularTip,
      stateInputs: [],
    })).rejects.toThrow("Symlink");
    await rm(join(repository, "frontend", "public", "visible.json"));
  }
  await mkdir(join(repository, "frontend", "public", "visible.json"));
  await expect(materializePublishedInputs({
    repositoryRoot: repository,
    observedTip: regularTip,
    stateInputs: [],
  })).rejects.toThrow("regular file");
});
