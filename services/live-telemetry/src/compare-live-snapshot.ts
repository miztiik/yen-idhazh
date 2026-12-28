/** Which built days does the live branch already hold unchanged, and what changed around them? */
import { LiveIndexSchema } from "@idhazh/common-contracts";
import type { LiveDayEntry, LiveIndex, LiveLedgerRecord } from "@idhazh/common-contracts";
import { LIVE_INDEX_PATH, SELF_TELEMETRY_LEDGER } from "./build-live-snapshot";
import type { LiveSnapshot } from "./build-live-snapshot";
import { readFooterValues } from "./read-footer-values";
import { readObjects } from "./read-git-objects";
import type { GitRun } from "./run-git";

/** A day whose rows did not change keeps the published file, so its bytes, hash and browser cache entry stay. */
export type KeptFile = Readonly<{ object: string; bytes: number; file_sha256: string }>;

export type LiveComparison = Readonly<{
  unchanged: boolean;
  ledgersChanged: number;
  /** Keyed by the file's path on the live branch. */
  kept: ReadonlyMap<string, KeptFile>;
}>;

type Records = Partial<Record<string, LiveLedgerRecord>>;

async function readBlob(git: GitRun, object: string): Promise<Uint8Array | null> {
  const done = await git(["cat-file", "blob", object]);
  return done.code === 0 ? done.stdout : null;
}

async function readRemoteIndex(git: GitRun, tip: string): Promise<LiveIndex | null> {
  const bytes = await readBlob(git, `${tip}:${LIVE_INDEX_PATH}`);
  if (bytes === null) return null;
  try {
    return LiveIndexSchema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)));
  } catch {
    return null;
  }
}

const dayOf = (records: Records, ledger: string, covers: string): LiveDayEntry | undefined =>
  records[ledger]?.days.find(day => day.covers === covers);

/**
 * Two builds of the same rows differ in bytes (the Parquet engine orders footer keys at random, and planner files get
 * random ids), so a published file is the same day when its row digest is.
 */
export async function compareLiveSnapshot(
  git: GitRun, tip: string | null, snapshot: LiveSnapshot,
): Promise<LiveComparison> {
  const names = Object.keys(snapshot.index.ledgers);
  const nothing: LiveComparison = {
    unchanged: false, ledgersChanged: names.filter(name => name !== SELF_TELEMETRY_LEDGER).length, kept: new Map(),
  };
  if (tip === null) return nothing;
  const remote = await readRemoteIndex(git, tip);
  if (remote === null) return nothing;

  const held: Records = remote.ledgers;
  const built: Records = snapshot.index.ledgers;
  const objects = await readObjects(git, tip, snapshot.files.map(file => file.path));
  const kept = new Map<string, KeptFile>();
  for (const [at, file] of snapshot.files.entries()) {
    const object = objects[at];
    const published = dayOf(held, file.ledger, file.covers);
    const day = dayOf(built, file.ledger, file.covers)!;
    if (object === null || object === undefined || published === undefined
      || published.rows !== day.rows || published.set_aside !== day.set_aside) continue;
    if (published.file_sha256 !== file.file_sha256) {
      const bytes = await readBlob(git, object);
      if (bytes === null || (await readFooterValues(bytes))?.get("content_sha256") !== file.content_sha256) continue;
    }
    kept.set(file.path, { object, bytes: published.bytes, file_sha256: published.file_sha256 });
  }

  const paths = new Map(snapshot.files.map(file => [`${file.ledger}/${file.covers}`, file.path]));
  const sameLedger = (name: string): boolean => {
    const record = built[name]!;
    const published = held[name];
    return published !== undefined && published.compact_through === record.compact_through
      && published.days.length === record.days.length
      && record.days.every((day, at) => published.days[at]!.covers === day.covers && kept.has(paths.get(`${name}/${day.covers}`)!));
  };
  const changed = names.filter(name => !sameLedger(name));
  return {
    unchanged: changed.length === 0 && remote.max_tail_days === snapshot.index.max_tail_days
      && Object.keys(held).every(name => built[name] !== undefined),
    ledgersChanged: changed.filter(name => name !== SELF_TELEMETRY_LEDGER).length,
    kept,
  };
}
