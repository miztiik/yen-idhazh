/** Resolve only plain directories inside the checkout's private Publisher workspace. */
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { DeliveryPathSchema } from "@idhazh/data-delivery";

export function isWithinPublisherDirectory(parent: string, child: string) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}

export async function resolvePublisherWorkspace(root: string, path: string) {
  const repository = await realpath(root);
  const privateRoot = resolve(repository, "backend", "var");
  const workspace = resolve(repository, ...DeliveryPathSchema.parse(path).split("/"));
  if (workspace === privateRoot || !isWithinPublisherDirectory(privateRoot, workspace)) {
    throw new Error("Publisher workspace must be a private directory");
  }
  const [info, actual] = await Promise.all([lstat(workspace), realpath(workspace)]);
  if (!info.isDirectory() || info.isSymbolicLink() || actual !== workspace) {
    throw new Error("Publisher workspace must be a plain private directory");
  }
  return actual;
}

export async function resolvePublisherEvidence(root: string, startup: { workspace: string; directory: string }) {
  const [workspace, directory] = await Promise.all([
    resolvePublisherWorkspace(root, startup.workspace),
    resolvePublisherWorkspace(root, startup.directory),
  ]);
  if (!isWithinPublisherDirectory(workspace, directory)) {
    throw new Error("Publisher evidence must be inside the private workspace");
  }
  return { workspace, directory };
}
