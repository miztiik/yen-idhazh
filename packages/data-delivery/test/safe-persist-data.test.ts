import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { expect, test } from "bun:test";
import {
  commitPreparedBatch,
  CommitPreparedBatchInputSchema,
  PreparedBatchDeliveryError,
  PreparedDeliveryBatchSchema,
  SafePersistDataError,
  SafePersistDataInputSchema,
  SafePersistDataResultSchema,
  safe_persist_data,
} from "../src/index";
import type { VerifiedDeliveryBatch } from "../src/index";

function retry(deadline = 4) {
  return {
    deadline_seconds: { default: deadline },
    base_step_seconds: 0.01,
    ceiling_seconds: 0.02,
    ceiling_after: 2,
  };
}

function artifactInput(sourceRoot: string, directory: string) {
  return {
    sourceRoot,
    files: [{ sourcePath: "completed/item.bin", targetPath: "items/item.bin" }],
    permittedPaths: ["items"],
    destination: { kind: "artifact-directory" as const, directory },
  };
}

async function git(directory: string, args: string[], extra: Record<string, string> = {}): Promise<string> {
  const environment: Record<string, string | undefined> = { ...process.env, ...extra };
  delete environment.GIT_INDEX_FILE;
  delete environment.GIT_DIR;
  delete environment.GIT_WORK_TREE;
  environment.GIT_AUTHOR_NAME = "Fixture";
  environment.GIT_AUTHOR_EMAIL = "fixture@example.test";
  environment.GIT_COMMITTER_NAME = "Fixture";
  environment.GIT_COMMITTER_EMAIL = "fixture@example.test";
  const child = Bun.spawn(["git", ...args], { cwd: directory, env: environment, stdout: "pipe", stderr: "pipe" });
  const [output, errors, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`Generated Git fixture refused ${args[0]}: ${errors}`);
  return output.trim();
}

async function gitBytes(directory: string, args: string[]): Promise<Uint8Array> {
  const environment: Record<string, string | undefined> = { ...process.env };
  delete environment.GIT_INDEX_FILE;
  delete environment.GIT_DIR;
  delete environment.GIT_WORK_TREE;
  const child = Bun.spawn(["git", ...args], { cwd: directory, env: environment, stdout: "pipe", stderr: "pipe" });
  const [output, errors, code] = await Promise.all([
    new Response(child.stdout).arrayBuffer(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (code !== 0) throw new Error(`Generated Git fixture refused ${args[0]}: ${errors}`);
  return new Uint8Array(output);
}

async function repositoryFixture() {
  const root = await mkdtemp(join(tmpdir(), "data-delivery-"));
  const origin = join(root, "origin.git");
  const repository = join(root, "checkout");
  const sourceRoot = join(root, "run");
  await mkdir(repository);
  await mkdir(sourceRoot);
  await git(root, ["init", "--bare", "--initial-branch=main", origin]);
  await git(repository, ["init", "--initial-branch=main"]);
  await writeFile(join(repository, "README.md"), "Base revision.\n");
  await git(repository, ["add", "--", "README.md"]);
  await git(repository, ["commit", "-m", "Create delivery fixture"]);
  await git(repository, ["remote", "add", "origin", origin]);
  await git(repository, ["push", "origin", "HEAD:refs/heads/main"]);
  const base = await git(repository, ["rev-parse", "HEAD"]);
  return {
    root,
    origin,
    repository,
    sourceRoot,
    base,
    close: () => rm(root, { recursive: true, force: true }),
  };
}

function gitInput(input: Awaited<ReturnType<typeof repositoryFixture>>) {
  return {
    sourceRoot: input.sourceRoot,
    files: [{
      sourcePath: "completed/item.bin",
      targetPath: "state/raw/planner/2026/10/27/item.bin",
    }],
    permittedPaths: ["state/raw/planner"],
    destination: { kind: "git" as const, repository: input.repository },
    committer: { name: "Test Data Delivery", email: "delivery@example.test" },
    message: "Record completed data",
    retry: retry(),
  };
}

async function createSource(root: string, bytes: Uint8Array): Promise<void> {
  await mkdir(join(root, "completed"), { recursive: true });
  await writeFile(join(root, "completed", "item.bin"), bytes);
}

function gitHookArgument(path: string): string {
  return `'${path.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`;
}

test("the input contract refuses unsafe paths, broad permission and repeated targets", () => {
  const base = {
    sourceRoot: "C:\\run",
    files: [{ sourcePath: "completed/item.bin", targetPath: "items/item.bin" }],
    permittedPaths: ["items"],
    destination: { kind: "artifact-directory", directory: "C:\\artifacts" },
  };
  expect(SafePersistDataInputSchema.safeParse({
    ...base,
    files: [{ ...base.files[0]!, sourcePath: "../item.bin" }],
  }).success).toBe(false);
  expect(SafePersistDataInputSchema.safeParse({
    ...base,
    files: [{ ...base.files[0]!, targetPath: "items/*.bin" }],
  }).success).toBe(false);
  expect(SafePersistDataInputSchema.safeParse({ ...base, permittedPaths: ["state"] }).success).toBe(false);
  expect(SafePersistDataInputSchema.safeParse({
    ...base,
    files: [base.files[0]!, { ...base.files[0]!, sourcePath: "completed/other.bin" }],
  }).success).toBe(false);
  expect(SafePersistDataInputSchema.safeParse({ ...base, permittedPaths: ["elsewhere"] }).success).toBe(false);
  const gitRequest = {
    ...base,
    destination: { kind: "git" as const, repository: "C:\\repo" },
    committer: { name: "Test Data Delivery", email: "delivery@example.test" },
    message: "Commit completed bytes",
    retry: retry(),
  };
  expect(SafePersistDataInputSchema.safeParse({
    ...gitRequest,
    committer: { ...gitRequest.committer, name: "two\nlines" },
  }).success).toBe(false);
  expect(SafePersistDataResultSchema.safeParse({
    destination: "artifact-directory",
    status: "written",
    files: 1,
    paths: [],
  }).success).toBe(false);
  const preparedWrite = {
    kind: "replace" as const,
    path: "items/current.json",
    source_path: "completed/current.json",
    sha256: "b".repeat(64),
    baseline: null,
  };
  expect(PreparedDeliveryBatchSchema.safeParse({
    base_commit: "a".repeat(40),
    operations: [{ ...preparedWrite, baseline: undefined }],
  }).success).toBe(false);
  expect(CommitPreparedBatchInputSchema.safeParse({
    sourceRoot: "C:\\run",
    repository: "C:\\repo",
    permittedPaths: ["other"],
    committer: { name: "Test", email: "test@example.test" },
    message: "Publish prepared files",
    remainingDeadlineSeconds: 10,
    batch: { base_commit: "a".repeat(40), operations: [preparedWrite] },
  }).success).toBe(false);
});

test("a prepared batch lands named adds, replacements and deletions on exactly its base", async () => {
  const fixture = await repositoryFixture();
  const bare = ["--git-dir", fixture.origin];
  const added = new TextEncoder().encode("new published file\n");
  const replacement = new TextEncoder().encode("replacement content\n");
  const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  try {
    await mkdir(join(fixture.repository, "state"), { recursive: true });
    await writeFile(join(fixture.repository, "state", "retired.json"), "remove this file\n");
    await git(fixture.repository, ["add", "--", "state/retired.json"]);
    await git(fixture.repository, ["commit", "-m", "Prepare exact-base operations"]);
    await git(fixture.repository, ["push", "origin", "HEAD:refs/heads/main"]);
    const base = await git(fixture.repository, ["rev-parse", "HEAD"]);
    await mkdir(join(fixture.sourceRoot, "completed"), { recursive: true });
    await writeFile(join(fixture.sourceRoot, "completed", "added.json"), added);
    await writeFile(join(fixture.sourceRoot, "completed", "replacement.json"), replacement);
    const batch = {
      base_commit: base,
      operations: [
        {
          kind: "add" as const,
          path: "published/new.json",
          source_path: "completed/added.json",
          sha256: sha256(added),
        },
        {
          kind: "replace" as const,
          path: "README.md",
          source_path: "completed/replacement.json",
          sha256: sha256(replacement),
          baseline: {
            mode: "100644" as const,
            oid: await git(fixture.repository, ["rev-parse", `${base}:README.md`]),
          },
        },
        {
          kind: "delete" as const,
          path: "state/retired.json",
          baseline: {
            mode: "100644" as const,
            oid: await git(fixture.repository, ["rev-parse", `${base}:state/retired.json`]),
          },
        },
      ],
    };
    const headBefore = await readFile(join(fixture.repository, ".git", "HEAD"));
    const indexBefore = await readFile(join(fixture.repository, ".git", "index"));
    const invalidBaselineBatch = {
      ...batch,
      operations: batch.operations.map(operation => operation.kind === "replace"
        ? { ...operation, baseline: { ...operation.baseline, oid: "0".repeat(base.length) } }
        : operation),
    };
    await expect(commitPreparedBatch({
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: ["published", "README.md", "state/retired.json"],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Publish an exact-base batch",
      remainingDeadlineSeconds: 60,
      batch: invalidBaselineBatch,
    })).rejects.toMatchObject({
      code: "integrity-refused",
      observedTip: base,
      pushCount: 0,
    } satisfies Partial<PreparedBatchDeliveryError>);
    const result = await commitPreparedBatch({
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: ["published", "README.md", "state/retired.json"],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Publish an exact-base batch",
      remainingDeadlineSeconds: 60,
      batch,
    });
    expect(result).toMatchObject({
      status: "landed",
      base_commit: base,
      push_count: 1,
      paths: ["published/new.json", "README.md", "state/retired.json"],
    });
    expect(await git(fixture.root, [...bare, "rev-list", "--parents", "-n", "1", "main"]))
      .toBe(`${result.observed_tip} ${base}`);
    expect(await git(fixture.root, [...bare, "diff-tree", "-r", "--no-renames", "--name-only", `${base}..main`]))
      .toBe("README.md\npublished/new.json\nstate/retired.json");
    expect(await gitBytes(fixture.root, [...bare, "show", "main:published/new.json"])).toEqual(added);
    expect(await gitBytes(fixture.root, [...bare, "show", "main:README.md"])).toEqual(replacement);
    expect(await git(fixture.root, [...bare, "ls-tree", "-r", "--name-only", "main"]))
      .not.toContain("state/retired.json");
    expect(await readFile(join(fixture.repository, ".git", "HEAD"))).toEqual(headBefore);
    expect(await readFile(join(fixture.repository, ".git", "index"))).toEqual(indexBefore);
  } finally {
    await fixture.close();
  }
}, 60_000);

test("a prepared batch rejects ignored add and absent-replacement targets", async () => {
  const fixture = await repositoryFixture();
  try {
    await writeFile(join(fixture.repository, ".gitignore"), "ignored-*.json\n");
    await git(fixture.repository, ["add", "--", ".gitignore"]);
    await git(fixture.repository, ["commit", "-m", "Ignore generated targets"]);
    await git(fixture.repository, ["push", "origin", "HEAD:refs/heads/main"]);
    const base = await git(fixture.repository, ["rev-parse", "HEAD"]);
    await mkdir(join(fixture.sourceRoot, "completed"), { recursive: true });
    await writeFile(join(fixture.sourceRoot, "completed", "replacement.json"), "replacement\n");
    await writeFile(join(fixture.sourceRoot, "completed", "addition.json"), "addition\n");
    const replacement = new TextEncoder().encode("replacement\n");
    const addition = new TextEncoder().encode("addition\n");
    await expect(commitPreparedBatch({
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: ["ignored-replacement.json", "ignored-addition.json"],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Refuse ignored prepared outputs",
      remainingDeadlineSeconds: 60,
      batch: {
        base_commit: base,
        operations: [
          {
            kind: "replace",
            path: "ignored-replacement.json",
            source_path: "completed/replacement.json",
            sha256: createHash("sha256").update(replacement).digest("hex"),
            baseline: null,
          },
          {
            kind: "add",
            path: "ignored-addition.json",
            source_path: "completed/addition.json",
            sha256: createHash("sha256").update(addition).digest("hex"),
          },
        ],
      },
    })).rejects.toMatchObject({
      code: "integrity-refused",
      observedTip: base,
      pushCount: 0,
      paths: ["ignored-replacement.json"],
    } satisfies Partial<PreparedBatchDeliveryError>);
    expect(await git(fixture.origin, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(base);
  } finally {
    await fixture.close();
  }
}, 60_000);

test("a prepared batch writes its candidate tree from a blobless checkout", async () => {
  const fixture = await repositoryFixture();
  const repository = join(fixture.root, "blobless-checkout");
  const bytes = new TextEncoder().encode("prepared output\n");
  try {
    await git(fixture.origin, ["--git-dir", fixture.origin, "config", "uploadpack.allowFilter", "true"]);
    await git(fixture.root, [
      "-c", "protocol.file.allow=always",
      "clone", "--filter=blob:none", "--no-checkout", "--no-local", fixture.origin, repository,
    ]);
    const base = await git(repository, ["rev-parse", "refs/remotes/origin/main"]);
    const unchangedBlob = await git(repository, ["rev-parse", `${base}:README.md`]);
    await expect(git(repository, ["cat-file", "-e", unchangedBlob], { GIT_NO_LAZY_FETCH: "1" })).rejects.toThrow();
    await createSource(fixture.sourceRoot, bytes);
    const previousNoLazyFetch = process.env.GIT_NO_LAZY_FETCH;
    process.env.GIT_NO_LAZY_FETCH = "1";
    let result: Awaited<ReturnType<typeof commitPreparedBatch>>;
    try {
      result = await commitPreparedBatch({
        sourceRoot: fixture.sourceRoot,
        repository,
        permittedPaths: ["published"],
        committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
        message: "Publish from a blobless checkout",
        remainingDeadlineSeconds: 60,
        batch: {
          base_commit: base,
          operations: [{
            kind: "add",
            path: "published/new.json",
            source_path: "completed/item.bin",
            sha256: createHash("sha256").update(bytes).digest("hex"),
          }],
        },
      });
    } finally {
      if (previousNoLazyFetch === undefined) delete process.env.GIT_NO_LAZY_FETCH;
      else process.env.GIT_NO_LAZY_FETCH = previousNoLazyFetch;
    }
    expect(result.status).toBe("landed");
    expect(await gitBytes(fixture.origin, [
      "--git-dir", fixture.origin, "show", "main:published/new.json",
    ])).toEqual(bytes);
    await expect(git(repository, ["cat-file", "-e", unchangedBlob], { GIT_NO_LAZY_FETCH: "1" })).rejects.toThrow();
  } finally {
    await fixture.close();
  }
}, 60_000);

test("a prepared batch refuses a changed parent even when its output paths are unchanged", async () => {
  const fixture = await repositoryFixture();
  const bytes = new TextEncoder().encode("prepared output\n");
  const bare = ["--git-dir", fixture.origin];
  try {
    await createSource(fixture.sourceRoot, bytes);
    const concurrent = join(fixture.root, "concurrent");
    await git(fixture.root, ["clone", "--quiet", fixture.origin, concurrent]);
    await writeFile(join(concurrent, "unrelated.txt"), "A different source input advanced main.\n");
    await git(concurrent, ["add", "--", "unrelated.txt"]);
    await git(concurrent, ["commit", "-m", "Advance unrelated input"]);
    await git(concurrent, ["push", "origin", "HEAD:refs/heads/prepared"]);
    const moved = await git(concurrent, ["rev-parse", "HEAD"]);
    const marker = join(fixture.root, "prepared-batch-hook-used");
    await writeFile(join(fixture.repository, ".git", "hooks", "pre-push"), [
      "#!/bin/sh",
      "set -eu",
      `git --git-dir ${gitHookArgument(fixture.origin)} update-ref refs/heads/main ${moved} ${fixture.base}`,
      `touch ${gitHookArgument(marker)}`,
      "",
    ].join("\n"), { mode: 0o755 });
    const headBefore = await readFile(join(fixture.repository, ".git", "HEAD"));
    const indexBefore = await readFile(join(fixture.repository, ".git", "index"));
    await expect(commitPreparedBatch({
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: ["published"],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Publish an exact-base batch",
      remainingDeadlineSeconds: 60,
      batch: {
        base_commit: fixture.base,
        operations: [{
          kind: "add",
          path: "published/new.json",
          source_path: "completed/item.bin",
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }],
      },
    })).rejects.toMatchObject({
      code: "base_moved",
      observedTip: moved,
      pushCount: 1,
    } satisfies Partial<PreparedBatchDeliveryError>);
    expect(await git(fixture.root, [...bare, "rev-parse", "main"])).toBe(moved);
    expect(await git(fixture.root, [...bare, "ls-tree", "-r", "--name-only", "main"]))
      .not.toContain("published/new.json");
    expect(await Bun.file(marker).exists()).toBe(true);
    expect(await readFile(join(fixture.repository, ".git", "HEAD"))).toEqual(headBefore);
    expect(await readFile(join(fixture.repository, ".git", "index"))).toEqual(indexBefore);
  } finally {
    await fixture.close();
  }
}, 60_000);

test("a pre-aborted prepared batch performs no Git push", async () => {
  const fixture = await repositoryFixture();
  const bytes = new TextEncoder().encode("cancelled output\n");
  try {
    await createSource(fixture.sourceRoot, bytes);
    const headBefore = await readFile(join(fixture.repository, ".git", "HEAD"));
    const indexBefore = await readFile(join(fixture.repository, ".git", "index"));
    await expect(commitPreparedBatch({
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: ["published"],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Cancel prepared output",
      remainingDeadlineSeconds: 60,
      batch: {
        base_commit: fixture.base,
        operations: [{
          kind: "add",
          path: "published/new.json",
          source_path: "completed/item.bin",
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }],
      },
    }, { signal: AbortSignal.abort() })).rejects.toMatchObject({
      code: "cancelled",
      observedTip: null,
      pushCount: 0,
      candidateCommit: null,
    } satisfies Partial<PreparedBatchDeliveryError>);
    expect(await git(fixture.origin, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(fixture.base);
    expect(await readFile(join(fixture.repository, ".git", "HEAD"))).toEqual(headBefore);
    expect(await readFile(join(fixture.repository, ".git", "index"))).toEqual(indexBefore);
  } finally {
    await fixture.close();
  }
}, 60_000);

test("later movement of an optional path does not hide verified required bytes", async () => {
  const fixture = await repositoryFixture();
  try {
    const bytes = await readFile(join(fixture.repository, "README.md"));
    await createSource(fixture.sourceRoot, bytes);
    await writeFile(join(fixture.sourceRoot, "completed", "optional.bin"), bytes);
    const gitDir = gitHookArgument(fixture.origin);
    await writeFile(join(fixture.origin, "hooks", "post-receive"), [
      "#!/bin/sh", "set -eu", "read old new ref",
      `git --git-dir ${gitDir} cat-file -e "$new:published/optional.json"`,
      `later=$(git --git-dir ${gitDir} -c user.name=Fixture -c user.email=fixture@example.test commit-tree "$old^{tree}" -p "$new" -m "Move optional data")`,
      `git --git-dir ${gitDir} update-ref "$ref" "$later" "$new"`,
      "",
    ].join("\n"), { mode: 0o755 });
    const required = "README.md";
    const optional = "published/optional.json";
    const digest = createHash("sha256").update(bytes).digest("hex");
    const old = await git(fixture.repository, ["rev-parse", `HEAD:${required}`]);
    const landed = await commitPreparedBatch({
      batch: {
        base_commit: fixture.base,
        operations: [
          { kind: "replace", path: required, source_path: "completed/item.bin", sha256: digest,
            baseline: { mode: "100644", oid: old } },
          { kind: "add", path: optional, source_path: "completed/optional.bin", sha256: digest },
        ],
      },
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: [required, optional],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Publish required and optional content together",
      remainingDeadlineSeconds: 300,
    }, { confirmationPaths: [required] });
    expect(landed).toMatchObject({ status: "landed", paths: [required] });
    const bare = ["--git-dir", fixture.origin];
    expect(await git(fixture.root, [...bare, "ls-tree", "main", "--", optional])).toBe("");
    expect(await gitBytes(fixture.root, [...bare, "show", `main^:${optional}`])).toEqual(bytes);
    expect(await gitBytes(fixture.root, [...bare, "show", `main:${required}`])).toEqual(bytes);
  } finally {
    await fixture.close();
  }
}, 300_000);

test("failed post-push fetch reports the attempted candidate without cancellation", async () => {
  const fixture = await repositoryFixture();
  try {
    const bytes = new TextEncoder().encode("completed bytes\n");
    await createSource(fixture.sourceRoot, bytes);
    const checkoutGit = gitHookArgument(join(fixture.repository, ".git"));
    const unavailable = gitHookArgument(join(fixture.root, "unavailable.git"));
    await writeFile(join(fixture.origin, "hooks", "post-receive"), [
      "#!/bin/sh", "set -eu",
      `git --git-dir ${checkoutGit} config remote.origin.url ${unavailable}`,
      "",
    ].join("\n"), { mode: 0o755 });
    const destination = "published/digest.json";
    const signal = new AbortController().signal;
    let refusal: unknown;
    try {
      await commitPreparedBatch({
        repository: fixture.repository, sourceRoot: fixture.sourceRoot,
        permittedPaths: [destination], remainingDeadlineSeconds: 300,
        committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
        message: "Publish without a readable confirmation remote",
        batch: { base_commit: fixture.base, operations: [{
          kind: "add", path: destination, source_path: "completed/item.bin",
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }] },
      }, { signal, confirmationPaths: [destination] });
    } catch (error) {
      refusal = error;
    }
    expect(signal.aborted).toBe(false);
    expect(refusal).toMatchObject({ code: "unconfirmed", observedTip: null, pushCount: 1, paths: [destination] });
    if (!(refusal instanceof PreparedBatchDeliveryError) || !refusal.candidateCommit) {
      throw new Error("An unconfirmed push must retain its candidate commit");
    }
    const bare = ["--git-dir", fixture.origin];
    expect(await git(fixture.root, [...bare, "rev-parse", "main"])).toBe(refusal.candidateCommit);
    expect(await gitBytes(fixture.root, [...bare, "show", `main:${destination}`])).toEqual(bytes);
  } finally {
    await fixture.close();
  }
}, 300_000);

test("cancelling an active Git fetch stops it before any push", async () => {
  const fixture = await repositoryFixture();
  const bytes = new TextEncoder().encode("cancelled output\n");
  const entered = join(fixture.root, "fetch-entered");
  const release = join(fixture.root, "fetch-release");
  const continued = join(fixture.root, "fetch-continued");
  try {
    await createSource(fixture.sourceRoot, bytes);
    const uploadPack = join(fixture.root, "waiting-upload-pack.sh");
    await writeFile(uploadPack, [
      "#!/bin/sh",
      "set -eu",
      `touch ${gitHookArgument(entered)}`,
      `while test ! -f ${gitHookArgument(release)}; do sleep 0.1; done`,
      `touch ${gitHookArgument(continued)}`,
      'exec git-upload-pack "$@"',
      "",
    ].join("\n"), { mode: 0o755 });
    await git(fixture.repository, ["config", "remote.origin.uploadpack", gitHookArgument(uploadPack)]);
    const headBefore = await readFile(join(fixture.repository, ".git", "HEAD"));
    const indexBefore = await readFile(join(fixture.repository, ".git", "index"));
    const controller = new AbortController();
    const delivery = commitPreparedBatch({
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: ["published"],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Cancel an active fetch",
      remainingDeadlineSeconds: 60,
      batch: {
        base_commit: fixture.base,
        operations: [{
          kind: "add",
          path: "published/new.json",
          source_path: "completed/item.bin",
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }],
      },
    }, { signal: controller.signal });
    const deadline = performance.now() + 40_000;
    while (!await Bun.file(entered).exists() && performance.now() < deadline) await Bun.sleep(50);
    expect(await Bun.file(entered).exists()).toBe(true);
    controller.abort();
    await expect(delivery).rejects.toMatchObject({
      code: "cancelled",
      observedTip: null,
      pushCount: 0,
      candidateCommit: null,
    } satisfies Partial<PreparedBatchDeliveryError>);
    await writeFile(release, "release\n");
    await Bun.sleep(1_000);
    expect(await Bun.file(continued).exists()).toBe(false);
    expect(await git(fixture.origin, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(fixture.base);
    expect(await readFile(join(fixture.repository, ".git", "HEAD"))).toEqual(headBefore);
    expect(await readFile(join(fixture.repository, ".git", "index"))).toEqual(indexBefore);
  } finally {
    await writeFile(release, "release\n");
    await fixture.close();
  }
}, 90_000);

test.each(["pre-push", "post-receive"] as const)(
  "cancelling an active Git push during %s reaps it and reports an unconfirmed candidate",
  async (hook) => {
  const fixture = await repositoryFixture();
  const bytes = new TextEncoder().encode("cancelled output\n");
  const entered = join(fixture.root, "hook-entered");
  const release = join(fixture.root, "hook-release");
  const continued = join(fixture.root, "hook-continued");
  try {
    await createSource(fixture.sourceRoot, bytes);
    const hookFile = hook === "pre-push"
      ? join(fixture.repository, ".git", "hooks", hook)
      : join(fixture.origin, "hooks", hook);
    await writeFile(hookFile, [
      "#!/bin/sh",
      "set -eu",
      `touch ${gitHookArgument(entered)}`,
      `while test ! -f ${gitHookArgument(release)}; do sleep 0.1; done`,
      `touch ${gitHookArgument(continued)}`,
      "",
    ].join("\n"), { mode: 0o755 });
    const headBefore = await readFile(join(fixture.repository, ".git", "HEAD"));
    const indexBefore = await readFile(join(fixture.repository, ".git", "index"));
    const controller = new AbortController();
    const delivery = commitPreparedBatch({
      sourceRoot: fixture.sourceRoot,
      repository: fixture.repository,
      permittedPaths: ["published"],
      committer: { name: "Prepared Batch Test", email: "prepared@example.test" },
      message: "Cancel an active push",
      remainingDeadlineSeconds: 60,
      batch: {
        base_commit: fixture.base,
        operations: [{
          kind: "add",
          path: "published/new.json",
          source_path: "completed/item.bin",
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }],
      },
    }, { signal: controller.signal });
    const deadline = performance.now() + 40_000;
    while (!await Bun.file(entered).exists() && performance.now() < deadline) await Bun.sleep(50);
    expect(await Bun.file(entered).exists()).toBe(true);
    controller.abort();
    let failure: unknown;
    try {
      await delivery;
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeInstanceOf(PreparedBatchDeliveryError);
    expect(failure).toMatchObject({
      code: "unconfirmed",
      observedTip: null,
      pushCount: 1,
      paths: ["published/new.json"],
    } satisfies Partial<PreparedBatchDeliveryError>);
    if (!(failure instanceof PreparedBatchDeliveryError) || failure.candidateCommit === null) {
      throw new Error("An attempted push must report its candidate");
    }
    expect(await git(fixture.repository, ["rev-list", "--parents", "-n", "1", failure.candidateCommit]))
      .toBe(`${failure.candidateCommit} ${fixture.base}`);
    await writeFile(release, "release\n");
    await Bun.sleep(1_000);
    expect(await Bun.file(continued).exists()).toBe(false);
    expect(await git(fixture.origin, ["--git-dir", fixture.origin, "rev-parse", "main"]))
      .toBe(hook === "post-receive" ? failure.candidateCommit : fixture.base);
    expect(await readFile(join(fixture.repository, ".git", "HEAD"))).toEqual(headBefore);
    expect(await readFile(join(fixture.repository, ".git", "index"))).toEqual(indexBefore);
  } finally {
    await writeFile(release, "release\n");
    await fixture.close();
  }
  },
  90_000,
);

test("artifact delivery copies only named files and refuses replacement", async () => {
  const root = await mkdtemp(join(tmpdir(), "data-artifacts-"));
  const sourceRoot = join(root, "source");
  const directory = join(root, "output");
  const bytes = new TextEncoder().encode("completed output");
  await createSource(sourceRoot, bytes);
  await writeFile(join(sourceRoot, "completed", "sibling.bin"), "not named");
  try {
    const request = artifactInput(sourceRoot, directory);
    const first = await safe_persist_data(request);
    expect(first).toMatchObject({
      destination: "artifact-directory",
      status: "written",
      files: 1,
      paths: ["items/item.bin"],
    });
    expect(Array.from(await readFile(join(directory, "items", "item.bin")))).toEqual(Array.from(bytes));
    expect(await Bun.file(join(directory, "completed", "sibling.bin")).exists()).toBe(false);
    expect((await safe_persist_data(request)).status).toBe("already-present");
    await writeFile(join(directory, "items", "item.bin"), "different bytes");
    await expect(safe_persist_data(request)).rejects.toMatchObject({
      code: "integrity-refused",
      paths: ["items/item.bin"],
    } satisfies Partial<SafePersistDataError>);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("artifact delivery refuses a symlink parent", async () => {
  const root = await mkdtemp(join(tmpdir(), "data-artifact-link-"));
  const sourceRoot = join(root, "source");
  const directory = join(root, "output");
  const outside = join(root, "outside");
  const bytes = new TextEncoder().encode("completed output");
  await createSource(sourceRoot, bytes);
  await mkdir(directory);
  await mkdir(outside);
  await symlink(outside, join(directory, "items"), "junction");
  try {
    await expect(safe_persist_data(artifactInput(sourceRoot, directory))).rejects.toMatchObject({
      code: "integrity-refused",
      paths: ["items/item.bin"],
    } satisfies Partial<SafePersistDataError>);
    expect(await Bun.file(join(outside, "item.bin")).exists()).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Git delivery checks exact paths in a state tree with unrelated siblings", async () => {
  const fixture = await repositoryFixture();
  const bytes = new Uint8Array([9, 8, 7, 0, 255]);
  const unrelatedPath = join(fixture.repository, "state", "unrelated", "keep.txt");
  await createSource(fixture.sourceRoot, bytes);
  await mkdir(join(fixture.repository, "state", "unrelated"), { recursive: true });
  await writeFile(unrelatedPath, "Keep this unrelated state.\n");
  try {
    await git(fixture.repository, ["add", "--", "state/unrelated/keep.txt"]);
    await git(fixture.repository, ["commit", "-m", "Add unrelated state"]);
    await git(fixture.repository, ["push", "origin", "HEAD:refs/heads/main"]);
    const request = gitInput(fixture);
    const result = await safe_persist_data(request);
    expect(result).toMatchObject({
      destination: "git", status: "landed", files: 1, paths: [request.files[0]!.targetPath],
    });
    expect(Array.from(await gitBytes(fixture.origin, [
      "--git-dir", fixture.origin, "show", `main:${request.files[0]!.targetPath}`,
    ]))).toEqual(Array.from(bytes));
    expect(await git(fixture.origin, [
      "--git-dir", fixture.origin, "show", "main:state/unrelated/keep.txt",
    ])).toBe("Keep this unrelated state.");
    expect((await safe_persist_data(request)).status).toBe("already-on-main");
    const conflictingBytes = new Uint8Array([1, 2, 3]);
    await writeFile(join(fixture.sourceRoot, "completed", "item.bin"), conflictingBytes);
    await expect(safe_persist_data(request)).rejects.toMatchObject({
      code: "integrity-refused",
      paths: [request.files[0]!.targetPath],
    } satisfies Partial<SafePersistDataError>);
    expect(Array.from(await gitBytes(fixture.origin, [
      "--git-dir", fixture.origin, "show", `main:${request.files[0]!.targetPath}`,
    ]))).toEqual(Array.from(bytes));
  } finally {
    await fixture.close();
  }
}, 30000);

test.each(["unrelated advance", "changed source", "changed mode"] as const)(
  "a verified batch checks both hashes and baselines after a rejected push: %s",
  async (race) => {
    const fixture = await repositoryFixture();
    const sourceBytes = new Uint8Array([4, 5, 0, 255, 13, 10]);
    const replacement = new TextEncoder().encode("Replacement from the original run.\n");
    const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
    const bare = ["--git-dir", fixture.origin];
    try {
      const request = gitInput(fixture);
      const immutable = request.files[0]!;
      const mutable = { sourcePath: "completed/summary.txt", targetPath: "README.md" };
      request.files.push(mutable);
      request.permittedPaths.push(mutable.targetPath);
      await createSource(fixture.sourceRoot, sourceBytes);
      await writeFile(join(fixture.sourceRoot, mutable.sourcePath), replacement);
      const verifiedBatch: VerifiedDeliveryBatch = {
        base_commit: fixture.base,
        files: [
          { source_path: immutable.sourcePath, target_path: immutable.targetPath, sha256: sha256(sourceBytes) },
          {
            source_path: mutable.sourcePath,
            target_path: mutable.targetPath,
            sha256: sha256(replacement),
            replacement_baseline: {
              mode: "100644",
              oid: await git(fixture.repository, ["rev-parse", `${fixture.base}:${mutable.targetPath}`]),
            },
          },
        ],
      };
      const concurrent = join(fixture.root, "concurrent");
      await git(fixture.root, ["clone", "--quiet", fixture.origin, concurrent]);
      if (race === "changed mode") {
        await git(concurrent, ["update-index", "--chmod=+x", "--", mutable.targetPath]);
      } else {
        await writeFile(join(concurrent, "concurrent.txt"), "Keep this unrelated change.\n");
        await git(concurrent, ["add", "--", "concurrent.txt"]);
      }
      await git(concurrent, ["commit", "-m", "Prepare a concurrent change"]);
      await git(concurrent, ["push", "origin", "HEAD:refs/heads/prepared"]);
      const moved = await git(concurrent, ["rev-parse", "HEAD"]);
      const marker = gitHookArgument(join(fixture.root, "hook-used"));
      await writeFile(join(fixture.repository, ".git", "hooks", "pre-push"), [
        "#!/bin/sh",
        "set -eu",
        `if test ! -f ${marker}; then`,
        `  git --git-dir ${gitHookArgument(fixture.origin)} update-ref refs/heads/main ${moved} ${fixture.base}`,
        ...(race === "changed source"
          ? [`  printf '%s' 'not the verified bytes' > ${gitHookArgument(join(fixture.sourceRoot, immutable.sourcePath))}`]
          : []),
        `  touch ${marker}`,
        "fi",
        "",
      ].join("\n"), { mode: 0o755 });

      const delivery = safe_persist_data({ ...request, retry: retry(50), verifiedBatch });
      if (race === "unrelated advance") {
        expect(await delivery).toMatchObject({ status: "landed", paths: [immutable.targetPath, mutable.targetPath] });
        expect(await git(fixture.root, [...bare, "rev-parse", "main^"])).toBe(moved);
        expect(await gitBytes(fixture.root, [...bare, "show", `main:${immutable.targetPath}`])).toEqual(sourceBytes);
        expect(await gitBytes(fixture.root, [...bare, "show", `main:${mutable.targetPath}`])).toEqual(replacement);
      } else {
        await expect(delivery).rejects.toMatchObject(race === "changed source"
          ? { code: "integrity-refused", paths: [immutable.sourcePath] }
          : { code: "stale", paths: [mutable.targetPath] });
        expect(await git(fixture.root, [...bare, "rev-parse", "main"])).toBe(moved);
      }
      expect(await Bun.file(join(fixture.root, "hook-used")).exists()).toBe(true);
    } finally {
      await fixture.close();
    }
  },
  120_000,
);

test.each(["lost", "push-refused"] as const)("verified delivery distinguishes %s without retrying lost work", async (outcome) => {
  const fixture = await repositoryFixture();
  const bytes = new Uint8Array([3, 0, 13, 10]);
  const bare = ["--git-dir", fixture.origin];
  try {
    await createSource(fixture.sourceRoot, bytes);
    const request = gitInput(fixture);
    const file = request.files[0]!;
    const gitDir = gitHookArgument(fixture.origin);
    const marker = join(fixture.root, "receive-hook-used");
    const rejectPush = outcome === "push-refused";
    await writeFile(join(fixture.origin, "hooks", rejectPush ? "pre-receive" : "post-receive"), [
      "#!/bin/sh",
      "set -eu",
      'read -r old new ref',
      `printf '%s\\n' "$new" >> ${gitHookArgument(marker)}`,
      ...(rejectPush ? ["exit 1"] : [
        `lost=$(git --git-dir ${gitDir} -c user.name=Fixture -c user.email=fixture@example.test commit-tree "$old^{tree}" -p "$new" -m "Remove delivered batch")`,
        `git --git-dir ${gitDir} update-ref "$ref" "$lost" "$new"`,
      ]),
      "",
    ].join("\n"), { mode: 0o755 });
    await expect(safe_persist_data({
      ...request,
      retry: { ...retry(25), base_step_seconds: 25, ceiling_seconds: 25 },
      verifiedBatch: {
        base_commit: fixture.base,
        files: [{
          source_path: file.sourcePath, target_path: file.targetPath,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        }],
      },
    })).rejects.toMatchObject({ code: outcome });
    const attempts = (await readFile(marker, "utf8")).trim().split("\n");
    expect(attempts).toHaveLength(1);
    if (rejectPush) {
      expect(await git(fixture.root, [...bare, "rev-parse", "main"])).toBe(fixture.base);
    } else {
      expect(await git(fixture.root, [...bare, "rev-parse", "main^"])).toBe(attempts[0]!);
      expect(await git(fixture.root, [...bare, "rev-parse", "main^{tree}"])).toBe(
        await git(fixture.root, [...bare, "rev-parse", `${fixture.base}^{tree}`]),
      );
    }
  } finally {
    await fixture.close();
  }
}, 70_000);

test("a rejected push retries on fresh main without losing a concurrent file or changing completed bytes", async () => {
  const fixture = await repositoryFixture();
  const bytes = new Uint8Array([4, 5, 6, 0, 255]);
  await createSource(fixture.sourceRoot, bytes);
  try {
    await git(fixture.repository, ["sparse-checkout", "set", "--no-cone", "/README.md"]);
    await writeFile(join(fixture.repository, "README.md"), "Staged caller change.\n");
    await git(fixture.repository, ["add", "--", "README.md"]);
    const index = join(fixture.repository, ".git", "index");
    const foreignIndex = join(fixture.root, "foreign-index");
    const sparsePatterns = join(fixture.repository, ".git", "info", "sparse-checkout");
    await copyFile(index, foreignIndex);
    const [indexBefore, foreignBefore, sparseBefore] = await Promise.all([
      readFile(index),
      readFile(foreignIndex),
      readFile(sparsePatterns),
    ]);
    const headBefore = await readFile(join(fixture.repository, ".git", "HEAD"));
    const concurrent = join(fixture.root, "concurrent");
    await git(fixture.root, ["clone", "--quiet", fixture.origin, concurrent]);
    await writeFile(join(concurrent, "concurrent.txt"), "Keep this concurrent change.\n");
    await git(concurrent, ["add", "--", "concurrent.txt"]);
    await git(concurrent, ["commit", "-m", "Add concurrent file"]);
    await git(concurrent, ["push", "origin", "HEAD:refs/heads/prepared"]);
    const moved = await git(concurrent, ["rev-parse", "HEAD"]);
    const hook = join(fixture.repository, ".git", "hooks", "pre-push");
    const marker = join(fixture.root, "hook-used");
    const asGitPath = (path: string) => path.replaceAll("\\", "/").replaceAll("'", "'\\''");
    await writeFile(hook, [
      "#!/bin/sh",
      "set -eu",
      'if test ! -f "$DELIVERY_TEST_MARKER"; then',
      '  git --git-dir="$DELIVERY_TEST_ORIGIN" update-ref refs/heads/main "$DELIVERY_TEST_TIP" "$DELIVERY_TEST_BASE"',
      '  touch "$DELIVERY_TEST_MARKER"',
      "fi",
      "",
    ].join("\n"), { mode: 0o755 });
    const request = gitInput(fixture);
    request.retry = retry(30);
    const originalBytes = await readFile(join(fixture.sourceRoot, "completed", "item.bin"));
    const previousEnvironment = {
      gitIndex: process.env.GIT_INDEX_FILE,
      authorName: process.env.GIT_AUTHOR_NAME,
      authorEmail: process.env.GIT_AUTHOR_EMAIL,
      committerName: process.env.GIT_COMMITTER_NAME,
      committerEmail: process.env.GIT_COMMITTER_EMAIL,
      marker: process.env.DELIVERY_TEST_MARKER,
      origin: process.env.DELIVERY_TEST_ORIGIN,
      tip: process.env.DELIVERY_TEST_TIP,
      base: process.env.DELIVERY_TEST_BASE,
    };
    process.env.GIT_INDEX_FILE = foreignIndex;
    process.env.GIT_AUTHOR_NAME = "Inherited author";
    process.env.GIT_AUTHOR_EMAIL = "inherited@example.test";
    process.env.GIT_COMMITTER_NAME = "Inherited committer";
    process.env.GIT_COMMITTER_EMAIL = "inherited@example.test";
    process.env.DELIVERY_TEST_MARKER = asGitPath(marker);
    process.env.DELIVERY_TEST_ORIGIN = asGitPath(fixture.origin);
    process.env.DELIVERY_TEST_TIP = moved;
    process.env.DELIVERY_TEST_BASE = fixture.base;
    let result: Awaited<ReturnType<typeof safe_persist_data>>;
    try {
      result = await safe_persist_data(request);
    } finally {
      if (previousEnvironment.gitIndex === undefined) delete process.env.GIT_INDEX_FILE;
      else process.env.GIT_INDEX_FILE = previousEnvironment.gitIndex;
      if (previousEnvironment.authorName === undefined) delete process.env.GIT_AUTHOR_NAME;
      else process.env.GIT_AUTHOR_NAME = previousEnvironment.authorName;
      if (previousEnvironment.authorEmail === undefined) delete process.env.GIT_AUTHOR_EMAIL;
      else process.env.GIT_AUTHOR_EMAIL = previousEnvironment.authorEmail;
      if (previousEnvironment.committerName === undefined) delete process.env.GIT_COMMITTER_NAME;
      else process.env.GIT_COMMITTER_NAME = previousEnvironment.committerName;
      if (previousEnvironment.committerEmail === undefined) delete process.env.GIT_COMMITTER_EMAIL;
      else process.env.GIT_COMMITTER_EMAIL = previousEnvironment.committerEmail;
      if (previousEnvironment.marker === undefined) delete process.env.DELIVERY_TEST_MARKER;
      else process.env.DELIVERY_TEST_MARKER = previousEnvironment.marker;
      if (previousEnvironment.origin === undefined) delete process.env.DELIVERY_TEST_ORIGIN;
      else process.env.DELIVERY_TEST_ORIGIN = previousEnvironment.origin;
      if (previousEnvironment.tip === undefined) delete process.env.DELIVERY_TEST_TIP;
      else process.env.DELIVERY_TEST_TIP = previousEnvironment.tip;
      if (previousEnvironment.base === undefined) delete process.env.DELIVERY_TEST_BASE;
      else process.env.DELIVERY_TEST_BASE = previousEnvironment.base;
    }
    expect(result).toMatchObject({ destination: "git", status: "landed" });
    expect(await Bun.file(marker).exists()).toBe(true);
    if (result.destination !== "git" || result.commit === null) throw new Error("Git retry must return its published revision");
    expect(await git(fixture.origin, [
      "--git-dir", fixture.origin, "show", "-s", "--format=%an%x00%ae%x00%cn%x00%ce", result.commit,
    ])).toBe("Test Data Delivery\0delivery@example.test\0Test Data Delivery\0delivery@example.test");
    expect((await readFile(marker)).byteLength).toBe(0);
    expect(await readFile(index)).toEqual(indexBefore);
    expect(await readFile(foreignIndex)).toEqual(foreignBefore);
    expect(await readFile(sparsePatterns)).toEqual(sparseBefore);
    expect(await readFile(join(fixture.repository, ".git", "HEAD"))).toEqual(headBefore);
    expect(await git(fixture.origin, ["--git-dir", fixture.origin, "show", "main:concurrent.txt"]))
      .toBe("Keep this concurrent change.");
    expect(Array.from(await gitBytes(fixture.origin, ["--git-dir", fixture.origin, "show", `main:${result.paths[0]}`])))
      .toEqual(Array.from(originalBytes));
    expect(await readFile(join(fixture.sourceRoot, "completed", "item.bin"))).toEqual(originalBytes);
    const conflictingBytes = new TextEncoder().encode("different completed bytes");
    await writeFile(join(fixture.sourceRoot, "completed", "item.bin"), conflictingBytes);
    await expect(safe_persist_data(request)).rejects.toMatchObject({
      code: "integrity-refused",
      paths: [request.files[0]!.targetPath],
    } satisfies Partial<SafePersistDataError>);
    expect(Array.from(await gitBytes(fixture.origin, ["--git-dir", fixture.origin, "show", `main:${result.paths[0]}`])))
      .toEqual(Array.from(originalBytes));
  } finally {
    await fixture.close();
  }
}, 30000);
