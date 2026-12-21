/** Where do the Gardener tests plant the files a task reads, and how are they cleaned up? */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const roots: string[] = [];

/** A fresh folder outside the repository, removed by `removeCheckouts`. */
export async function makeFolder(prefix = "gardener-checkout-"): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}

/** Write each named file under `root`, holding the text given, so sizes differ where the texts do. */
export async function plantFiles(root: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [relative, text] of Object.entries(files)) {
    const path = join(root, ...relative.split("/"));
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
}

/** A fresh checkout folder holding these files. */
export async function makeCheckout(files: Readonly<Record<string, string>> = {}): Promise<string> {
  const root = await makeFolder();
  await plantFiles(root, files);
  return root;
}

export async function removeCheckouts(): Promise<void> {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
}
