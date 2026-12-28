import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "bun:test";
import { calculateConfirmationDeadline } from "../src/calculate-confirmation-deadline";
import { landCompletedMainBatch } from "../src/land-completed-main-batch";
import { PushRetrySchema } from "../src/safe-persist-data-contract";
import { git, gitBytes, gitHookArgument, repositoryFixture } from "./git-fixture";

const scope = "state/raw/pages-publications";
const path = `${scope}/completed day.parquet`;
const bytes = new TextEncoder().encode("confirmed bytes\0\r\n");
const sha256 = (value: Uint8Array) => createHash("sha256").update(value).digest("hex");

function batch(fixture: Awaited<ReturnType<typeof repositoryFixture>>) {
  return {
    authority: {
      write_permissions: [scope],
      delete_permissions: [],
      committer: { name: "Publication Fixture", email: "publication@example.test" },
      retry: {
        deadline_seconds: { default: 300 },
        base_step_seconds: 0.01,
        ceiling_seconds: 0.02,
        ceiling_after: 2,
      },
      task_key: "pages-publication-record",
      max_pushes: 3,
    },
    request: {
      source_tip: fixture.base,
      message: "Record completed output",
      writes: [{ path, sha256: sha256(bytes), immutable: true, baseline: null }],
      deletions: [],
    },
  };
}

async function completeFile(root: string) {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, bytes);
}

test("completed writes refuse unsafe authority, changed bytes, and Git clean conversion", async () => {
  const fixture = await repositoryFixture();
  try {
    await completeFile(fixture.sourceRoot);
    const input = batch(fixture);
    const write = input.request.writes[0]!;
    const cases = [
      { ...write, path: `${scope}/../foreign.parquet` },
      { ...write, path: `${scope}-foreign/day.parquet` },
      { ...write, sha256: "a".repeat(64) },
      { ...write, baseline: { mode: "100644", oid: "a".repeat(fixture.base.length) } },
    ];
    for (const refused of cases) {
      const result = await landCompletedMainBatch({
        ...input, request: { ...input.request, writes: [refused] },
      }, fixture);
      expect(result).toMatchObject({ status: "integrity-refused", candidate: null, push_count: 0 });
    }
    await writeFile(join(fixture.repository, ".gitattributes"), `"${path}" text eol=lf\n`);
    expect(await landCompletedMainBatch(input, fixture)).toMatchObject({
      status: "integrity-refused", detail: "Git filter changed confirmed bytes", refusal_paths: [path], push_count: 0,
    });
    expect(await git(fixture.root, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(fixture.base);
  } finally {
    await fixture.close();
  }
}, 300_000);

test("the task deadline can expire during preparation without a push", async () => {
  const fixture = await repositoryFixture();
  try {
    await completeFile(fixture.sourceRoot);
    const input = batch(fixture);
    const retry = {
      ...input.authority.retry,
      deadline_seconds: { ...input.authority.retry.deadline_seconds, [input.authority.task_key]: 0.00001 },
    };
    const result = await landCompletedMainBatch({ ...input, authority: { ...input.authority, retry } }, fixture);
    expect(result).toMatchObject({ status: "preparation-failure", candidate: null, base: null, push_count: 0 });
    expect(await git(fixture.root, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(fixture.base);
  } finally {
    await fixture.close();
  }
}, 300_000);

test.each(["100755", "120000", "160000"] as const)("a non-plain source entry %s is refused", async mode => {
  const fixture = await repositoryFixture();
  try {
    await completeFile(fixture.sourceRoot);
    const oid = mode === "160000" ? fixture.base : await git(fixture.repository, ["rev-parse", `${fixture.base}:README.md`]);
    await git(fixture.repository, ["update-index", "--add", "--cacheinfo", mode, oid, path]);
    await git(fixture.repository, ["commit", "-m", "Seed a non-data source entry"]);
    await git(fixture.repository, ["push", "origin", "HEAD:refs/heads/main"]);
    const source = await git(fixture.repository, ["rev-parse", "HEAD"]);
    const input = batch(fixture);
    const result = await landCompletedMainBatch({
      ...input,
      request: {
        ...input.request, source_tip: source,
        writes: [{ ...input.request.writes[0]!, baseline: { mode: "100644", oid } }],
      },
    }, fixture);
    expect(result).toMatchObject({ status: "integrity-refused", refusal_paths: [path], push_count: 0 });
    expect(await git(fixture.root, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(source);
  } finally {
    await fixture.close();
  }
}, 300_000);

test("a rejected append retries and returns the candidate and parent, not the later visible tip", async () => {
  const fixture = await repositoryFixture();
  try {
    await completeFile(fixture.sourceRoot);
    const unchanged = "README.md";
    const unchangedBytes = await readFile(join(fixture.repository, unchanged));
    await writeFile(join(fixture.sourceRoot, unchanged), unchangedBytes);
    await git(fixture.repository, ["config", "core.autocrlf", "false"]);
    const unchangedOid = await git(fixture.repository, ["rev-parse", `${fixture.base}:${unchanged}`]);
    const bare = ["--git-dir", fixture.origin];
    const moved = await git(fixture.root, [
      ...bare, "commit-tree", `${fixture.base}^{tree}`, "-p", fixture.base, "-m", "Another writer advanced main",
    ]);
    const origin = gitHookArgument(fixture.origin);
    const marker = gitHookArgument(join(fixture.root, "first-attempt"));
    await writeFile(join(fixture.repository, ".git", "hooks", "pre-push"), [
      "#!/bin/sh", "set -eu",
      `if test ! -f ${marker}; then`,
      `  git --git-dir ${origin} update-ref refs/heads/main ${moved} ${fixture.base}`,
      `  touch ${marker}`, "fi", "",
    ].join("\n"), { mode: 0o755 });
    await writeFile(join(fixture.origin, "hooks", "post-receive"), [
      "#!/bin/sh", "set -eu", "read -r old new ref",
      `later=$(git --git-dir ${origin} -c user.name=Fixture -c user.email=fixture@example.test commit-tree "$new^{tree}" -p "$new" -m "A later writer advanced main")`,
      `git --git-dir ${origin} update-ref "$ref" "$later" "$new"`, "",
    ].join("\n"), { mode: 0o755 });
    const input = batch(fixture);
    const request = {
      authority: { ...input.authority, write_permissions: [scope, unchanged] },
      request: {
        ...input.request,
        writes: [
          ...input.request.writes,
          { path: unchanged, sha256: sha256(unchangedBytes), immutable: true, baseline: { mode: "100644", oid: unchangedOid } },
        ],
      },
    };
    const result = await landCompletedMainBatch(request, fixture);
    const observed = await git(fixture.root, [...bare, "rev-parse", "main"]);
    expect(result).toMatchObject({ status: "landed", base: moved, observed_tip: observed, push_count: 2 });
    expect(result.candidate).not.toBe(observed);
    expect(await git(fixture.root, [...bare, "rev-list", "--parents", "-n", "1", "main^"]))
      .toBe(`${result.candidate} ${moved}`);
    expect(await git(fixture.root, [...bare, "diff-tree", "--no-commit-id", "--name-only", "-r", "main^"])).toBe(path);
    expect(await gitBytes(fixture.root, [...bare, "show", `main:${path}`])).toEqual(bytes);
    expect(await landCompletedMainBatch({
      ...request, authority: { ...request.authority, committer: { unavailable: "Missing configured identity" } },
    }, fixture)).toMatchObject({
      status: "already-on-main", push_count: 0, candidate: null, observed_tip: observed,
    });
  } finally {
    await fixture.close();
  }
}, 300_000);

test("a rejected push is retried even when checking it takes longer than the minimum wait", async () => {
  const fixture = await repositoryFixture();
  try {
    await completeFile(fixture.sourceRoot);
    const rejected = gitHookArgument(join(fixture.root, "rejected-once"));
    await writeFile(join(fixture.origin, "hooks", "pre-receive"), [
      "#!/bin/sh", "set -eu", `if test ! -f ${rejected}; then touch ${rejected}; exit 1; fi`, "",
    ].join("\n"), { mode: 0o755 });
    // Every fetch takes a second, so checking the rejected push outlasts the minimum wait.
    const slow = join(fixture.root, "slow-upload-pack.sh");
    await writeFile(slow, '#!/bin/sh\nsleep 1\nexec git upload-pack "$@"\n', { mode: 0o755 });
    await git(fixture.repository, ["config", "remote.origin.uploadpack", `sh ${gitHookArgument(slow)}`]);
    const input = batch(fixture);
    const retry = { ...input.authority.retry, minimum_confirm_seconds: 0.2 };
    const result = await landCompletedMainBatch({ ...input, authority: { ...input.authority, retry } }, fixture);
    expect(result).toMatchObject({ status: "landed", push_count: 2 });
  } finally {
    await fixture.close();
  }
}, 300_000);

test("a check of a push gets the job's deadline, and the minimum wait once that is spent", () => {
  const retry = PushRetrySchema.parse({
    deadline_seconds: { default: 300 }, base_step_seconds: 1, ceiling_seconds: 2, ceiling_after: 1,
  });
  const live = performance.now() + 120_000;
  expect(calculateConfirmationDeadline(retry, live)).toBe(live);
  expect(calculateConfirmationDeadline(retry, performance.now() - 1)).toBeGreaterThan(performance.now() + 29_000);
});

test.each(["refused", "lost", "landed", "lost-after-transport-failure"] as const)("%s post-push verification retains the attempt without retry", async scenario => {
  const fixture = await repositoryFixture();
  try {
    await completeFile(fixture.sourceRoot);
    const marker = join(fixture.root, "received");
    const origin = gitHookArgument(fixture.origin);
    const checkout = gitHookArgument(join(fixture.repository, ".git"));
    const unavailable = gitHookArgument(join(fixture.root, "unavailable.git"));
    await writeFile(join(fixture.origin, "hooks", "post-receive"), [
      "#!/bin/sh", "set -eu", "read -r old new ref",
      `printf '%s\\n' "$new" >> ${gitHookArgument(marker)}`,
      ...(scenario === "refused" ? [
        `git --git-dir ${checkout} config remote.origin.url ${unavailable}`,
      ] : scenario === "lost" ? [
        `later=$(git --git-dir ${origin} -c user.name=Fixture -c user.email=fixture@example.test commit-tree "$old^{tree}" -p "$new" -m "Remove the delivered output")`,
        `git --git-dir ${origin} update-ref "$ref" "$later" "$new"`,
      ] : scenario === "lost-after-transport-failure" ? [
        `git --git-dir ${origin} update-ref "$ref" "$old" "$new"`,
      ] : []), "",
    ].join("\n"), { mode: 0o755 });
    if (scenario === "landed" || scenario === "lost-after-transport-failure") {
      const receiver = join(fixture.root, "receive-and-fail.sh");
      // Complete the real receive, then fail the transport before Git exits.
      await writeFile(receiver, '#!/bin/sh\ngit receive-pack "$@" || exit "$?"\nexit 1\n', { mode: 0o755 });
      await git(fixture.repository, ["config", "remote.origin.receivepack", `sh ${gitHookArgument(receiver)}`]);
    }
    const result = await landCompletedMainBatch(batch(fixture), fixture);
    const status = scenario === "lost-after-transport-failure" ? "lost" : scenario;
    expect(result).toMatchObject({
      status, base: fixture.base, push_count: 1,
    });
    if (result.candidate === null) throw new Error("The attempted candidate must be reported");
    expect((await readFile(marker, "utf8")).trim().split("\n")).toEqual([result.candidate]);
    const bare = ["--git-dir", fixture.origin];
    if (status === "refused") {
      expect(result.observed_tip).toBeNull();
      expect(await git(fixture.root, [...bare, "rev-parse", "main"])).toBe(result.candidate);
    } else if (status === "lost") {
      expect(result.observed_tip).toBe(await git(fixture.root, [...bare, "rev-parse", "main"]));
      if (scenario === "lost") {
        expect(await git(fixture.root, [...bare, "rev-parse", "main^"])).toBe(result.candidate);
      } else {
        expect(result.observed_tip).toBe(fixture.base);
      }
      expect(await git(fixture.root, [...bare, "ls-tree", "main", "--", path])).toBe("");
    } else {
      expect(result.observed_tip).toBe(result.candidate);
      expect(await git(fixture.root, [...bare, "rev-parse", "main"])).toBe(result.candidate);
      expect(await gitBytes(fixture.root, [...bare, "show", `main:${path}`])).toEqual(bytes);
    }
  } finally {
    await fixture.close();
  }
}, 300_000);

test.each(["complete batch", "stale deletion", "partial replacement"] as const)(
  "guarded operations require every original baseline: %s",
  async scenario => {
    const fixture = await repositoryFixture();
    try {
      const replacement = "README.md";
      const removal = "aged.bin";
      const newBytes = new Uint8Array([0, 2, 255]);
      await writeFile(join(fixture.repository, removal), "Original data.\n");
      await git(fixture.repository, ["add", "--", removal]);
      await git(fixture.repository, ["commit", "-m", "Seed the deletion baseline"]);
      await git(fixture.repository, ["push", "origin", "HEAD:refs/heads/main"]);
      const source = await git(fixture.repository, ["rev-parse", "HEAD"]);
      const baseline = async (target: string) => ({
        mode: "100644",
        oid: await git(fixture.repository, ["rev-parse", `${source}:${target}`]),
      });
      const input = batch(fixture);
      const request = {
        authority: { ...input.authority, write_permissions: [scope, replacement], delete_permissions: [removal] },
        request: {
          ...input.request, source_tip: source,
          writes: [
            ...input.request.writes,
            { path: replacement, sha256: sha256(newBytes), immutable: false, baseline: await baseline(replacement) },
          ],
          deletions: [{ path: removal, baseline: await baseline(removal) }],
        },
      };
      await completeFile(fixture.sourceRoot);
      await writeFile(join(fixture.sourceRoot, replacement), newBytes);
      const mover = join(fixture.root, "mover");
      await git(fixture.root, ["clone", "--quiet", fixture.origin, mover]);
      const changed = scenario === "stale deletion" ? removal
        : scenario === "partial replacement" ? replacement : "unrelated.txt";
      await writeFile(join(mover, changed), scenario === "partial replacement" ? newBytes : "A competing write.\n");
      await git(mover, ["add", "--", changed]);
      await git(mover, ["commit", "-m", "Land competing work"]);
      await git(mover, ["push", "origin", "HEAD:refs/heads/main"]);
      const tip = await git(mover, ["rev-parse", "HEAD"]);
      const index = join(fixture.repository, ".git", "index");
      const before = await readFile(index);
      const delivered = await landCompletedMainBatch(request, fixture);
      const bare = ["--git-dir", fixture.origin];
      expect(await readFile(index)).toEqual(before);
      if (scenario !== "complete batch") {
        expect(delivered).toMatchObject({ status: "stale", refusal_paths: [changed], push_count: 0 });
        expect(await git(fixture.root, [...bare, "rev-parse", "main"])).toBe(tip);
        expect(await git(fixture.root, [...bare, "ls-tree", "main", "--", path])).toBe("");
        return;
      }
      expect(delivered).toMatchObject({ status: "landed", base: tip, push_count: 1 });
      expect(await git(fixture.root, [...bare, "rev-list", "--parents", "-n", "1", "main"])).toBe(`${delivered.candidate} ${tip}`);
      expect(await git(fixture.root, [...bare, "ls-tree", "main", "--", removal])).toBe("");
      expect(await gitBytes(fixture.root, [...bare, "show", `main:${replacement}`])).toEqual(newBytes);
      expect(await gitBytes(fixture.root, [...bare, "show", `main:${path}`])).toEqual(bytes);
      expect(await landCompletedMainBatch(request, fixture)).toMatchObject({ status: "already-on-main", push_count: 0 });
    } finally {
      await fixture.close();
    }
  }, 300_000,
);
