/** Locate a private child of the caller's unchanged Linux cgroup v2 parent. */
import { statfsSync, statSync } from "node:fs";
import { posix } from "node:path";
import { readLinuxFile } from "../probe/proc-reader";
import { readCgroupToken } from "./task-cgroup-source";
import type { TaskCgroupSource } from "./task-cgroup-source";

export const CGROUP2_MOUNT = "/sys/fs/cgroup";
// Linux CGROUP2_SUPER_MAGIC, from linux/magic.h.
const CGROUP2_MAGIC = 0x63677270;
export type CgroupView = { membership: string; directory: string; fullHierarchy: boolean };
export type TaskCgroupLocation = CgroupView & { group: string; name: string; stamp: string };

export function groupMembership(pid: "self" | number, limit: number, maxAncestors: number): string | null {
  const raw = readLinuxFile(`/proc/${pid}/cgroup`, limit).value;
  const path = raw?.match(/^0::(\/(?:[A-Za-z0-9_.@:+-]+(?:\/[A-Za-z0-9_.@:+-]+)*)?)\n?$/)?.[1];
  if (path === undefined) return null;
  const parts = path === "/" ? [] : path.slice(1).split("/");
  if (parts.length + 1 > maxAncestors || parts.some(part => part === "." || part === "..")) return null;
  return path;
}

export function cgroupView(limit: number, maxAncestors: number): CgroupView | null {
  if (process.platform !== "linux") return null;
  const membership = groupMembership("self", limit, maxAncestors);
  const mounts = readLinuxFile("/proc/self/mountinfo", limit).value;
  if (membership === null || mounts === null) return null;
  const directory = posix.join(CGROUP2_MOUNT, membership);
  let unified = false;
  for (const line of mounts.trimEnd().split("\n")) {
    const [mount, type] = line.split(" - ");
    const fields = mount?.split(" ");
    const path = fields?.[4];
    if (path === CGROUP2_MOUNT) {
      if (unified || fields?.[3] !== "/" || !type?.startsWith("cgroup2 ")) return null;
      unified = true;
    } else if (path?.startsWith(`${CGROUP2_MOUNT}/`) && (path === directory || directory.startsWith(`${path}/`))) {
      return null;
    }
  }
  if (!unified || statfsSync(directory).type !== CGROUP2_MAGIC) return null;
  // cgroup.type exists at a namespace subtree root, but not at the real v2 root.
  const fullHierarchy = readLinuxFile(`${CGROUP2_MOUNT}/cgroup.type`, limit).reason === "missing_file"
    && readLinuxFile(`${CGROUP2_MOUNT}/cgroup.controllers`, limit).reason === null;
  return { membership, directory, fullHierarchy };
}

export function cgroupStamp(directory: string): string {
  const node = statSync(directory, { bigint: true });
  if (!node.isDirectory() || statfsSync(directory).type !== CGROUP2_MAGIC) throw new Error("Not a cgroup v2 directory");
  return `${node.dev}:${node.ino}`;
}

export function locateTaskCgroup(source: TaskCgroupSource, limit: number, maxAncestors: number): TaskCgroupLocation | null {
  const token = readCgroupToken(source);
  const view = token === null ? null : cgroupView(limit, maxAncestors - 1);
  if (token === null || view === null) return null;
  const group = posix.join(view.directory, token.name);
  if (cgroupStamp(group) !== token.stamp) return null;
  return { ...view, group, name: token.name, stamp: token.stamp };
}
