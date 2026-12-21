/** Confirm a loopback listener was free before spawn and belongs to the owned Linux process after bind. */
import { closeSync, openSync, readdirSync, readlinkSync, readSync } from "node:fs";
import net from "node:net";
import { WorkflowError } from "./contracts/summary-eval-artifacts.schema";

export async function assertPortUnbound(host: "127.0.0.1" | "::1", port: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen({ host, port, exclusive: true }, () => {
      probe.close(error => (error ? reject(error) : resolve()));
    });
  });
}

export function linuxProcessOwnsPort(
  pid: number,
  port: number,
  maxBytes: number,
  service: "llama" | "unieval",
): boolean {
  const inodes = new Set<string>();
  for (const entry of readdirSync(`/proc/${pid}/fd`)) {
    try {
      const link = readlinkSync(`/proc/${pid}/fd/${entry}`);
      if (link.startsWith("socket:[") && link.endsWith("]")) inodes.add(link.slice(8, -1));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
  }
  for (const table of ["tcp", "tcp6"]) {
    const fd = openSync(`/proc/${pid}/net/${table}`, "r");
    const buffer = Buffer.allocUnsafe(maxBytes + 1);
    let length = 0;
    try {
      while (length < buffer.length) {
        const read = readSync(fd, buffer, length, buffer.length - length, null);
        if (read === 0) break;
        length += read;
      }
    } finally {
      closeSync(fd);
    }
    if (length > maxBytes) throw new WorkflowError("RESPONSE_TOO_LARGE", "health", service);
    const rows = buffer.toString("ascii", 0, length).split("\n").slice(1);
    for (const row of rows) {
      const [, address, , state, , , , , , inode] = row.trim().split(/\s+/);
      if (state !== "0A" || address === undefined || inode === undefined) continue;
      const colon = address.lastIndexOf(":");
      if (colon >= 0 && Number.parseInt(address.slice(colon + 1), 16) === port && inodes.has(inode)) {
        return true;
      }
    }
  }
  return false;
}
