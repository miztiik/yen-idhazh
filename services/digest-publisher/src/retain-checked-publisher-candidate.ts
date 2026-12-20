/** Retain only the checked writes as private evidence, never as a delivery input. */
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { PreparedDeliveryBatch } from "@idhazh/data-delivery";
import { readBoundedWorkerFile } from "./read-bounded-worker-file";

export async function retainCheckedPublisherCandidate(input: {
  directory: string;
  sourceRoot: string;
  batch: PreparedDeliveryBatch;
  maxFileBytes: number;
  signal: AbortSignal;
}) {
  const { directory, sourceRoot, batch, signal } = input;
  const writes = batch.operations.filter(operation => operation.kind !== "delete");
  if (writes.length === 0) return;
  const temporary = await mkdtemp(join(directory, ".checked-"));
  try {
    for (const write of writes) {
      const bytes = await readBoundedWorkerFile(join(sourceRoot, ...write.source_path.split("/")), input.maxFileBytes, signal);
      if (createHash("sha256").update(bytes).digest("hex") !== write.sha256) {
        throw new Error("Checked candidate bytes changed before evidence retention");
      }
      const target = join(temporary, ...write.path.split("/"));
      await mkdir(dirname(target), { recursive: true, mode: 0o700 });
      await writeFile(target, bytes, { flag: "wx", mode: 0o600, signal });
    }
    signal.throwIfAborted();
    await rename(temporary, join(directory, "checked-candidate"));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
