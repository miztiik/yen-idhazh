/** Replace only the version and embeddings of an already published digest. */
import { isDeepStrictEqual } from "node:util";
import { applyEdits, modify } from "jsonc-parser";
import { DigestDaySchema, type DigestDay } from "@idhazh/common-contracts/schemas/digest-day";

export function writeBackfillEmbeddings(original: Uint8Array, repaired: DigestDay): Buffer {
  const source = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(original);
  const withVersion = applyEdits(source, modify(source, ["version"], repaired.version, {}));
  const output = applyEdits(withVersion, modify(withVersion, ["embeddings"], repaired.embeddings, {}));
  if (!isDeepStrictEqual(DigestDaySchema.parse(JSON.parse(output)), repaired)) {
    throw new Error(`Backfill would change content outside the vector repair: ${repaired.date}`);
  }
  return Buffer.from(output, "utf8");
}
