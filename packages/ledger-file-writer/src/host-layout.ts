/** Which physical columns does one packed host file take, from the generations of row it holds? */
import { z } from "zod";
import {
  HOST_FINGERPRINT_READ_VERSIONS, HOST_FINGERPRINT_VERSION, HOST_HARDWARE_VERSION, HostFingerprintRowSchema,
  HostHardwareRowSchema, LEGACY_HOST_FINGERPRINT_VERSIONS, LegacyHostFingerprintRowSchema, RowIdentitySchema,
} from "@idhazh/common-contracts";
import type { StoredHostRow } from "./admission/host-fingerprint";
import type { PackedFileFacts, UnionLayout } from "./ledger-declaration";
import type { LedgerRowContract, StoredLedgerRow } from "./ledger-types";
import { MaintenanceRefusal } from "./maintenance-refusal";
import type { ArrowColumn } from "./parquet/arrow-builder";
import { describeObjectSchema } from "./row-schema";
import { HOST_MODEL_FIELDS, LEGACY_CPU_FIELDS } from "./settle/refuse-discarded-host-history";

/**
 * Port of Python's `HostLayout` without its retired-clock flag: no packed file is ever written with the retired
 * whole-job timer, because every reading and every choice below sets it false.
 */
export type HostLayout = Readonly<{
  /** The `2026-11-28` compatibility columns, which keep the model and prompt measurements. */
  historical: boolean;
  /** The four CPU columns the first host schemas used, carried under their original names. */
  legacyCpu: boolean;
}>;

const KNOWN_STAMPS: ReadonlySet<string> = new Set([
  ...LEGACY_HOST_FINGERPRINT_VERSIONS, ...HOST_FINGERPRINT_READ_VERSIONS, HOST_HARDWARE_VERSION,
]);
const LEGACY_STAMPS: ReadonlySet<string> = new Set(LEGACY_HOST_FINGERPRINT_VERSIONS);
const IDENTITY_NAMES: ReadonlySet<string> = new Set(Object.keys(RowIdentitySchema.shape));

const NATIVE: HostLayout = { historical: false, legacyCpu: false };
const unpackable = () => new MaintenanceRefusal("unpackable-rows");

export const stampOfLayout = ({ historical }: HostLayout): string =>
  historical ? HOST_FINGERPRINT_VERSION : HOST_HARDWARE_VERSION;

const mergeLayouts = (left: HostLayout, right: HostLayout): HostLayout => ({
  historical: left.historical || right.historical, legacyCpu: left.legacyCpu || right.legacyCpu,
});

/** Port of `layout_for_rows`: what the original rows need, whatever file they came from. */
export function layoutOfRows(rows: readonly StoredLedgerRow<StoredHostRow>[]): HostLayout {
  let layout = NATIVE;
  for (const { row } of rows) {
    const { version } = row as { version?: unknown };
    if (typeof version !== "string" || !KNOWN_STAMPS.has(version)) throw unpackable();
    layout = mergeLayouts(layout, { historical: version !== HOST_HARDWARE_VERSION, legacyCpu: LEGACY_STAMPS.has(version) });
  }
  return layout;
}

/**
 * Port of `packed_source_layout` for one file: what the file's footer says it holds, without reading a row. Only a
 * compact file may mix generations; a raw hardware capture is the native layout whatever it carries.
 */
export function layoutOfFile({ envelope, columns, rows }: PackedFileFacts): HostLayout {
  if (rows === 0) return NATIVE;
  const names = new Set(columns);
  const legacyCpu = [...LEGACY_CPU_FIELDS].some(name => names.has(name));
  const stamp = envelope.row_schema_version;
  if (stamp === HOST_HARDWARE_VERSION || stamp === HOST_FINGERPRINT_VERSION) {
    if (envelope.tier === "raw" && stamp === HOST_HARDWARE_VERSION) return NATIVE;
    return { historical: legacyCpu || [...HOST_MODEL_FIELDS].some(name => names.has(name)), legacyCpu };
  }
  return { historical: true, legacyCpu };
}

const columnsByLayout = new Map<string, readonly ArrowColumn[]>();

/** The model's columns, then the legacy CPU columns; the writer appends the identity cells the model does not name. */
export function columnsOfLayout(layout: HostLayout): readonly ArrowColumn[] {
  const key = `${layout.historical}/${layout.legacyCpu}`;
  const held = columnsByLayout.get(key);
  if (held !== undefined) return held;
  const model = describeObjectSchema(layout.historical ? HostFingerprintRowSchema : HostHardwareRowSchema).fields;
  const legacy = layout.legacyCpu
    ? describeObjectSchema(LegacyHostFingerprintRowSchema).fields.filter(({ name }) => LEGACY_CPU_FIELDS.has(name)) : [];
  const columns = [...model, ...legacy.filter(({ name }) => !model.some(held => held.name === name))];
  columnsByLayout.set(key, columns);
  return columns;
}

function schemaOf(column: ArrowColumn): z.ZodType {
  const { type } = column;
  if (type.kind !== "scalar" || type.scalar === undefined) throw new TypeError(`host column ${column.name} is not a scalar`);
  if (type.scalar === "string") return column.nullable ? z.string().nullable().default(null) : z.string();
  if (type.scalar === "int64") return column.nullable ? z.int().nullable().default(null) : z.int();
  if (type.scalar === "float64") return column.nullable ? z.number().nullable().default(null) : z.number();
  return column.nullable ? z.boolean().nullable().default(null) : z.boolean();
}

/**
 * The contract the writer holds a layout's rows to: every column of the layout, a nullable one padded with null, and no
 * cell the layout lacks. A row with such a cell would lose it, so `chooseHostLayout` refuses the rows first.
 */
export function contractOfLayout(layout: HostLayout): LedgerRowContract<object> {
  return {
    schema: z.strictObject(Object.fromEntries(columnsOfLayout(layout).map(column => [column.name, schemaOf(column)]))),
    schemaVersion: stampOfLayout(layout),
  };
}

/** The layout's contract, refused when a row holds a cell the layout lacks, which writing it would drop. */
function contractKeeping(layout: HostLayout, rows: readonly StoredLedgerRow<StoredHostRow>[]): LedgerRowContract<object> {
  const allowed = new Set([...columnsOfLayout(layout).map(({ name }) => name), ...IDENTITY_NAMES]);
  for (const { row } of rows) {
    if (Object.keys(row).some(name => !allowed.has(name))) throw unpackable();
  }
  return contractOfLayout(layout);
}

/**
 * Port of `render_period` and `render_grouped_period` for host rows: a day or a month takes the layout its rows need, a
 * year the layout its month files' footers show, and every original cell must survive.
 */
export const hostUnionLayout: UnionLayout<StoredHostRow> = {
  choose({ period, rows, files }) {
    const layout = period === "yearly"
      ? files.map(layoutOfFile).reduce(mergeLayouts, NATIVE) : layoutOfRows(rows);
    return contractKeeping(layout, rows);
  },
  chooseForRows: rows => contractKeeping(layoutOfRows(rows), rows),
};
