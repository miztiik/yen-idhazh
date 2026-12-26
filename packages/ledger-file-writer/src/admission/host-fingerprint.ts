/** Which host rows does the ledger admit, from the first runner clocks to the hardware-only capture? */
import {
  HOST_FINGERPRINT_READ_VERSIONS, HOST_FINGERPRINT_VERSION, HOST_HARDWARE_VERSION,
  HostFingerprintRowSchema, HostHardwareRowSchema, LEGACY_HOST_FINGERPRINT_VERSIONS,
  LegacyHostFingerprintRowSchema, projectRetainedHostClockCell, RETIRED_HOST_CLOCK,
} from "@idhazh/common-contracts";
import type { HostFingerprintRow, HostHardwareRow, LegacyHostFingerprintRow } from "@idhazh/common-contracts";
import { IDENTITY_COLUMNS } from "../admit-stored-ledger-row";
import type { LedgerAdmission } from "../declare-ledger-admission";
import { columnsOfLayout } from "../host-layout";
import type { HostLayout } from "../host-layout";
import type { ArrowColumn } from "../parquet/arrow-builder";
import { appendIdentityColumns } from "../row-schema";
import { storedColumnTypesFit, storedColumnsMatch } from "../stored-column-layout";

/** A host row as its file stored it: a legacy row stays legacy, so every original cell survives a repack. */
export type StoredHostRow = HostHardwareRow | HostFingerprintRow | LegacyHostFingerprintRow;

const cellsOf = (schema: { shape: object }): ReadonlySet<string> => new Set(Object.keys(schema.shape));
const HARDWARE_CELLS = cellsOf(HostHardwareRowSchema);
const FINGERPRINT_CELLS = cellsOf(HostFingerprintRowSchema);
const LEGACY_CELLS = cellsOf(LegacyHostFingerprintRowSchema);
const IDENTITY_CELLS: ReadonlySet<string> = new Set(IDENTITY_COLUMNS);
const LEGACY_VERSIONS: readonly unknown[] = LEGACY_HOST_FINGERPRINT_VERSIONS;
const KNOWN_STAMPS = new Set([
  HOST_HARDWARE_VERSION, ...HOST_FINGERPRINT_READ_VERSIONS, ...LEGACY_HOST_FINGERPRINT_VERSIONS,
]);
const NATIVE_LAYOUT: HostLayout = { historical: false, legacyCpu: false };
const HISTORICAL_LAYOUT: HostLayout = { historical: true, legacyCpu: false };
const LEGACY_LAYOUT: HostLayout = { historical: true, legacyCpu: true };
const RETIRED_CLOCK_COLUMN: ArrowColumn = {
  name: RETIRED_HOST_CLOCK,
  nullable: true,
  type: { kind: "scalar", scalar: "int64", nullable: true },
};

function hostColumns(layout: HostLayout, envelopeVersion: string, retiredClock = false) {
  return [
    ...appendIdentityColumns(columnsOfLayout(layout), envelopeVersion),
    ...(retiredClock ? [RETIRED_CLOCK_COLUMN] : []),
  ];
}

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
  fileColumnsComplete(columns, file) {
    if (!KNOWN_STAMPS.has(file.schemaVersion)) return false;
    if (file.schemaVersion === HOST_HARDWARE_VERSION) {
      return storedColumnsMatch(columns, [hostColumns(NATIVE_LAYOUT, file.envelopeVersion)]);
    }
    if (file.schemaVersion === HOST_FINGERPRINT_VERSION) {
      return storedColumnsMatch(columns, [
        hostColumns(HISTORICAL_LAYOUT, file.envelopeVersion),
        hostColumns(LEGACY_LAYOUT, file.envelopeVersion),
      ]);
    }
    return storedColumnTypesFit(
      columns,
      hostColumns(LEGACY_LAYOUT, file.envelopeVersion, true),
    );
  },
  // Python refuses a host file whose row names another day than the identity cells beside it.
  rowBelongs: (row, identity, envelope) => row.date === identity.covers
    && (envelope.tier !== "raw" || (
      (row.version === HOST_HARDWARE_VERSION)
      === (envelope.row_schema_version === HOST_HARDWARE_VERSION)
    )),
};
