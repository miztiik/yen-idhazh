/** Retain one verified reply independently of the HTTP connection that requested it. */
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import { writeAtomically } from "@idhazh/ledger-file-writer";
import { readOwnedResponse } from "@idhazh/serve-pipeline-apis/response";
import { PublishDigestReplySchema } from "./declare-publisher-contracts";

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
