/** Build an isolated checkout and disposable origin for delivery assertions. */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function git(directory: string, args: string[], extra: Record<string, string> = {}): Promise<string> {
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

export async function gitBytes(directory: string, args: string[]): Promise<Uint8Array> {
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

export async function repositoryFixture() {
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

export function gitHookArgument(path: string): string {
  return `'${path.replaceAll("\\", "/").replaceAll("'", "'\\''")}'`;
}
