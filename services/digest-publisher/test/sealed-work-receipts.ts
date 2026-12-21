/** Builds one shard's sealed receipts archive in memory from the real manifest contract. */
import { createHash } from "node:crypto";
import {
  WORK_RECEIPTS_MANIFEST_FILE, WORK_RECEIPTS_MANIFEST_VERSION,
} from "@idhazh/common-contracts/schemas/work-receipts-manifest";
import { ZipFile } from "yazl";
import { workShardWriter } from "../src/derive-work-receipt-scopes";

export const WORK_DAY = "2026-12-21";
export const WORK_RUN = { runId: "2026-12-21-123", attempt: 1 };
export const healthFileId = (shard: number) => `0190b1c2-3d4e-8f5a-9b6c-7d8e9f0a1b0${shard}`;
export const healthRows = (shard: number) => `item-health rows of shard ${shard}`;
export const traceLines = (shard: number) => `trace lines of shard ${shard}`;
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

export type SealedParts = {
  manifest: { version: string; date: string; writer: unknown; files: { scope: string; file_id: string | null; sha256: string }[] };
  members: Record<string, string>;
};

export async function sealedShard(input: {
  shard: number;
  revision: string;
  change?: (parts: SealedParts) => void;
}): Promise<Uint8Array> {
  const { shard } = input;
  const parts: SealedParts = {
    manifest: {
      version: WORK_RECEIPTS_MANIFEST_VERSION, date: WORK_DAY, writer: workShardWriter({ ...WORK_RUN, revision: input.revision, shard }),
      files: [
        { scope: "item-health", file_id: healthFileId(shard), sha256: sha256(healthRows(shard)) },
        { scope: "traces", file_id: null, sha256: sha256(traceLines(shard)) },
      ],
    },
    members: { [`${healthFileId(shard)}.parquet`]: healthRows(shard), "trace.jsonl": traceLines(shard) },
  };
  input.change?.(parts);
  const zip = new ZipFile();
  const chunks: Buffer[] = [];
  zip.outputStream.on("data", chunk => chunks.push(Buffer.from(chunk)));
  const finished = new Promise<Buffer>((resolve, reject) => {
    zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
    zip.outputStream.on("error", reject);
  });
  const members = { ...parts.members, [WORK_RECEIPTS_MANIFEST_FILE]: JSON.stringify(parts.manifest) };
  for (const [name, text] of Object.entries(members)) zip.addBuffer(Buffer.from(text), name, { compress: false });
  zip.end();
  return finished;
}
