/** Resolve only the selected judges and their ledger publication declarations. */
import { z } from "zod";
import { CouncilJudgeStatusSchema, SlugSchema } from "@idhazh/common-contracts";
import type { CouncilCell, CouncilSelectedJudge } from "@idhazh/common-contracts";
import { openCouncilLedgerReader } from "@idhazh/ledger-file-writer";
import { SIMILARITY_JUDGE_ID } from "@idhazh/content-similarity-judge/contracts";
import { GUARDRAILS_JUDGE_ID } from "@idhazh/model-guardrails/prepared-contracts";
import { readCouncilJson } from "./council-invocation";
import { containTenantFailure } from "./contain-tenant-failure";
import type { PreparedUnit } from "./council-preparation-files";
import { findNoLedgerOwner, openLedgerOwnerFinder, TENANT_LEDGERS } from "./find-ledger-owner";
import type { CouncilRoster } from "./read-council-roster";

export const COUNCIL_WORKERS = { "guardrails-api": GUARDRAILS_JUDGE_ID, "similarity-api": SIMILARITY_JUDGE_ID } as const;
export type CouncilWorker = keyof typeof COUNCIL_WORKERS;

export type ScheduleRequest = {
  anchor_date: string; window: readonly string[]; max_dates: number; max_older_dates: number;
  shards: number; shard_seconds: number;
};
export type LoadedTenant = {
  name: string;
  width: number;
  worker: CouncilWorker;
  failure?: undefined;
  schedule: (request: ScheduleRequest) => Promise<string[]>;
  prepare: (input: {
    cell: CouncilCell; trial: boolean; signal: AbortSignal; encoderReady: boolean; anchor_date: string;
  }) => Promise<PreparedUnit>;
  closePreparation?: () => Promise<void>;
  checkPlanningFit?: (dates: number, minutes: number) => void;
  paths: string[];
};
// A tenant that could not be loaded keeps its name, route and the widest width it could have had,
// so the venue can still file why it did no work and settle everyone else.
export type FailedTenant = { name: string; width: number; worker: CouncilWorker; paths: string[]; failure: string };
export type CouncilTenant = LoadedTenant | FailedTenant;
type Loaded<Tenant> = {
  hosts: Tenant[]; venuePaths: string[]; recordPath: string | undefined; findLedgerOwner: (ledger: string) => string | undefined;
};
type TenantNames = { root: string; configRoot: string; roster: CouncilRoster; names: readonly string[] };
const VenueLedgers = ["council-run-records", "host-fingerprint"];
const LedgerRegistrySchema = z.object({
  families: z.array(z.object({
    name: SlugSchema,
    lifecycle_status: CouncilJudgeStatusSchema,
    ledgers: z.array(z.object({
      name: SlugSchema, grain: z.string(), prefix: z.array(SlugSchema).min(1).nullable(),
    })),
  })),
});
const ROUTING_VERSION = "2026-12-07";
const RoutingSchema = z.strictObject({
  version: z.enum(["2026-12-06", ROUTING_VERSION]),
  workers: z.record(SlugSchema, z.enum(["guardrails-api", "similarity-api"])),
}).meta({
  version: ROUTING_VERSION,
  changelog: [
    { version: ROUTING_VERSION, change: "Admit the compiled similarity judge." },
    { version: "2026-12-06", change: "Select compiled workers for admitted Council judges." },
  ],
  readCompatibility: "Previous maps admit only the original worker. Selected judges require their authorized compiled worker.",
});

export async function readCouncilRouting(configRoot: string) {
  const routing = RoutingSchema.parse(await readCouncilJson(configRoot, "council-worker-routing.json"));
  for (const [judge, worker] of Object.entries(routing.workers)) {
    if (COUNCIL_WORKERS[worker] !== judge || worker === "similarity-api" && routing.version !== ROUTING_VERSION) {
      throw new Error("Council routing does not match the compiled judge capability");
    }
  }
  return (name: string): CouncilWorker | undefined =>
    Object.hasOwn(routing.workers, name) ? routing.workers[name] : undefined;
}

async function openTenants(input: TenantNames) {
  const { root, configRoot, roster, names } = input;
  const workerFor = await readCouncilRouting(configRoot);
  const ledgerConfig = LedgerRegistrySchema.parse(await readCouncilJson(configRoot, "ledgers.json"));
  const readLedger = await openCouncilLedgerReader(root, configRoot);
  const registrations = ledgerConfig.families.flatMap(family => family.ledgers.map(ledger => ({
    ...ledger, status: family.lifecycle_status, family: family.name,
    path: ledger.grain === "raw-and-compact" && ledger.prefix !== null ? `state/raw/${ledger.prefix.join("/")}` : null,
  })));
  const familyOf = (ledger: string) => registrations.find(entry => entry.name === ledger)?.family;
  const findLedgerOwner = openLedgerOwnerFinder({
    familyOf,
    tenants: new Map(names.flatMap(name => {
      const worker = workerFor(name);
      return worker === undefined ? [] : [[name, TENANT_LEDGERS[worker]] as const];
    })),
  });
  function admittedPaths(ledgers: string[], trial: boolean): string[] {
    return ledgers.map(name => {
      const entries = registrations.filter(ledger => ledger.name === name);
      const found = entries[0];
      if (entries.length !== 1 || found?.path == null || found.status === "retired" || found.status === "paused" && !trial) {
        throw new Error("Council judge cannot write its declared ledger");
      }
      if (registrations.some(ledger => ledger.path !== null
        && (ledger.status === "retired" || ledger.status === "paused" && !trial)
        && (ledger.path === found.path || ledger.path.startsWith(`${found.path}/`) || found.path!.startsWith(`${ledger.path}/`)))) {
        throw new Error("Council path overlaps a forbidden ledger family");
      }
      return found.path;
    });
  }
  // What every tenant shares: its declaration, its route and the venue's own ledgers. A failure here is the venue's.
  function admit(name: string) {
    const { lifecycle_status: status, runs_model } = roster.declaration(name);
    if (status === "retired") throw new Error("Retired Council judge cannot be resolved for execution");
    const trial = status === "paused";
    const worker = workerFor(name);
    if (worker === undefined) {
      throw new Error(runs_model ? "Selected judge has no compiled Council worker"
        : "Selected model-free judge has no compiled Council worker");
    }
    if (!runs_model) throw new Error("Selected compiled judge requires a model");
    admittedPaths(VenueLedgers, trial);
    return { name, worker, trial };
  }
  // What belongs to one tenant: its own ledgers, its package and its committed settings.
  async function load({ name, worker, trial }: ReturnType<typeof admit>): Promise<LoadedTenant> {
    if (worker === "guardrails-api") {
      const paths = admittedPaths([...TENANT_LEDGERS[worker]], trial);
      const { loadGuardrailsPreparation } = await import("@idhazh/model-guardrails/preparation");
      const judge = await loadGuardrailsPreparation(configRoot, readLedger);
      return { ...judge, name, worker, width: Math.min(roster.shards, judge.shards), paths };
    }
    const paths = admittedPaths([...TENANT_LEDGERS[worker]], trial);
    const { loadSimilarityPreparation, openClusterDraw, readClusterDrawPlan, requireClusterPlanningFit } =
      await import("@idhazh/content-similarity-judge/preparation");
    const plan = await readClusterDrawPlan(root, configRoot);
    const judge = await loadSimilarityPreparation(root, configRoot, readLedger, plan.pairBudget);
    judge.checkFit(roster.shards, roster.shardSeconds);
    let cluster: ReturnType<typeof openClusterDraw> | undefined;
    return {
      ...judge, name, worker, width: roster.shards, paths,
      prepare: input => judge.prepare({
        ...input,
        connect: () => {
          if (!input.encoderReady) throw new Error("Council draw requires the prepared native encoder");
          return (cluster ??= openClusterDraw(root, plan, input.signal)).connection();
        },
      }),
      closePreparation: async () => { await cluster?.close(); },
      checkPlanningFit: (dates, minutes) => requireClusterPlanningFit(plan, dates, minutes),
    };
  }
  const active = names.some(name => roster.declaration(name).lifecycle_status === "active");
  const venue = admittedPaths(VenueLedgers, !active);
  return { admit, load, findLedgerOwner, venuePaths: active ? venue : [], recordPath: venue[0]! };
}

/** Load every named judge, or refuse the lot: for callers that cannot work around a missing tenant. */
export async function loadCouncilTenants(input: TenantNames): Promise<Loaded<LoadedTenant>> {
  if (input.names.length === 0) return { hosts: [], venuePaths: [], recordPath: undefined, findLedgerOwner: findNoLedgerOwner };
  const { admit, load, ...rest } = await openTenants(input);
  const hosts: LoadedTenant[] = [];
  for (const name of input.names) hosts.push(await load(admit(name)));
  return { hosts, ...rest };
}

/** Load every named judge; one that fails on its own is returned failed, and the others still load. */
export async function loadContainedTenants(input: TenantNames): Promise<Loaded<CouncilTenant>> {
  if (input.names.length === 0) return { hosts: [], venuePaths: [], recordPath: undefined, findLedgerOwner: findNoLedgerOwner };
  const { admit, load, ...rest } = await openTenants(input);
  const hosts: CouncilTenant[] = [];
  for (const name of input.names) {
    const admitted = admit(name);
    try { hosts.push(await load(admitted)); }
    catch (error) {
      hosts.push({ name, worker: admitted.worker, width: input.roster.shards, paths: [], failure: containTenantFailure(error) });
    }
  }
  return { hosts, ...rest };
}

export function requireSelectedWidth(judge: CouncilSelectedJudge, host: CouncilTenant | undefined): void {
  if (host === undefined || host.name !== judge.tenant || host.width !== judge.shards) {
    throw new Error("Council selected width differs from the compiled judge declaration");
  }
}
