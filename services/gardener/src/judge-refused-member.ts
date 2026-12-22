/** Is a file the ledger writer refused one that no build can read, and what does its footer say of it? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  StoredLedgerFileRefused, inspectStoredLedgerFile, newestStampOf,
  type DoorLedgerDeclaration, type PeriodRefusal, type StoredLedgerFileRefusal,
} from "@idhazh/ledger-file-writer";
import { STATE_DIRNAME } from "./name-ledger-folders";
import type { LedgerDoor } from "./read-ledger-door";

// `footer` is null when the footer reads well, so what the writer refused of the file is its rows.
export type RefusedMember = Readonly<{ unreadable: boolean; footer: StoredLedgerFileRefusal | null }>;

export type JudgeRefusedMemberInput<Row extends object> = Readonly<{
  repoRoot: string;
  door: LedgerDoor;
  declaration: DoorLedgerDeclaration<Row>;
  path: string;
  reason: PeriodRefusal;
}>;

export async function judgeRefusedMember<Row extends object>(input: JudgeRefusedMemberInput<Row>): Promise<RefusedMember> {
  const { repoRoot, path, reason } = input;
  const footer = await footerRefusalOf(input);
  // The writer also calls a file that is not Parquet at all unsupported, and that one no build can read.
  const unreadable = reason === "unreadable-member"
    || (reason === "unsupported-member" && footer === "unsupported-container" && !await isJsonLines(repoRoot, path));
  return { unreadable, footer };
}

async function footerRefusalOf<Row extends object>(input: JudgeRefusedMemberInput<Row>): Promise<StoredLedgerFileRefusal | null> {
  try {
    await inspectStoredLedgerFile({
      root: join(input.repoRoot, STATE_DIRNAME), path: input.path.slice(STATE_DIRNAME.length + 1),
      registration: input.door.registryEntry, maxSchemaVersion: newestStampOf(input.declaration.admission),
    });
    return null;
  } catch (error) {
    if (error instanceof StoredLedgerFileRefused) return error.reason;
    throw error;
  }
}

/** A JSON-lines ledger file is a form this build does not read yet, so it is never treated as broken. */
async function isJsonLines(repoRoot: string, path: string): Promise<boolean> {
  return path.endsWith(".json") || (await readFile(join(repoRoot, path)))[0] === "{".charCodeAt(0);
}
