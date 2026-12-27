/** What bytes does a compact index have? */
import { CompactIndexSchema } from "@idhazh/common-contracts";
import type { CompactIndex } from "@idhazh/common-contracts";
import { serializeRecordsJson } from "@idhazh/common-contracts/records-json";
import type { z } from "zod";

// The stored format writes a list of objects one object a line; an index has exactly these two lists of objects.
const RECORD_LISTS: ReadonlySet<string> = new Set(["entries", "coverage"]);

type Entry = CompactIndex["entries"][number];
type Coverage = CompactIndex["coverage"][number];

// A quality field at its default is left out, as the stored format leaves out every field at its default.
function qualityFields(record: Entry | Coverage): Record<string, unknown> {
  return {
    ...(record.lost_days.length > 0 ? { lost_days: record.lost_days } : {}),
    ...(record.set_aside !== 0 ? { set_aside: record.set_aside } : {}),
  };
}

function entryRecord(entry: Entry): Record<string, unknown> {
  return {
    covers: entry.covers, rows: entry.rows, bytes: entry.bytes,
    ...(entry.file_sha256 === null || entry.file_sha256 === undefined ? {} : { file_sha256: entry.file_sha256 }),
    ...qualityFields(entry),
  };
}

function coverageRecord(record: Coverage): Record<string, unknown> {
  return { covers: record.covers, state: record.state, ...qualityFields(record) };
}

/** The ASCII bytes of one index in the stored format, the same bytes for the same index. */
export function serializeCompactIndex(index: z.input<typeof CompactIndexSchema>): Uint8Array {
  const checked = CompactIndexSchema.parse(index);
  const text = serializeRecordsJson({
    version: checked.version, ledger: checked.ledger, period: checked.period,
    entries: checked.entries.map(entryRecord),
    coverage: checked.coverage.map(coverageRecord),
    ...(checked.expired_through === null ? {} : { expired_through: checked.expired_through }),
  }, RECORD_LISTS);
  if (!/^[\x00-\x7f]*$/.test(text)) throw new TypeError("a compact index must serialize as ASCII");
  return Buffer.from(text, "ascii");
}
