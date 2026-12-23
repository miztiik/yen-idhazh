/** Does a compaction served by name pack a ledger's raw days on a wake's partial clone, and land them on the real origin? */
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { CompactIndexSchema } from "@idhazh/common-contracts";
import { COMMITTED_CONFIG } from "./build-gardener-service";
import { LANDING_TIMEOUT_MS } from "./build-landing-fixture";
import { ranOf, ShardWorld } from "./build-shard-world";
import { makeCheckout, removeCheckouts } from "./make-checkout";
import { fileRecord } from "./write-gardener-record";

afterAll(removeCheckouts);

const NAME = "compact-gardener";
// Today is 2026-09-27 and a day is due once a whole day has passed after it, so the 25th is the newest one due.
const DUE = ["2026-09-24", "2026-09-25"] as const;
const NOT_DUE = "2026-09-26";
// Another ledger's folder, which the task does not own, so the clone never downloads it.
const BYSTANDER = "state/raw/visual-prunes/2026/09/24/kept.txt";
const PACKED = DUE.map(day => `state/compact/gardener/daily/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8)}.parquet`);
const DAY_INDEX = "state/compact/gardener/index/daily.json";
// A first run also writes the month and year indexes, empty, so the next wake reads them instead of rebuilding them.
const EMPTY_INDEXES = ["monthly", "yearly"].map(tier => `state/compact/gardener/index/${tier}.json`);

describe("the committed compaction of the Gardener's own record", () => {
  test("packs each day due into a day file, drops the raw files and keeps the newest one, in one landed commit", async () => {
    const root = await makeCheckout();
    const raw: string[] = [];
    for (const day of [...DUE, NOT_DUE]) raw.push(await fileRecord(root, day));
    const planted = Object.fromEntries(await Promise.all(raw.map(async path => [path, await readFile(join(root, ...path.split("/")))] as const)));
    const declaration = JSON.parse(await readFile(join(COMMITTED_CONFIG, "gardener", `${NAME}.json`), "utf8"));
    const world = await ShardWorld.create({
      tasks: { [NAME]: declaration }, state: { ...planted, [BYSTANDER]: "kept\n" }, attempts: 6,
      files: { ".gitattributes": "* text=auto eol=lf\n*.parquet binary\n" },
    });
    try {
      const shard = world.partialShard("config");

      const reply = ranOf(await world.ask(shard, { tables: null }));

      expect(reply).toMatchObject({ tasks: [NAME], landing: "landed", stopped_because: null, stale_count: 0 });
      expect(reply.finished).toMatchObject([{ task: NAME, outcome: "done", dry_run: false, stopped_because: "exhausted", taken_count: 2, fault: null }]);
      const changed = world.world.git(shard.origin, "show", "--no-renames", "--name-status", "--format=", "main").trim().split("\n").sort();
      expect(changed).toEqual([
        ...[...PACKED, DAY_INDEX, ...EMPTY_INDEXES, reply.record ?? ""].map(path => `A\t${path}`),
        ...raw.slice(0, DUE.length).map(path => `D\t${path}`),
      ].sort());
      expect(world.world.onOrigin(shard, raw[DUE.length] ?? "")).not.toBeNull();
      const index = CompactIndexSchema.parse(JSON.parse(world.world.onOrigin(shard, DAY_INDEX) ?? ""));
      expect(index.entries.map(entry => [entry.covers, entry.state, entry.rows])).toEqual(DUE.map(day => [day, "packed", 1]));
      expect(existsSync(join(shard.checkout, ...BYSTANDER.split("/")))).toBe(false);
    } finally {
      world.close();
    }
  }, LANDING_TIMEOUT_MS);
});
