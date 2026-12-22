/** What does one planner period hold when its members are named, not listed, and the answer is the widened receipt? */
import { PlannerLedgerNameSchema } from "@idhazh/common-contracts";
import type { PlannerMaintenanceFailure } from "@idhazh/common-contracts";
import type { CapturedMembers } from "../capture-planner-members";
import type { PlannerLedgerDeclaration } from "../ledger-declaration";
import type { LedgerRegistration, LedgerSettings } from "../ledger-types";
import { packPlannerPeriod } from "../pack-planner-period";
import type { NamedPeriodSources } from "./name-period-sources";
import type { CompactPeriodName, PeriodNotices, PeriodOutcome } from "./period-maintenance-result";
import type { MaintenanceStage } from "./period-maintenance-failure";

export type NamedPlannerPeriodInput<Row extends object> = Readonly<{
  root: string;
  declaration: PlannerLedgerDeclaration<Row>;
  registry: LedgerRegistration;
  settings: LedgerSettings;
  period: CompactPeriodName;
  covers: string;
  named: NamedPeriodSources;
  /** How many raw files the whole period is built from at most, by file name: the planner's own rule, not a day's. */
  maxRawFiles: number;
  stagingRoot: string;
}>;

const NO_NOTICES: PeriodNotices = { droppedCells: [], unreadablePreferences: [] };

/** The planner packer's steps mapped onto the maintenance stages; a new planner step does not compile until it is placed. */
const STAGE_OF = {
  "decode-request": "name-sources", "validate-request": "name-sources", "validate-result": "name-sources",
  "capture-members": "inspect-sources", "read-sources": "read-sources", "verify-sources": "read-sources",
  "settle-rows": "settle-rows", "validate-staging": "write-compact", "write-compact": "write-compact",
  "verify-output": "verify-output", "verify-sources-after-write": "verify-sources-after-write",
} as const satisfies Record<PlannerMaintenanceFailure["stage"], MaintenanceStage>;

/**
 * The planner family keeps its own rules (a settlement across the period, a cap on the period's raw files, one row group
 * for a year, no writer identity), so this names the members for the same packer the planner scheduler's CLI uses and
 * widens its receipt. The CLI lists a period's folders; the caller here already did.
 */
export async function packNamedPlannerPeriod<Row extends object>(
  input: NamedPlannerPeriodInput<Row>, onStage: (stage: MaintenanceStage) => void,
): Promise<PeriodOutcome> {
  const { declaration, named } = input;
  const members: CapturedMembers = { raw: new Map<string, string[]>(), compact: new Set(named.compact.map(source => source.path)) };
  for (const source of named.raw) {
    const held = members.raw.get(source.day) ?? [];
    members.raw.set(source.day, held);
    held.push(source.path);
  }
  const outcome = await packPlannerPeriod(
    input.root,
    {
      ledger: PlannerLedgerNameSchema.parse(declaration.ledger), period: input.period, covers: input.covers,
      registration: input.registry, settings: input.settings, maxRawFiles: input.maxRawFiles,
      stagingRoot: input.stagingRoot,
    },
    declaration,
    async () => members,
    stage => onStage(STAGE_OF[stage]),
  );
  switch (outcome.status) {
    case "written":
      return { ...outcome, row_groups: 1, built_from: 0, notices: NO_NOTICES };
    case "empty":
      return {
        status: "empty", expected_target_sha256: null, carried_over: false, input_files: [], delete_paths: [],
        notices: NO_NOTICES,
      };
    case "unchanged":
      return outcome;
    case "refused":
      return outcome;
  }
}
