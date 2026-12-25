/** Which real origin, checkout and shard command do the route tests build, and how is the route asked about them? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRootContext } from "@idhazh/common-contracts";
import type { GardenerCloudEvent } from "@idhazh/common-contracts";
import { createRunGardenerShardRoute } from "../src/answer-run-gardener-shard";
import type { ShardTaskEnvironment } from "../src/create-shard-task-table";
import type { GardenerTaskTables } from "../src/declare-gardener-tasks";
import type { GardenerRefusal } from "../src/declare-gardener-protocol";
import { GardenerRefusalSchema } from "../src/declare-gardener-protocol";
import { RunGardenerShardResultSchema } from "../src/declare-run-gardener-shard";
import type { RunGardenerShardResult } from "../src/declare-run-gardener-shard";
import type { ShardClock } from "../src/declare-shard-run";
import { readGardenerEventLine } from "../src/read-gardener-event";
import type { TreeReader } from "../src/size-listed-files";
import { FIXTURE_TASKS } from "./build-fixture-tasks";
import { buildConfigFile } from "./build-gardener-config";
import type { Declaration } from "./build-gardener-config";
import { buildRunTasksStartup, COMMITTED_CONFIG } from "./build-gardener-service";
import { originTrees } from "./build-git-sandbox";
import { LandingWorld, SEEDED } from "./build-landing-fixture";
import type { LandingShard } from "./build-landing-fixture";
import { pinClock } from "./build-shard-garden";

export const WAKE_DAY = "2026-09-27";
export const RUN_ID = "2026-09-27-18012345678";

/** A day file of a folder, the way the fixture tasks name one. */
export const dayFile = (folder: string, day: string): string => `${folder}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}/${day}.txt`;

const committed = (name: string): string => readFileSync(join(COMMITTED_CONFIG, name), "utf8");

export type Garden = Readonly<{
  // Each task's declaration, as its committed file would hold it.
  tasks: Readonly<Record<string, Declaration>>;
  // The files the commit holds besides config, by path, as text or bytes. Every file differs, so git keeps none as another.
  state: Readonly<Record<string, string | Uint8Array>>;
  shards?: number;
  attempts?: number;
  // The Gardener config's own keys, changed.
  config?: Readonly<Record<string, unknown>>;
  // Config files to put in place of the committed ones, or to leave out (undefined).
  files?: Readonly<Record<string, string | undefined>>;
}>;

/** Every file of the origin: the Gardener's config and declarations, the registry, the identity and retry policy, and the state. */
export function buildGardenFiles(garden: Garden): Record<string, string | Uint8Array> {
  const files: Record<string, string | Uint8Array | undefined> = {
    "config/gardener/config/idhazh_gardener.json": JSON.stringify({
      ...buildConfigFile(garden.shards ?? 1, Object.keys(garden.tasks)), ...(garden.attempts === undefined ? {} : { attempts: garden.attempts }), ...garden.config,
    }),
    ...Object.fromEntries(Object.entries(garden.tasks).map(([name, declaration]) => [`config/gardener/${name}.json`, JSON.stringify(declaration)])),
    "config/ledgers.json": committed("ledgers.json"),
    "config/idhazh.json": committed("idhazh.json"),
    "config/appearance.json": committed("appearance.json"),
    "config/gardener-service.json": committed("gardener-service.json"),
    "config/data-delivery.json": SEEDED["config/data-delivery.json"],
    "config/push-retry.json": SEEDED["config/push-retry.json"],
    ".gitignore": SEEDED[".gitignore"],
    ...garden.state,
    ...garden.files,
  };
  return Object.fromEntries(Object.entries(files).filter((entry): entry is [string, string | Uint8Array] => entry[1] !== undefined));
}

export type Ask = Readonly<{
  shard?: number;
  dispatch?: Readonly<{ event: string; telemetry_proof: boolean; force: boolean }>;
  // The body to send instead of the command this builds, for a body the contract refuses.
  body?: unknown;
  // The tasks that serve declarations: the fixture tasks unless the shipped table is asked for with `null`.
  tables?: ((environment: ShardTaskEnvironment) => GardenerTaskTables) | null;
  trees?: TreeReader;
  clock?: ShardClock;
  signal?: AbortSignal;
  startup?: Readonly<Record<string, unknown>>;
  env?: Readonly<Record<string, string | undefined>>;
}>;

export type Asked = Readonly<{
  // What the route answered: a reply, or a refusal.
  answer: unknown;
  // Every line the tasks' events were written as, and the events read back from them as a reader of the stream reads them.
  lines: readonly string[];
  events: readonly GardenerCloudEvent[];
  // How many times the route held its connection open.
  held: number;
}>;

/** The reply of a shard that ran, or a failure naming what the route answered instead. */
export function ranOf(asked: Asked): RunGardenerShardResult {
  const reply = RunGardenerShardResultSchema.safeParse(asked.answer);
  if (!reply.success) throw new Error(`the route did not answer a shard's reply: ${JSON.stringify(asked.answer).slice(0, 300)}`);
  return reply.data;
}

/** The refusal the route answered, or a failure naming what it answered instead. */
export function refusedOf(asked: Asked): GardenerRefusal {
  const refusal = GardenerRefusalSchema.safeParse(asked.answer);
  if (!refusal.success) throw new Error(`the route did not refuse: ${JSON.stringify(asked.answer).slice(0, 300)}`);
  return refusal.data;
}

const SCHEDULED = { event: "schedule", telemetry_proof: false, force: false } as const;

/** A sandbox of real git: one origin holding a garden, which every shard of the world copies and clones. */
export class ShardWorld {
  private constructor(readonly world: LandingWorld, readonly garden: Garden) {}

  static async create(garden: Garden): Promise<ShardWorld> {
    return new ShardWorld(await LandingWorld.create(buildGardenFiles(garden)), garden);
  }

  /** A private copy of the origin, and a full clone of it where the shard runs. */
  shard(): LandingShard {
    return this.world.shard();
  }

  /** The same, with a depth-one partial clone that holds only these folders, as a wake's shard does. */
  partialShard(...cone: string[]): LandingShard {
    return this.world.partialShard(...cone);
  }

  close(): void {
    this.world.close();
  }

  /** Ask the route to run one shard of this checkout, with the startup the owner would build for it. */
  async ask(shard: LandingShard, ask: Ask = {}): Promise<Asked> {
    const lines: string[] = [];
    let held = 0;
    const route = createRunGardenerShardRoute({
      env: ask.env ?? {}, writeEvent: line => lines.push(line), clock: ask.clock ?? pinClock(),
      trees: ask.trees ?? originTrees(this.world.sandbox, shard.origin).read,
      ...(ask.tables === null ? {} : { tables: ask.tables ?? (() => FIXTURE_TASKS) }),
    });
    const startup = buildRunTasksStartup({ revision: this.world.revisionOf(shard), today: WAKE_DAY, run_id: RUN_ID, run: { run_id: "18012345678", attempt: 1, started_at: `${WAKE_DAY}T00:40:00.000Z`, context: createRootContext() }, ...ask.startup });
    const answer = await route.answer(ask.body ?? { shard: ask.shard ?? 0, dispatch: ask.dispatch ?? SCHEDULED }, {
      root: shard.checkout, startup, signal: ask.signal ?? new AbortController().signal, holdOpen: () => { held += 1; },
    });
    const events = lines.map(line => {
      const read = readGardenerEventLine(line);
      if (read.kind !== "event") throw new Error("a line the shard wrote is not an event the reader reads");
      return read.event;
    });
    return { answer, lines, events, held };
  }
}
