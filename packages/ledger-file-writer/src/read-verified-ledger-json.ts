/** What does an original ledger JSON-lines file prove about its stored rows? */
import { createHash } from "node:crypto";
import { FOOTER_METADATA_KEYS, OPTIONAL_FOOTER_METADATA_KEYS } from "@idhazh/common-contracts";
import { z } from "zod";
import { decodeLedgerEnvelope } from "./parquet/read-ledger-envelope";

const MetadataSchema = z.partialRecord(z.enum(FOOTER_METADATA_KEYS), z.string());
const JsonRowSchema = z.record(z.string(), z.unknown());
const utf8 = new TextDecoder("utf-8", { fatal: true });

export function readVerifiedLedgerJson(bytes: Uint8Array) {
  const split = bytes.indexOf(0x0a);
  if (split < 1 || bytes.at(-1) !== 0x0a) throw new Error("Ledger JSON lines must end with a newline");
  const header = MetadataSchema.parse(JSON.parse(utf8.decode(bytes.subarray(0, split))));
  for (const key of FOOTER_METADATA_KEYS) {
    if (!(OPTIONAL_FOOTER_METADATA_KEYS as readonly string[]).includes(key) && !Object.hasOwn(header, key)) {
      throw new Error(`Ledger JSON envelope is missing ${key}`);
    }
  }
  const envelope = decodeLedgerEnvelope(new Map(Object.entries(header)), "json");
  const contents = bytes.subarray(split + 1);
  if (createHash("sha256").update(contents).digest("hex") !== envelope.content_sha256) {
    throw new Error("Ledger JSON row digest differs from its envelope");
  }
  const rows = contents.length === 0 ? [] : utf8.decode(contents).slice(0, -1).split("\n")
    .map(line => JsonRowSchema.parse(JSON.parse(line)));
  return { envelope, rows };
}
