/** Is the cluster child's supplied configuration private to this checkout? */
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";

export async function resolveOwnedConfigDir(root: string, value: string): Promise<string> {
  if (!isAbsolute(value)) throw new Error("Owned cluster configuration must be absolute");
  const [privateRoot, config] = await Promise.all([realpath(join(root, "backend", "var")), realpath(value)]);
  const part = relative(privateRoot, config);
  if (!part || part === ".." || part.startsWith(`..${sep}`) || isAbsolute(part)) {
    throw new Error("Owned cluster configuration must be inside private runtime storage");
  }
  const info = await lstat(value);
  if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Owned cluster configuration is not a directory");
  return config;
}
