/** Which validated index does a file hold? */
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { COMPACT_INDEX_VERSION, CompactIndexSchema } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";

export type CompactIndexRefusal = "unreadable" | "version" | "invalid" | "mismatch";

/** A refusal names closed facts only (a stamp, a path inside the index), never the file's own text. */
export class CompactIndexError extends Error {
  override readonly name: string = "CompactIndexError";
  constructor(readonly reason: CompactIndexRefusal, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

export type ExpectedCompactIndex = Readonly<{ ledger: string; period: "daily" | "monthly" | "yearly" }>;

const MAXIMUM_FACTS = 5;
const STAMP_PATTERN = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2})?)?$/;

function describeIssues(error: z.ZodError): string {
  const facts = error.issues.slice(0, MAXIMUM_FACTS).map(issue => `${issue.path.join(".") || "(index)"}: ${issue.code}`);
  return `${facts.join("; ")}${error.issues.length > MAXIMUM_FACTS ? ` (${error.issues.length} total)` : ""}`;
}

/** Parses and validates one compact index, refusing any version this build does not read before reading the rest. */
export function parseCompactIndex(bytes: Uint8Array | string, expected?: ExpectedCompactIndex): CompactIndex {
  let value: unknown;
  try {
    value = JSON.parse(typeof bytes === "string" ? bytes : new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch (error) {
    throw new CompactIndexError("unreadable", "a compact index must be UTF-8 JSON", { cause: error });
  }
  const stamp = typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as { version?: unknown }).version : undefined;
  if (typeof stamp === "string" && stamp !== COMPACT_INDEX_VERSION) {
    throw new CompactIndexError("version", `this compact index is stamped ${STAMP_PATTERN.test(stamp) ? stamp : "with an unrecognized value"} and this build reads ${COMPACT_INDEX_VERSION}`);
  }
  const parsed = CompactIndexSchema.safeParse(value);
  if (!parsed.success) throw new CompactIndexError("invalid", `the compact index is invalid at ${describeIssues(parsed.error)}`, { cause: parsed.error });
  if (expected !== undefined && (parsed.data.ledger !== expected.ledger || parsed.data.period !== expected.period)) {
    throw new CompactIndexError("mismatch", `this index does not describe the ${expected.ledger} ${expected.period} period`);
  }
  return parsed.data;
}

export async function readCompactIndexFile(path: string, expected?: ExpectedCompactIndex): Promise<CompactIndex> {
  return parseCompactIndex(await readFile(path), expected);
}
