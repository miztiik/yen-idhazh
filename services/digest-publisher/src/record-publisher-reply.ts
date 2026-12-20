/** Retain one verified reply independently of the HTTP connection that requested it. */
import { watch } from "node:fs";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { PublishDigestReplySchema } from "./declare-publisher-contracts";
import type { PublishDigestReply } from "./declare-publisher-contracts";

const REPLY_FILENAME = "publisher-command-result.json";

export async function readPublisherReply(directory: string, maximumBytes: number) {
  const path = join(directory, REPLY_FILENAME);
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > maximumBytes) {
      throw new Error("Publisher reply is not a bounded plain file");
    }
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  const body = await readOwnedResponse(new Response(Bun.file(path)), maximumBytes);
  return PublishDigestReplySchema.parse(body);
}

export function recordPublisherReply(directory: string, encoded: Buffer) {
  return writeAtomically(join(directory, REPLY_FILENAME), encoded);
}

export function waitForPublisherReply(directory: string, maximumBytes: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<PublishDigestReply>((resolve, reject) => {
    // An atomic rename can be reported only under the old name. Always recheck the one target.
    const watcher = watch(directory, { persistent: false }, () => observe());
    let settled = false;
    function finish(complete: () => void) {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", aborted);
      watcher.close();
      complete();
    }
    function aborted() { finish(() => reject(signal.reason)); }
    function observe() {
      void readPublisherReply(directory, maximumBytes).then(
        reply => { if (reply !== undefined) finish(() => resolve(reply)); },
        error => finish(() => reject(error)),
      );
    }
    watcher.once("error", error => finish(() => reject(error)));
    signal.addEventListener("abort", aborted, { once: true });
    if (signal.aborted) aborted();
    else observe();
  });
}
