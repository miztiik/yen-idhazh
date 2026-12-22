/** What does an original ledger JSON-lines file prove about its stored rows? */
import { createHash } from "node:crypto";
import { FOOTER_METADATA_KEYS, OPTIONAL_FOOTER_METADATA_KEYS } from "@idhazh/common-contracts";
import { z } from "zod";
import { decodeLedgerEnvelope } from "./parquet/read-ledger-envelope";

const MetadataSchema = z.partialRecord(z.enum(FOOTER_METADATA_KEYS), z.string());
const JsonRowSchema = z.record(z.string(), z.unknown());
const utf8 = new TextDecoder("utf-8", { fatal: true });

export function decodeLedgerJson(bytes: Uint8Array) {
  const text = utf8.decode(bytes);
  const lines = text.split(/\r\n|\n|\r/);
  if (lines.at(-1) === "") lines.pop();
  const header = MetadataSchema.parse(JSON.parse(lines.shift() ?? ""));
  for (const key of FOOTER_METADATA_KEYS) {
    if (!(OPTIONAL_FOOTER_METADATA_KEYS as readonly string[]).includes(key) && !Object.hasOwn(header, key)) {
      throw new Error(`Ledger JSON envelope is missing ${key}`);
    }
  }
  const envelope = decodeLedgerEnvelope(new Map(Object.entries(header)), "json");
  const split = bytes.indexOf(0x0a);
  const contents = split < 0 ? bytes.subarray(bytes.length) : bytes.subarray(split + 1);
  const rows = lines.map(line => JsonRowSchema.parse(JSON.parse(line)));
  return { envelope, rows, contents };
}

export function readVerifiedLedgerJson(bytes: Uint8Array) {
  if (bytes.indexOf(0x0a) < 1 || bytes.at(-1) !== 0x0a) throw new Error("Ledger JSON lines must end with a newline");
  const { envelope, rows, contents } = decodeLedgerJson(bytes);
  if (createHash("sha256").update(contents).digest("hex") !== envelope.content_sha256) {
    throw new Error("Ledger JSON row digest differs from its envelope");
  }
  return { envelope, rows };
}
