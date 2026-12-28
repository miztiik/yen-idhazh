/** Which tree-change records does one run write, and what ID does each get? */
import { TreeChangeSchema, type TreeChange, type TreeChangeOp, type TreeLevel } from "@idhazh/common-contracts";
import { idOfChange } from "./allocate-tree-ids";

export type ChangeEntry = {
  op: TreeChangeOp;
  level: TreeLevel;
  subject_id: string;
  from_ids?: readonly string[];
  to_ids?: readonly string[];
  weight?: number | null;
  evidence?: TreeChange["evidence"];
  reason: string;
  /** Names the rule that decided this change, when it is not the run's. */
  rule_version?: string;
};

export type ChangeLog = { record: (entry: ChangeEntry) => void; changes: () => TreeChange[] };

/** The base snapshot is part of each ID, so a retry from the same base records the same changes. */
export function createChangeLog(input: {
  baseSnapshotId: string | null; decidedAt: string; ruleVersion: string;
}): ChangeLog {
  const changes = new Map<string, TreeChange>();
  return {
    record(entry) {
      const change = {
        op: entry.op, level: entry.level, subject_id: entry.subject_id,
        from_ids: [...entry.from_ids ?? []], to_ids: [...entry.to_ids ?? []],
      };
      const change_id = idOfChange(input.baseSnapshotId, change);
      changes.set(change_id, TreeChangeSchema.parse({
        change_id, ...change, weight: entry.weight ?? null, evidence: entry.evidence ?? {}, reason: entry.reason,
        rule_version: entry.rule_version ?? input.ruleVersion, decided_at: input.decidedAt,
      }));
    },
    changes: () => [...changes.values()],
  };
}
