/** How is a candidate receipt retained before its delivery is attempted? */
import { randomUUID } from "node:crypto";
import { rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { createPublisherReceipt } from "./create-publisher-receipt";

export async function writePublisherReceipt(input: {
  directory: string;
  receipt: ReturnType<typeof createPublisherReceipt>;
  signal: AbortSignal;
}) {
  const destination = join(input.directory, "publisher-receipt.json");
  const temporary = join(input.directory, `.publisher-receipt-${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, input.receipt.bytes, { flag: "wx", mode: 0o600, signal: input.signal });
    input.signal.throwIfAborted();
    await rename(temporary, destination);
  } finally {
    await rm(temporary, { force: true });
  }
}
