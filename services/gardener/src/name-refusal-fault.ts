/** Which fault does a word the ledger writer refuses a period with mean, for a door ledger or a planner ledger? */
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

// A planner file is never set aside and never adopted, so a source the maintainer cannot use is kept for a person and
// its period waits. A read-back that differs is a defect.
const PLANNER_FAULT_OF = {
  "missing-local-member": "packed-file-unreadable",
  "changed-member": "packed-file-unreadable",
  "malformed-member": "packed-file-unreadable",
  "unsupported-member": "packed-file-unreadable",
  "unreadable-member": "packed-file-unreadable",
  "overlapping-members": "packed-file-unreadable",
  "target-conflict": "manual-action",
  "settle-refused": "packed-file-unreadable",
  "unpackable-rows": "packed-file-unreadable",
  "file-too-large": "manual-action",
  "write-too-large": "manual-action",
  "write-refused": "packed-file-unreadable",
  "read-back": "raised",
} as const satisfies Record<PeriodRefusal, GardenerFault>;

/** The fault a planner period's refusal records. */
export function faultOfPlannerRefusal(reason: PeriodRefusal): GardenerFault {
  return PLANNER_FAULT_OF[reason];
}

/** The fault a refusal records. `kept` says the refused file is unreadable and stays where it is. */
export function faultOfRefusal(reason: PeriodRefusal, kept: KeptUnreadable | null): GardenerFault {
  if (kept === "own-file") return "packed-file-unreadable";
  if (kept === "kept-raw-file") return "manual-action";
  return FAULT_OF[reason];
}
