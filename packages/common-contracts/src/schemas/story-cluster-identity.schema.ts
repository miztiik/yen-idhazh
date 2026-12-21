/** Which accepted UUID evidence and candidate lifecycle changes cross cluster, Assembly, and ledger boundaries? */
import { z } from "zod";
import { reject } from "./primitives";

export const UUID_EVIDENCE_VERSION = "2026-12-06" as const;
// Protocol constant: changing it changes every newly minted identity on retry.
export const CLUSTER_UUID_NAMESPACE = "e5648834-5879-5ab4-93bb-10d94bb21d57" as const;

const ISO_INSTANT = /^(\d{4}-\d{2}-\d{2})[Tt _](\d{2}:\d{2})(?::(\d{2})(?:[.,](\d+))?)?(?:[Zz]|([+\-\u2212])(\d{2}):?(\d{2}))$/;
const ZERO_OFFSET = /(?:[Zz]|[+\-\u2212]00:?00)$/;
const EPOCH_INSTANT = /^([+-]?)(?=\d|\.\d)(\d*)(\.\d*(?:[eE][+-]?\d+)?)?$/;
const WIRE_INSTANT = new RegExp(`${ISO_INSTANT.source}|${EPOCH_INSTANT.source}`);
const WIRE_UTC = new RegExp(`${ZERO_OFFSET.source}|${EPOCH_INSTANT.source}`);

const MICROS_PER_MILLISECOND = 1_000n;
const MICROS_PER_SECOND = 1_000_000n;
const MICROS_PER_HOUR = 3_600_000_000;
const MICROS_PER_DAY = 24n * BigInt(MICROS_PER_HOUR);
const MILLIS_PER_MINUTE = 60_000;
const EPOCH_SECONDS_LIMIT = 20_000_000_000n;
const MAX_TIMEDELTA_DAYS = 999_999_999n;
const FIRST_INSTANT = BigInt(Date.parse("0001-01-01T00:00:00Z")) * MICROS_PER_MILLISECOND;
const LAST_INSTANT = BigInt(Date.parse("9999-12-31T23:59:59Z")) * MICROS_PER_MILLISECOND
  + MICROS_PER_SECOND - 1n;

function inDatetimeRange(micros: bigint): boolean {
  return micros >= FIRST_INSTANT && micros <= LAST_INSTANT;
}

function readEpochDigits(digits: string): bigint | undefined {
  if (digits.length < 19) return BigInt(digits);
  let value = 0n;
  for (const digit of digits) {
    value = BigInt.asIntN(64, value * 10n + BigInt(digit));
    if (value < 0n) return undefined;
  }
  return value;
}

function inferredEpochMicros(value: bigint): bigint {
  return value * (value > EPOCH_SECONDS_LIMIT || value < -EPOCH_SECONDS_LIMIT
    ? MICROS_PER_MILLISECOND
    : MICROS_PER_SECOND);
}

function readEpochMicros(text: string): bigint | undefined {
  const match = EPOCH_INSTANT.exec(text);
  if (!match) return undefined;
  const [, sign, digits = "", decimal] = match;
  const magnitude = readEpochDigits(digits);
  if (magnitude === undefined) return undefined;
  if (decimal === undefined) return inferredEpochMicros(sign === "-" ? -magnitude : magnitude);

  const epoch = Number(text);
  if (!Number.isFinite(epoch)) return undefined;
  const normalized = Math.abs(epoch) > Number(EPOCH_SECONDS_LIMIT) ? epoch / 1_000 : epoch;
  const seconds = Math.floor(normalized);
  const fraction = Math.round((normalized - seconds) * Number(MICROS_PER_SECOND));
  return inferredEpochMicros(BigInt(seconds)) + BigInt(fraction);
}

function readInstantMicros(text: string): bigint | undefined {
  if (typeof text !== "string") return undefined;
  const match = ISO_INSTANT.exec(text);
  if (!match) {
    const epoch = readEpochMicros(text);
    return epoch !== undefined && inDatetimeRange(epoch) ? epoch : undefined;
  }
  const [, day, hourMinute, second = "00", fraction = "", sign, hours = "00", minutes = "00"] = match;
  if (!day || !hourMinute || day.startsWith("0000-") || Number(hours) >= 24 || Number(minutes) >= 60) {
    return undefined;
  }
  const wall = `${day}T${hourMinute}:${second}`;
  const local = new Date(`${wall}Z`);
  if (!Number.isFinite(local.getTime()) || local.toISOString().slice(0, 19) !== wall) return undefined;

  const offset = (sign === "+" ? 1 : -1) * (Number(hours) * 60 + Number(minutes));
  const micros = BigInt(local.getTime() - offset * MILLIS_PER_MINUTE) * MICROS_PER_MILLISECOND
    + BigInt(fraction.slice(0, 6).padEnd(6, "0"));
  return inDatetimeRange(micros) ? micros : undefined;
}

/** Convert an accepted ISO or epoch string to signed microseconds since the Unix epoch. */
export function instantMicros(text: string): bigint {
  const micros = readInstantMicros(text);
  if (micros === undefined) throw new RangeError("An aware UTC instant string is required");
  return micros;
}

/** Write the canonical wire spelling: whole seconds or six fractional digits, then Z. */
export function formatInstantMicros(micros: bigint): string {
  if (!inDatetimeRange(micros)) throw new RangeError("Instant is outside the datetime range");
  const fraction = ((micros % MICROS_PER_SECOND) + MICROS_PER_SECOND) % MICROS_PER_SECOND;
  const whole = new Date(Number((micros - fraction) / MICROS_PER_MILLISECOND));
  return `${whole.toISOString().slice(0, 19)}${fraction ? `.${String(fraction).padStart(6, "0")}` : ""}Z`;
}

/** Convert signed hours with half-even rounding to microseconds. */
export function hoursToMicros(hours: number): bigint {
  if (!Number.isFinite(hours)) throw new RangeError("Hours must be finite");
  const whole = Math.trunc(hours);
  const fractionalMicros = Math.abs(hours - whole) * MICROS_PER_HOUR;
  const floor = Math.floor(fractionalMicros);
  const remainder = fractionalMicros - floor;
  const increment = remainder > 0.5 || (remainder === 0.5 && floor % 2 !== 0) ? 1 : 0;
  const fraction = BigInt(floor + increment) * (hours < 0 ? -1n : 1n);
  const micros = BigInt(whole) * BigInt(MICROS_PER_HOUR) + fraction;
  if (micros < -MAX_TIMEDELTA_DAYS * MICROS_PER_DAY || micros >= (MAX_TIMEDELTA_DAYS + 1n) * MICROS_PER_DAY) {
    throw new RangeError("Duration is outside the timedelta range");
  }
  return micros;
}

function normalizeInstant(input: z.ZodString) {
  return input
    .refine(text => readInstantMicros(text) !== undefined, {
      message: "An aware UTC instant string is required",
      abort: true,
    })
    .overwrite(text => formatInstantMicros(instantMicros(text)));
}

/** Normalize aware ISO strings and UTC epoch strings to ISO UTC. */
export const UtcInstantSchema = normalizeInstant(z.string().regex(WIRE_INSTANT))
  .describe("Aware instant normalized to UTC.");

/** Require a zero offset for ISO strings; numeric epoch strings already mean UTC. */
export const UtcCutoffSchema = normalizeInstant(z.string().regex(WIRE_INSTANT).regex(WIRE_UTC))
  .describe("Trusted cutoff instant in UTC.");

const Version = z.literal(UUID_EVIDENCE_VERSION).default(UUID_EVIDENCE_VERSION);
const EDGE_WHITESPACE = /^[\p{White_Space}\u001c-\u001f]|[\p{White_Space}\u001c-\u001f]$/u;
const Identity = z.string().min(1).refine(
  value => !/[\uD800-\uDFFF]/u.test(value) && !EDGE_WHITESPACE.test(value),
  "Identities must be valid Unicode with no surrounding whitespace",
);

const hex = "[0-9a-fA-F]";
const dashedUuid = `${hex}{8}-${hex}{4}-${hex}{4}-${hex}{4}-${hex}{12}`;
export const ClusterUuidSchema = z.string()
  .regex(new RegExp(`^(?:${hex}{32}|${dashedUuid}|\\{${dashedUuid}\\}|urn:uuid:${dashedUuid})$`))
  .overwrite(value => {
    const raw = value.replace(/^urn:uuid:/, "").replace(/[{}-]/g, "").toLowerCase();
    return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}-${raw.slice(16, 20)}-${raw.slice(20)}`;
  });

/** Order string evidence by Unicode code point, not UTF-16 code unit. */
export function compareClusterIdentities(left: string, right: string): number {
  let index = 0;
  for (const scalar of left) {
    const other = right.codePointAt(index);
    if (other === undefined) return 1;
    const delta = scalar.codePointAt(0)! - other;
    if (delta !== 0) return delta;
    index += scalar.length;
  }
  return index < right.length ? -1 : 0;
}

export const AcceptedKeySchema = z.strictObject({
  canonical_key: Identity,
  first_accepted_at: UtcInstantSchema,
});
export type AcceptedKey = z.infer<typeof AcceptedKeySchema>;

export const ActiveClusterSchema = z.strictObject({
  cluster_id: ClusterUuidSchema,
  keys: z.array(AcceptedKeySchema).min(1),
  last_report_at: UtcInstantSchema,
  expires_at: UtcInstantSchema,
}).superRefine((cluster, ctx) => {
  if (new Set(cluster.keys.map(key => key.canonical_key)).size !== cluster.keys.length) {
    return reject(ctx, "Cluster keys must be unique");
  }
  const last = instantMicros(cluster.last_report_at);
  if (cluster.keys.some(key => instantMicros(key.first_accepted_at) > last)) {
    return reject(ctx, "Last report cannot precede a member's first acceptance");
  }
  if (instantMicros(cluster.expires_at) <= last) {
    reject(ctx, "Expiry must follow the last report");
  }
});
export type ActiveCluster = z.infer<typeof ActiveClusterSchema>;

export const AcceptedActiveSliceSchema = z.strictObject({
  version: Version,
  cutoff: UtcInstantSchema,
  clusters: z.array(ActiveClusterSchema),
}).superRefine((accepted, ctx) => {
  const ids = accepted.clusters.map(cluster => cluster.cluster_id);
  const keys = accepted.clusters.flatMap(cluster => cluster.keys.map(key => key.canonical_key));
  if (new Set(ids).size !== ids.length || new Set(keys).size !== keys.length) {
    return reject(ctx, "Active UUIDs and canonical keys must be globally unique");
  }
  const cutoff = instantMicros(accepted.cutoff);
  if (accepted.clusters.some(cluster =>
    instantMicros(cluster.last_report_at) > cutoff || instantMicros(cluster.expires_at) <= cutoff
  )) {
    reject(ctx, "Accepted state must be live and not future-dated at its cutoff");
  }
});
export type AcceptedActiveSlice = z.infer<typeof AcceptedActiveSliceSchema>;

export const CompleteGroupSchema = z.strictObject({
  canonical_keys: z.array(Identity).min(1),
}).refine(group => new Set(group.canonical_keys).size === group.canonical_keys.length,
  "A complete group cannot repeat a canonical key");
export type CompleteGroup = z.infer<typeof CompleteGroupSchema>;

const Evidence = {
  version: Version,
  accepted_base: Identity,
  source_delivery: Identity,
  cutoff: UtcInstantSchema,
  admitted_fresh_keys: z.array(Identity),
};

export const ResolveClusterIdsRequestSchema = z.strictObject({
  ...Evidence,
  accepted: AcceptedActiveSliceSchema,
}).superRefine((request, ctx) => {
  if (instantMicros(request.cutoff) < instantMicros(request.accepted.cutoff)) {
    return reject(ctx, "Cutoff cannot precede the accepted base cutoff");
  }
  const fresh = new Set(request.admitted_fresh_keys);
  if (fresh.size !== request.admitted_fresh_keys.length) {
    return reject(ctx, "Admissions must be unique");
  }
  if (request.accepted.clusters.some(cluster => cluster.keys.some(key => fresh.has(key.canonical_key)))) {
    reject(ctx, "An accepted key cannot be admitted again");
  }
});
export type ResolveClusterIdsRequest = z.infer<typeof ResolveClusterIdsRequestSchema>;

export const GroupIdentitySchema = z.strictObject({
  canonical_keys: z.array(Identity).min(1),
  cluster_id: ClusterUuidSchema.nullable(),
}).refine(group => group.canonical_keys.every((key, index, keys) =>
  index === 0 || compareClusterIdentities(keys[index - 1]!, key) < 0
), "Candidate group keys must be sorted and unique");
export type GroupIdentity = z.infer<typeof GroupIdentitySchema>;

export const LifecycleChangeSchema = z.strictObject({
  cluster_id: ClusterUuidSchema,
  state: z.enum(["active", "expired", "merged"]),
  changed_at: UtcInstantSchema,
  last_report_at: UtcInstantSchema,
  expires_at: UtcInstantSchema,
  survivor_id: ClusterUuidSchema.nullable().default(null),
}).superRefine((change, ctx) => {
  const changed = instantMicros(change.changed_at);
  const last = instantMicros(change.last_report_at);
  const expires = instantMicros(change.expires_at);
  if (expires <= last || changed < last) {
    return reject(ctx, "Lifecycle clocks are inconsistent");
  }
  if (change.state === "expired" && changed !== expires) {
    return reject(ctx, "Expiry is recorded at its deadline");
  }
  if (change.state !== "expired" && changed >= expires) {
    return reject(ctx, "Active and merged changes must precede expiry");
  }
  if ((change.state === "merged") !== (change.survivor_id !== null)) {
    return reject(ctx, "Only merged changes require a survivor");
  }
  if (change.survivor_id === change.cluster_id) {
    reject(ctx, "A merge cannot survive as itself");
  }
});
export type LifecycleChange = z.infer<typeof LifecycleChangeSchema>;

export const CandidateClusterIdsSchema = z.strictObject({
  ...Evidence,
  groups: z.array(GroupIdentitySchema),
  active: AcceptedActiveSliceSchema,
  lifecycle: z.array(LifecycleChangeSchema),
}).superRefine((candidate, ctx) => {
  if (candidate.active.cutoff !== candidate.cutoff) {
    return reject(ctx, "Candidate and active cutoffs must agree");
  }
  const active = new Map(candidate.active.clusters.map(cluster => [cluster.cluster_id, cluster]));
  const owners = new Map(candidate.active.clusters.flatMap(cluster => cluster.keys.map(key =>
    [key.canonical_key, { clusterId: cluster.cluster_id, firstAcceptedAt: key.first_accepted_at }] as const
  )));
  const grouped = candidate.groups.flatMap(group => group.canonical_keys);
  const groupedKeys = new Set(grouped);
  const fresh = new Set(candidate.admitted_fresh_keys);
  if (groupedKeys.size !== grouped.length || fresh.size !== candidate.admitted_fresh_keys.length) {
    return reject(ctx, "Candidate groups and admissions must be unique");
  }
  for (const key of fresh) {
    const owner = owners.get(key);
    if (!groupedKeys.has(key) || owner === undefined) {
      return reject(ctx, "Candidate must assign every admission");
    }
    if (owner.firstAcceptedAt !== candidate.cutoff) {
      return reject(ctx, "Fresh keys must be accepted at the candidate cutoff");
    }
  }
  for (const group of candidate.groups) {
    if (group.cluster_id !== null && !active.has(group.cluster_id)) {
      return reject(ctx, "Group UUID must be active");
    }
    if (group.canonical_keys.some(key => fresh.has(key) && owners.get(key)?.clusterId !== group.cluster_id)) {
      return reject(ctx, "Admission ownership must agree with its group UUID");
    }
  }
  const cutoff = instantMicros(candidate.cutoff);
  const changed = new Set<string>();
  for (const change of candidate.lifecycle) {
    if (changed.has(change.cluster_id)) {
      return reject(ctx, "Each UUID has at most one candidate change");
    }
    changed.add(change.cluster_id);
    if (instantMicros(change.changed_at) > cutoff) {
      return reject(ctx, "Lifecycle cannot be future-dated");
    }
    const cluster = active.get(change.cluster_id);
    if ((change.state === "active") !== (cluster !== undefined)) {
      return reject(ctx, "Lifecycle state must agree with active UUIDs");
    }
    if (cluster !== undefined &&
      (change.last_report_at !== cluster.last_report_at || change.expires_at !== cluster.expires_at)) {
      return reject(ctx, "Active lifecycle clocks must agree with active evidence");
    }
    if (change.survivor_id !== null && !active.has(change.survivor_id)) {
      return reject(ctx, "A merged survivor must be active");
    }
  }
});
export type CandidateClusterIds = z.infer<typeof CandidateClusterIdsSchema>;
