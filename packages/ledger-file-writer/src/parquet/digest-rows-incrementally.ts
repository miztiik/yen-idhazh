/** How is the canonical content digest of stored rows taken one slice of rows at a time? */
import { createHash } from "node:crypto";
import { serializeRowsBytes } from "./row-digest";
import type { LogicalField } from "./row-digest";

export type IncrementalRowDigest = {
  /** Adds the next rows in file order; the final digest equals `digestRows` over every slice joined. */
  update(rows: readonly Record<string, unknown>[]): void;
  /** Returns the lowercase SHA-256 hex digest; callable once. */
  digest(): string;
};

export function createIncrementalRowDigest(fields: readonly LogicalField[]): IncrementalRowDigest {
  const hash = createHash("sha256");
  return {
    update(rows) { hash.update(serializeRowsBytes(rows, fields)); },
    digest() { return hash.digest("hex"); },
  };
}
