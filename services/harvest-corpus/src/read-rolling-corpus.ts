/** Open only configured JSONL slots, or the original manifest's named parts during cutover. */
import { CORPUS_ACTIVE_DIRECTORY, CORPUS_MANIFEST_NAME } from "@idhazh/common-contracts/corpus-layout";
import { CorpusFault, CorpusRowSchema, CorpusSnapshotSchema } from "./declare-corpus-contracts";
import { RollingCorpusRowSchema, RotationCreditSchema, SCORED_CORPUS_ROW_VERSION } from "./declare-rolling-corpus";
import type { RollingCorpusRow, RotationCredit } from "./declare-rolling-corpus";

export const ROTATION_CREDIT_FILE = `${CORPUS_ACTIVE_DIRECTORY}/rotation.json`;
export const namedCorpusPart = (slot: number) => `${CORPUS_ACTIVE_DIRECTORY}/part-${slot}.jsonl`;
export const namedCorpusParts = (count: number) => Array.from({ length: count }, (_, index) => namedCorpusPart(index + 1));
const legacyPart = (name: string) => `${CORPUS_ACTIVE_DIRECTORY}/${name}.jsonl`;
const decode = (bytes: Uint8Array) => new TextDecoder("utf-8", { fatal: true }).decode(bytes);

export type RollingCorpus = {
  parts: Map<string, RollingCorpusRow[]>;
  partBytes: Map<string, number>;
  credit: RotationCredit | null;
  readPaths: string[];
  oldPaths: string[];
  storedBytes: number;
};
export type RollingCorpusLimits = { slots: number; maxPartBytes: number; maxTotalBytes: number; capacityRows: number };

export async function readRollingCorpus(
  read: (paths: readonly string[]) => Promise<Map<string, Uint8Array>>,
  limits: RollingCorpusLimits, signal: AbortSignal,
): Promise<RollingCorpus> {
  const slots = namedCorpusParts(limits.slots);
  const readPaths = [CORPUS_MANIFEST_NAME, ROTATION_CREDIT_FILE, ...slots];
  const initial = await read(readPaths);
  const manifest = initial.get(CORPUS_MANIFEST_NAME);
  const credit = initial.get(ROTATION_CREDIT_FILE);
  const parts = new Map<string, RollingCorpusRow[]>();
  const partBytes = new Map<string, number>();
  const oldPaths: string[] = [];
  let storedBytes = (manifest?.byteLength ?? 0) + (credit?.byteLength ?? 0);
  let rows = 0;
  const known = new Set<string>();
  function add(name: string, bytes: Uint8Array, mapRow: (row: unknown) => RollingCorpusRow) {
    storedBytes += bytes.byteLength;
    if (bytes.byteLength > limits.maxPartBytes || storedBytes > limits.maxTotalBytes) throw new CorpusFault("snapshot_limit");
    const lines = decode(bytes).split("\n");
    if (lines.at(-1) === "") lines.pop();
    const parsed = lines.map(line => {
      signal.throwIfAborted();
      if (++rows > limits.capacityRows) throw new CorpusFault("snapshot_limit");
      const row = mapRow(JSON.parse(line));
      if (row.url_key !== null && known.has(row.url_key)) throw new CorpusFault("invalid_snapshot");
      if (row.url_key !== null) known.add(row.url_key);
      return row;
    });
    parts.set(name, parsed);
    partBytes.set(name, bytes.byteLength);
  }
  try {
    signal.throwIfAborted();
    if (manifest !== undefined) {
      if (credit !== undefined || slots.some(name => initial.has(name))) throw new CorpusFault("invalid_snapshot");
      const legacy = CorpusSnapshotSchema.parse(JSON.parse(decode(manifest)));
      const names = legacy.parts.map(part => legacyPart(part.sha256));
      oldPaths.push(CORPUS_MANIFEST_NAME, ...names);
      readPaths.push(...names);
      const files = await read(names);
      for (const name of names) {
        const bytes = files.get(name);
        if (bytes === undefined) throw new CorpusFault("invalid_snapshot");
        add(name, bytes, value => {
          const original = CorpusRowSchema.parse(value);
          return { ...original, version: SCORED_CORPUS_ROW_VERSION, admitted_at: original.captured_at,
            publisher_id: null, substance_score: null };
        });
      }
    } else {
      for (const name of slots) {
        const bytes = initial.get(name);
        if (bytes !== undefined) add(name, bytes, value => RollingCorpusRowSchema.parse(value));
      }
    }
    if (storedBytes > limits.maxTotalBytes) throw new CorpusFault("snapshot_limit");
    return { parts, partBytes, oldPaths, readPaths, storedBytes,
      credit: credit === undefined ? null : RotationCreditSchema.parse(JSON.parse(decode(credit))) };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof CorpusFault) throw error;
    throw new CorpusFault("invalid_snapshot");
  }
}
