/** Which routes, roles, lease and refusal words make up the Gardener's private HTTP protocol? */
import { CommitShaSchema } from "@idhazh/common-contracts";
import { z } from "zod";
import { ControlCheckSchema } from "./declare-control-checks";
import type { ControlCheck } from "./declare-control-checks";
import { BrokenDeclarationSchema } from "./declare-gardener-refusals";
import type { BrokenDeclaration } from "./declare-gardener-refusals";

// The date of the HTTP route family: a protocol constant, never read from a clock. A breaking route change
// advances it and retires the old paths, so every real client and this service switch together.
export const GARDENER_ROUTE_VERSION = "2026-12-29" as const;
// The stamp on every payload this service declares. It is a date of its own, so a payload can change under
// the same paths.
export const GARDENER_SCHEMA_VERSION = "2026-12-21" as const;

const API_PREFIX = `/api/${GARDENER_ROUTE_VERSION}`;

export const GARDENER_ROUTES = {
  "plan-gardener-shards": { method: "POST", path: `${API_PREFIX}/plan-gardener-shards` },
  "run-gardener-shard": { method: "POST", path: `${API_PREFIX}/run-gardener-shard` },
  "publish-gardener-fingerprints": { method: "POST", path: `${API_PREFIX}/publish-gardener-fingerprints` },
  "get-main-history-squash-due": { method: "GET", path: `${API_PREFIX}/get-main-history-squash-due` },
  "squash-main-history": { method: "POST", path: `${API_PREFIX}/squash-main-history` },
  "get-gardener-health": { method: "GET", path: `${API_PREFIX}/get-gardener-health` },
  "get-gardener-schema": { method: "GET", path: `${API_PREFIX}/get-gardener-schema` },
} as const satisfies Record<string, { readonly method: "GET" | "POST"; readonly path: string }>;
export type GardenerRouteName = keyof typeof GARDENER_ROUTES;
// Health and schema go to every role; the rest are one job's work and go to the role of that job.
export type GardenerCommandRoute = Exclude<GardenerRouteName, "get-gardener-health" | "get-gardener-schema">;

export const GARDENER_ROLES = ["plan", "run-tasks", "history-check", "history-rewrite", "publish-fingerprints"] as const;
export const GardenerRoleSchema = z.enum(GARDENER_ROLES);
export type GardenerRole = z.infer<typeof GardenerRoleSchema>;

// What each role is served besides health and schema. A route that is not listed for the role is a 404 even
// though it is declared above, so a process started for one job cannot be asked for another job's work: the
// shard process can never reach the history rewrite. A declared route with no implementation is served to no role.
export const GARDENER_ROLE_ROUTES: Readonly<Record<GardenerRole, readonly GardenerCommandRoute[]>> = {
  plan: ["plan-gardener-shards"],
  "run-tasks": ["run-gardener-shard"],
  "history-check": ["get-main-history-squash-due"],
  "history-rewrite": ["squash-main-history"],
  "publish-fingerprints": ["publish-gardener-fingerprints"],
};

// What a workflow tells the Gardener about the wake that started it: the runner's event name and the two inputs of a
// manual dispatch that change what a wake does. The plan command carries it, and so does the shard command, which
// recomputes the plan from it, so the matrix text a job was named by never chooses the code that runs.
export const GardenerDispatchSchema = z.strictObject({
  event: z.string().max(64).regex(/^[a-z_]*$/).describe("The runner's event name, empty when it named none."),
  telemetry_proof: z.boolean(),
  force: z.boolean(),
});

export const GARDENER_LEASE_HEADER = "x-idhazh-gardener-lease";
// A lease is a 256-bit secret, carried only by the owner and its child.
export const GARDENER_LEASE_BYTES = 32;

// What the owner and the child declare for every payload they exchange: one commit of one run writes and reads it.
export function declareGardenerContract(change: string, why?: string) {
  return {
    version: GARDENER_SCHEMA_VERSION,
    readCompatibility: "current_only; the owner and its child are one job at one commit",
    changelog: [{ version: GARDENER_SCHEMA_VERSION, change, ...(why === undefined ? {} : { why }) }],
  };
}

export const GARDENER_REFUSAL_CODES = [
  "INPUT", "CONFIG_REFUSED", "CHECK_REFUSED", "LISTING_FAILED", "DELIVERY", "CANCELLED", "UNCONFIRMED",
] as const;
export const GardenerRefusalCodeSchema = z.enum(GARDENER_REFUSAL_CODES);
export type GardenerRefusalCode = z.infer<typeof GardenerRefusalCodeSchema>;

// Total over the codes: a code without a status does not compile.
const REFUSAL_STATUS = {
  INPUT: 422, CONFIG_REFUSED: 422, CHECK_REFUSED: 422, LISTING_FAILED: 502, DELIVERY: 502, CANCELLED: 503, UNCONFIRMED: 500,
} as const satisfies Record<GardenerRefusalCode, number>;
export function gardenerRefusalStatus(code: GardenerRefusalCode): number {
  return REFUSAL_STATUS[code];
}
// A request the child turns away before any route runs carries code INPUT with the status of what was wrong.
export const GARDENER_ADMISSION_STATUSES = [403, 404, 405, 409, 413] as const;

const REFUSAL_FIELDS = { version: z.literal(GARDENER_SCHEMA_VERSION), status: z.literal("refused") };
// The codes that carry nothing beside themselves. Each of the other three names one thing more, and only its own code may.
const PLAIN_REFUSAL_CODES = ["INPUT", "LISTING_FAILED", "DELIVERY", "CANCELLED"] as const satisfies readonly GardenerRefusalCode[];

// A union on `code`, so a refusal carries exactly what its code says and nothing a code does not: a config that
// breaks a rule names the file and the rule, a refused check names the check, and a push that could not be confirmed
// names the commit it was pushing.
export const GardenerRefusalSchema = z.discriminatedUnion("code", [
  z.strictObject({ ...REFUSAL_FIELDS, code: z.enum(PLAIN_REFUSAL_CODES) }),
  z.strictObject({
    ...REFUSAL_FIELDS, code: z.literal("CONFIG_REFUSED"),
    declaration: BrokenDeclarationSchema.describe("The committed file a refused config broke and the closed rule it broke."),
  }),
  z.strictObject({
    ...REFUSAL_FIELDS, code: z.literal("CHECK_REFUSED"),
    check: ControlCheckSchema.describe("The check that refused the control evidence, and the runner whose evidence it was."),
  }),
  z.strictObject({
    ...REFUSAL_FIELDS, code: z.literal("UNCONFIRMED"),
    candidate_commit: CommitShaSchema.describe("The commit an unconfirmed landing was pushing."),
  }),
]).meta(declareGardenerContract("Declare the Gardener's refusal."));
export type GardenerRefusal = z.infer<typeof GardenerRefusalSchema>;

// A refusal that needs more than its code has a constructor of its own, so no route can refuse without it.
export function createGardenerRefusal(code: (typeof PLAIN_REFUSAL_CODES)[number]): GardenerRefusal {
  return { version: GARDENER_SCHEMA_VERSION, status: "refused", code };
}

export function createConfigRefusal(declaration: BrokenDeclaration): GardenerRefusal {
  return { version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CONFIG_REFUSED", declaration: BrokenDeclarationSchema.parse(declaration) };
}

export function createCheckRefusal(check: ControlCheck): GardenerRefusal {
  return { version: GARDENER_SCHEMA_VERSION, status: "refused", code: "CHECK_REFUSED", check: ControlCheckSchema.parse(check) };
}

export function createUnconfirmedRefusal(candidate: string): GardenerRefusal {
  return { version: GARDENER_SCHEMA_VERSION, status: "refused", code: "UNCONFIRMED", candidate_commit: CommitShaSchema.parse(candidate) };
}

export const GardenerHealthSchema = z.strictObject({
  version: z.literal(GARDENER_SCHEMA_VERSION),
  status: z.literal("ready"),
  role: GardenerRoleSchema,
  pid: z.int().positive(),
  command_accepted: z.boolean(),
}).meta(declareGardenerContract("Declare the Gardener's health."));
export type GardenerHealth = z.infer<typeof GardenerHealthSchema>;
