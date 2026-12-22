/** Which fault does a word the ledger writer refuses a door period with mean, for the file it refused? */
import type { GardenerFault } from "@idhazh/common-contracts";
import type { PeriodRefusal } from "@idhazh/ledger-file-writer";

// An unreadable file that is kept rather than set aside: the period's own day file, or a raw file of a ledger whose
// declaration keeps unreadable members for a person.
export type KeptUnreadable = "own-file" | "kept-raw-file";

const FAULT_OF = {
  "missing-local-member": "raised",
  "changed-member": "raised",
  "malformed-member": "raised",
  "unsupported-member": "raised",
  "unreadable-member": "raised",
  "overlapping-members": "raised",
  "target-conflict": "raised",
  "settle-refused": "raised",
  "unpackable-rows": "raised",
  "file-too-large": "manual-action",
  "write-too-large": "manual-action",
  "write-refused": "raised",
  "read-back": "raised",
} as const satisfies Record<PeriodRefusal, GardenerFault>;

/** The fault a refusal records. `kept` says the refused file is unreadable and stays where it is. */
export function faultOfRefusal(reason: PeriodRefusal, kept: KeptUnreadable | null): GardenerFault {
  if (kept === "own-file") return "packed-file-unreadable";
  if (kept === "kept-raw-file") return "manual-action";
  return FAULT_OF[reason];
}
