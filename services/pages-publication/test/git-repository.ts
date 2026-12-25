/** How does a test build a small committed checkout with a configured corpus? */
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";

export const DATASET = "corpus/test-pages";

export async function git(root: string, ...args: string[]): Promise<string> {
  const child = Bun.spawn(["git", "-C", root,
    "-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
  { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited,
  ]);
  if (code !== 0) throw new Error(`git ${args[0]} failed: ${stderr}`);
  return stdout.trim();
}

export async function commitFiles(root: string, files: Readonly<Record<string, string>>): Promise<string> {
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await Bun.write(path, content);
  }
  await git(root, "add", "--", ...Object.keys(files));
  await git(root, "commit", "--quiet", "-m", "a change");
  return git(root, "rev-parse", "HEAD");
}

export async function initRepository(root: string): Promise<string> {
  await git(root, "init", "--quiet");
  return commitFiles(root, {
    "frontend/src/page.ts": "export const page = 1;\n",
    "config/corpus-harvester/harvest-corpus.json": `{"dataset_root":"${DATASET}"}\n`,
  });
}
