import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { expect, test } from "bun:test";
import { landCompletedMainBatch } from "../src/land-completed-main-batch";
import { git, gitBytes, gitHookArgument, repositoryFixture } from "./git-fixture";

const scope = "state/raw/pages-publications";
const path = `${scope}/day.parquet`;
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
    await writeFile(join(fixture.repository, ".gitattributes"), `${path} text eol=lf\n`);
    expect(await landCompletedMainBatch(input, fixture)).toMatchObject({
      status: "integrity-refused", detail: "Git filter changed confirmed bytes", refusal_paths: [path], push_count: 0,
    });
    expect(await git(fixture.root, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(fixture.base);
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

test("unavailable post-push verification retains the attempted commit without another push", async () => {
  const fixture = await repositoryFixture();
  try {
    await completeFile(fixture.sourceRoot);
    const marker = join(fixture.root, "received");
    const checkout = gitHookArgument(join(fixture.repository, ".git"));
    const unavailable = gitHookArgument(join(fixture.root, "unavailable.git"));
    await writeFile(join(fixture.origin, "hooks", "post-receive"), [
      "#!/bin/sh", "set -eu", "read -r old new ref",
      `printf '%s\\n' "$new" >> ${gitHookArgument(marker)}`,
      `git --git-dir ${checkout} config remote.origin.url ${unavailable}`, "",
    ].join("\n"), { mode: 0o755 });
    const result = await landCompletedMainBatch(batch(fixture), fixture);
    expect(result).toMatchObject({
      status: "refused", base: fixture.base, observed_tip: null, push_count: 1,
    });
    if (result.candidate === null) throw new Error("The attempted candidate must be reported");
    expect((await readFile(marker, "utf8")).trim().split("\n")).toEqual([result.candidate]);
    expect(await git(fixture.root, ["--git-dir", fixture.origin, "rev-parse", "main"])).toBe(result.candidate);
  } finally {
    await fixture.close();
  }
}, 300_000);
