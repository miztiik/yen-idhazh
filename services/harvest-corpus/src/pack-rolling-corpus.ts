/** Which named files change when residents are added, replaced or migrated? */
import { CorpusFault } from "./declare-corpus-contracts";
import type { RollingCorpusRow, RotationCredit } from "./declare-rolling-corpus";
import { namedCorpusParts, ROTATION_CREDIT_FILE } from "./read-rolling-corpus";
import type { RollingCorpus, RollingCorpusLimits } from "./read-rolling-corpus";

export function packRollingCorpus(input: {
  before: RollingCorpus; members: ReadonlySet<RollingCorpusRow>; credit: RotationCredit;
  limits: RollingCorpusLimits; signal: AbortSignal;
}) {
  const { before, members, limits, signal } = input;
  const slots = namedCorpusParts(limits.slots);
  const targetRows = Math.ceil(limits.capacityRows / slots.length);
  const residents = new Set<RollingCorpusRow>();
  const groups = slots.map(name => {
    const original = before.parts.get(name) ?? [];
    const rows = original.filter(row => members.has(row));
    for (const row of rows) residents.add(row);
    return { name, rows, changed: rows.length !== original.length,
      bytes: rows.reduce((count, row) => count + Buffer.byteLength(`${JSON.stringify(row)}\n`), 0) };
  });
  for (const row of members) {
    signal.throwIfAborted();
    if (residents.has(row)) continue;
    const size = Buffer.byteLength(`${JSON.stringify(row)}\n`);
    const fits = (group: (typeof groups)[number]) => group.bytes + size <= limits.maxPartBytes;
    const part = groups.find(group => group.rows.length < targetRows && fits(group)) ?? groups.find(fits);
    if (part === undefined) throw new CorpusFault("snapshot_limit");
    part.rows.push(row);
    part.bytes += size;
    part.changed = true;
  }
  const writes = new Map<string, Uint8Array>();
  const deletions = [...before.oldPaths];
  let storedBytes = 0;
  for (const part of groups) {
    signal.throwIfAborted();
    storedBytes += part.changed ? part.bytes : before.partBytes.get(part.name) ?? 0;
    if (!part.changed) continue;
    if (part.rows.length === 0) deletions.push(part.name);
    else writes.set(part.name, Buffer.from(`${part.rows.map(row => JSON.stringify(row)).join("\n")}\n`));
  }
  const credit = Buffer.from(`${JSON.stringify(input.credit)}\n`);
  storedBytes += credit.byteLength;
  if (storedBytes > limits.maxTotalBytes) throw new CorpusFault("snapshot_limit");
  writes.set(ROTATION_CREDIT_FILE, credit);
  return { writes, deletions, storedBytes };
}
