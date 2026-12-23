/** Which host rows does the ledger admit, from the first runner clocks to the hardware-only capture? */
import {
  HOST_FINGERPRINT_VERSION, HOST_HARDWARE_VERSION, HostFingerprintRowSchema, HostHardwareRowSchema,
  LEGACY_HOST_FINGERPRINT_VERSIONS, LegacyHostFingerprintRowSchema, projectRetainedHostClockCell,
  RETIRED_HOST_CLOCK,
} from "@idhazh/common-contracts";
import type { HostFingerprintRow, HostHardwareRow, LegacyHostFingerprintRow } from "@idhazh/common-contracts";
import { IDENTITY_COLUMNS } from "../admit-stored-ledger-row";
import type { LedgerAdmission } from "../declare-ledger-admission";

/** A host row as its file stored it: a legacy row stays legacy, so every original cell survives a repack. */
export type StoredHostRow = HostHardwareRow | HostFingerprintRow | LegacyHostFingerprintRow;

const cellsOf = (schema: { shape: object }): ReadonlySet<string> => new Set(Object.keys(schema.shape));
const HARDWARE_CELLS = cellsOf(HostHardwareRowSchema);
const FINGERPRINT_CELLS = cellsOf(HostFingerprintRowSchema);
const LEGACY_CELLS = cellsOf(LegacyHostFingerprintRowSchema);
const IDENTITY_CELLS: ReadonlySet<string> = new Set(IDENTITY_COLUMNS);
const LEGACY_VERSIONS: readonly unknown[] = LEGACY_HOST_FINGERPRINT_VERSIONS;

function cellsDeclaredBy(version: unknown): ReadonlySet<string> | undefined {
  if (version === HOST_HARDWARE_VERSION) return HARDWARE_CELLS;
  if (LEGACY_VERSIONS.includes(version)) return LEGACY_CELLS;
  return typeof version === "string" ? FINGERPRINT_CELLS : undefined;
}

/**
 * A compact file holds every generation of host row in one union layout, so a row carries null cells for the
 * columns its own generation never declared. Those nulls are layout padding; any other undeclared cell stays,
 * and the strict row contracts refuse it.
 */
function dropRetiredClockAndPadding(
  cells: Readonly<Record<string, unknown>>, file: { schemaVersion: string; tier: "raw" | "compact" },
): Record<string, unknown> {
  const projected = projectRetainedHostClockCell({ ...cells }, { rowSchemaVersion: file.schemaVersion, tier: file.tier });
  const declared = cellsDeclaredBy(projected.version);
  if (file.tier === "raw" || declared === undefined) return projected;
  return Object.fromEntries(Object.entries(projected).filter(([name, cell]) =>
    cell !== null || declared.has(name) || IDENTITY_CELLS.has(name)));
}

export const hostFingerprintAdmission: LedgerAdmission<StoredHostRow> = {
  contracts: [
    { schema: HostHardwareRowSchema, schemaVersion: HOST_HARDWARE_VERSION },
    { schema: HostFingerprintRowSchema, schemaVersion: HOST_FINGERPRINT_VERSION },
    { schema: LegacyHostFingerprintRowSchema, schemaVersion: LEGACY_HOST_FINGERPRINT_VERSIONS.at(-1)! },
  ],
  migrate: { retired: [RETIRED_HOST_CLOCK], apply: dropRetiredClockAndPadding },
  keepRecordedVersion: true,
  // Python refuses a host file whose row names another day than the identity cells beside it.
  rowBelongs: (row, identity) => row.date === identity.covers,
};
