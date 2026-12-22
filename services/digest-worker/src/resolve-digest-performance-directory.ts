/** Keep retained machine evidence outside the flat digest item archive. */
import { lstat, mkdir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

function contains(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === "" || (!isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`));
}

function requireSeparate(items: string, performance: string): void {
  if (contains(items, performance) || contains(performance, items)) {
    throw new Error("Digest item and performance directories must not overlap");
  }
}

export async function resolveDigestPerformanceDirectory(
  itemsDirectory: string,
  performanceDirectory: string,
): Promise<string> {
  if (!itemsDirectory.trim() || !performanceDirectory.trim()) {
    throw new Error("Digest item and performance directories are required");
  }
  const items = resolve(itemsDirectory);
  const performance = resolve(performanceDirectory);
  requireSeparate(items, performance);
  await Promise.all([mkdir(items, { recursive: true }), mkdir(performance, { recursive: true })]);
  const [itemsInfo, performanceInfo] = await Promise.all([lstat(items), lstat(performance)]);
  if (!itemsInfo.isDirectory() || itemsInfo.isSymbolicLink()
    || !performanceInfo.isDirectory() || performanceInfo.isSymbolicLink()) {
    throw new Error("Digest item and performance paths must be regular directories");
  }
  const [actualItems, actualPerformance] = await Promise.all([realpath(items), realpath(performance)]);
  requireSeparate(actualItems, actualPerformance);
  return actualPerformance;
}
