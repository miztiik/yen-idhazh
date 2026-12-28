/** Did one commit range add or change a file under config/ that no check reads? */
import { spawnSync } from "node:child_process";

function git(root: string, args: string[]): string {
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8", maxBuffer: 16 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"],
  });
  if (result.error || result.status !== 0) throw new Error(`git ${args[0]} failed for the config change range`);
  return result.stdout;
}

/** The paths below config/ that base..head added or changed; a deleted file is its check's to miss. */
export function changedConfigFiles(root: string, base: string, head: string): string[] {
  const ancestor = git(root, ["merge-base", base, head]).trim();
  return git(root, ["diff", "--name-only", "--no-renames", "--diff-filter=d", "-z", `${ancestor}...${head}`, "--", "config"])
    .split("\0").filter(Boolean).map((path) => path.slice("config/".length));
}

export function unlistedConfigFiles(changed: readonly string[], listed: ReadonlySet<string>): string[] {
  return changed.filter((file) => !listed.has(file));
}
