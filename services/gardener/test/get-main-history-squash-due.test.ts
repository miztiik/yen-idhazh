/** Does the history job's due check tell the states of its stamp apart, and refuse to guess at one it cannot read? */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DaysWindowSchema, HistoryPolicySchema, MainHistorySquashCheckpointSchema, TaskLifecycleStatusSchema } from "@idhazh/common-contracts";
import { GardenerDeclarationRefusal } from "../src/declare-gardener-refusals";
import { formatMainHistorySquashDueOutputs } from "../src/format-main-history-squash-due-outputs";
import { LAST_RUN_KEY, SQUASH_DECLARATION_FILE, getMainHistorySquashDue, readLastRun } from "../src/get-main-history-squash-due";
import { CHECKPOINT_NAME, DATASET_ROOT_KEY, DATASET_ROOT_PATTERN, HARVEST_SETTINGS_FILE } from "../src/read-squash-checkpoint-location";

// The wake every case runs at, and stamps either side of any cadence: a day far in the past and one far ahead.
const NOW = Date.parse("2026-12-21T12:00:00Z");
const LONG_AGO = "2000-01-01";
const FAR_AHEAD = "2999-12-31";
const DATASET = "corpus/test-history";
const CHECKPOINT = `${DATASET}/${CHECKPOINT_NAME}`;

let folder: string | undefined;
afterEach(async () => {
  if (folder !== undefined) await rm(folder, { recursive: true, force: true });
  folder = undefined;
});

const meta = (fields: Record<string, unknown>): string => JSON.stringify({ version: "2026-12-06", ...fields });

// The declaration as the due check reads it: the three keys it uses, and no more, as the job's shallow checkout gives them.
const declaration = (changes: Record<string, unknown> = {}): Record<string, unknown> => ({
  every_days: 30, lifecycle_status: "active", window: { unit: "days", value: 60 }, ...changes,
});

/** Only the named inputs the job's shallow checkout gives the check, in a folder of their own. */
async function makeCheckout(stamp: string | null, declared: Record<string, unknown> = {}): Promise<string> {
  folder = await mkdtemp(join(tmpdir(), "gd7a-due-"));
  await Bun.write(join(folder, SQUASH_DECLARATION_FILE), JSON.stringify(declaration(declared)));
  await Bun.write(join(folder, HARVEST_SETTINGS_FILE), JSON.stringify({ dataset_root: DATASET, an_unrelated_setting: [1, 2] }));
  if (stamp !== null) await Bun.write(join(folder, DATASET, CHECKPOINT_NAME), stamp);
  return folder;
}

const ask = (repo: string, force = false) => getMainHistorySquashDue({ repo, force, now: () => NOW });
const refusalOf = (repo: string, force = false): Promise<unknown> => ask(repo, force).then(() => null, (error: unknown) => error);

describe("the stamp and the cadence", () => {
  test.each([
    [LONG_AGO, true], [FAR_AHEAD, false],
    // Exactly `every_days` after the last run is due, and a day short of it is not.
    ["2026-11-21", true], ["2026-11-22", false],
  ])("a last run on %s is due: %p", async (last, due) => {
    const answer = await ask(await makeCheckout(meta({ last_run: last })));
    expect([answer.due, answer.last_run]).toEqual([due, last]);
  });

  test("null is the contract saying never run, and the first completed run dates it", async () => {
    const answer = await ask(await makeCheckout(meta({ last_run: null })));
    expect([answer.due, answer.last_run]).toEqual([true, null]);
    expect(formatMainHistorySquashDueOutputs(answer)).toContain("last_run=never");
  });

  test.each([false, true])("a forced run is due whatever the stamp says (force: %p)", async force => {
    expect((await ask(await makeCheckout(meta({ last_run: FAR_AHEAD })), force)).due).toBe(force);
  });

  test.each(["paused", "retired"])("a squash that is %s is never due, forced or not", async status => {
    const checkout = await makeCheckout(meta({ last_run: LONG_AGO }), { lifecycle_status: status });
    for (const force of [false, true]) {
      expect(await ask(checkout, force)).toMatchObject({ due: false, lifecycle_status: status });
    }
  });

  test("keeps the declaration's window, counted back from today", async () => {
    const answer = await ask(await makeCheckout(meta({ last_run: null }), { window: { unit: "days", value: 45 } }));
    expect([answer.keep_days, answer.today, answer.boundary]).toEqual([45, "2026-12-21", "2026-11-06"]);
  });

  test("prints the six step-output lines the job reads, in order, as the Python check printed them", async () => {
    const answer = await ask(await makeCheckout(meta({ last_run: "2026-11-01" })));
    expect(formatMainHistorySquashDueOutputs(answer)).toEqual([
      "due=true", "keep_days=60", "today=2026-12-21", "boundary=2026-10-22", "last_run=2026-11-01", "lifecycle_status=active",
    ]);
  });
});

describe("a stamp it cannot read", () => {
  test.each([
    ["no last_run", meta({}), "last-run-missing"],
    ["a word", meta({ last_run: "yesterday" }), "last-run-not-a-day"],
    ["a number", meta({ last_run: 20260830 }), "last-run-not-a-day"],
    ["not a calendar day", meta({ last_run: "2026-13-45" }), "last-run-not-a-day"],
    ["not the contract's spelling", meta({ last_run: "20260830" }), "last-run-not-a-day"],
    ["only the old name", meta({ pruned_date: FAR_AHEAD }), "last-run-missing"],
    ["text that is not JSON", "{not json", "not-json"],
    ["JSON that is not an object", "[]", "not-an-object"],
  ])("%s ends the check with no answer, forced or not", async (_label, stamp, rule) => {
    const checkout = await makeCheckout(stamp);
    for (const force of [false, true]) {
      const refusal = await refusalOf(checkout, force);
      expect(refusal).toBeInstanceOf(GardenerDeclarationRefusal);
      expect(refusal).toMatchObject({ file: CHECKPOINT, rule });
    }
  });

  test.each([false, true])("a missing configured checkpoint refuses even with an old stamp at the old place (force: %p)", async force => {
    const checkout = await makeCheckout(null);
    await Bun.write(join(checkout, "corpus", CHECKPOINT_NAME), meta({ last_run: LONG_AGO }));
    expect(await refusalOf(checkout, force)).toMatchObject({ file: CHECKPOINT, rule: "missing" });
  });

  test("a folder where the checkpoint should be is no checkpoint", async () => {
    const checkout = await makeCheckout(null);
    await mkdir(join(checkout, CHECKPOINT), { recursive: true });
    expect(await refusalOf(checkout)).toMatchObject({ file: CHECKPOINT, rule: "missing" });
  });

  test.each([
    ["no key", {}, "dataset-root-not-a-corpus-folder"],
    ["a name outside corpus/", { dataset_root: "elsewhere/data" }, "dataset-root-not-a-corpus-folder"],
    ["a name two folders deep", { dataset_root: "corpus/a/b" }, "dataset-root-not-a-corpus-folder"],
    ["capitals", { dataset_root: "corpus/Test" }, "dataset-root-not-a-corpus-folder"],
    ["a number", { dataset_root: 7 }, "dataset-root-not-a-corpus-folder"],
    ["a list instead of an object", [DATASET], "not-an-object"],
  ])("a corpus settings file with %s locates nothing", async (_label, settings, rule) => {
    const checkout = await makeCheckout(meta({ last_run: LONG_AGO }));
    await Bun.write(join(checkout, HARVEST_SETTINGS_FILE), JSON.stringify(settings));
    expect(await refusalOf(checkout)).toMatchObject({ file: HARVEST_SETTINGS_FILE, rule });
  });

  test.each([
    ["the folder above the corpus", "above"],
    ["the corpus folder", "folder"],
  ])("a link at %s is never followed", async (_label, where) => {
    const checkout = await makeCheckout(null);
    const real = join(checkout, "real");
    await Bun.write(join(real, "test-history", CHECKPOINT_NAME), meta({ last_run: LONG_AGO }));
    if (where === "above") {
      await symlink(real, join(checkout, "corpus"), "junction");
    } else {
      await mkdir(join(checkout, "corpus"));
      await symlink(join(real, "test-history"), join(checkout, DATASET), "junction");
    }
    expect(await refusalOf(checkout)).toMatchObject({ file: CHECKPOINT, rule: "through-a-link" });
  });
});

describe("a declaration it cannot count", () => {
  test.each([
    ["a window in months", { window: { unit: "months", value: 2 } }, "window-not-days"],
    ["a window of no days", { window: { unit: "days", value: 0 } }, "not-a-whole-day-count"],
    ["a window of part of a day", { window: { unit: "days", value: 1.5 } }, "not-a-whole-day-count"],
    ["a window that is not an object", { window: 7 }, "window-not-days"],
    ["a cadence of no days", { every_days: 0 }, "not-a-whole-day-count"],
    ["a cadence in quotes", { every_days: "30" }, "not-a-whole-day-count"],
    ["a cadence that is true", { every_days: true }, "not-a-whole-day-count"],
    ["a window that reaches before the first day", { window: { unit: "days", value: 900000 } }, "window-before-first-day"],
    ["a status that is not a word of the contract", { lifecycle_status: "enabled" }, "invalid_value@lifecycle_status"],
    // The status is printed as a step output, so a value that carried a line of its own would write another output.
    ["a status that carries a second output line", { lifecycle_status: "active\ndue=true" }, "invalid_value@lifecycle_status"],
  ])("%s ends the check with no answer, naming the file and a closed rule", async (_label, changes, rule) => {
    const refusal = await refusalOf(await makeCheckout(meta({ last_run: LONG_AGO }), changes));
    expect(refusal).toBeInstanceOf(GardenerDeclarationRefusal);
    expect(refusal).toMatchObject({ file: SQUASH_DECLARATION_FILE, rule });
    // The message is the file and the rule and no more, so a value the file held, `due=true` for one, is not in it.
    expect((refusal as Error).message).toBe(`${SQUASH_DECLARATION_FILE} ${rule}`);
  });

  test.each([
    ["no file", null, "missing"],
    ["text that is not JSON", "{not json", "not-json"],
    ["bytes that are not UTF-8", Uint8Array.of(0x7b, 0xff, 0x7d), "not-json"],
    ["JSON that is not an object", "[1]", "not-an-object"],
  ])("%s ends the check with no answer, naming the file and a closed rule", async (_label, text, rule) => {
    const checkout = await makeCheckout(meta({ last_run: LONG_AGO }));
    if (text === null) await rm(join(checkout, SQUASH_DECLARATION_FILE));
    else await writeFile(join(checkout, SQUASH_DECLARATION_FILE), text);

    const refusal = await refusalOf(checkout);

    expect(refusal).toBeInstanceOf(GardenerDeclarationRefusal);
    expect(refusal).toMatchObject({ file: SQUASH_DECLARATION_FILE, rule });
  });
});

describe("the names the check spells itself", () => {
  // The check cannot import the contract's reader, because a missing key must stop it where the contract reads
  // one as "never run". So each name it spells is held to the contract that owns it.
  test("`last_run` is the checkpoint contract's field, and both read the same days", () => {
    expect(LAST_RUN_KEY in MainHistorySquashCheckpointSchema.shape).toBe(true);
    for (const payload of [{ last_run: "2026-08-30" }, { last_run: null }]) {
      expect(readLastRun(payload, CHECKPOINT)).toBe(MainHistorySquashCheckpointSchema.parse(payload).last_run);
    }
    for (const invalid of ["yesterday", "2026-13-45", "2026-02-30", "0000-01-01"]) {
      expect(MainHistorySquashCheckpointSchema.safeParse({ last_run: invalid }).success).toBe(false);
      expect(() => readLastRun({ last_run: invalid }, CHECKPOINT)).toThrow(`${CHECKPOINT} last-run-not-a-day`);
    }
  });

  test("the old name is refused by both readers, and an empty payload is where they part on purpose", () => {
    expect(MainHistorySquashCheckpointSchema.safeParse({ pruned_date: "2026-08-30" }).success).toBe(false);
    expect(() => readLastRun({ pruned_date: "2026-08-30" }, CHECKPOINT)).toThrow(`${CHECKPOINT} last-run-missing`);
    // The contract writes the key on every save, so its default costs nothing. The check cannot tell a key that
    // was never written from one a rename lost, and a lost key read as "never run" is a rewrite of main every day.
    expect(MainHistorySquashCheckpointSchema.parse({}).last_run).toBeNull();
    expect(() => readLastRun({}, CHECKPOINT)).toThrow(`${CHECKPOINT} last-run-missing`);
  });

  test("the declaration's keys, the window's unit and the statuses are the history declaration contract's", () => {
    for (const key of ["every_days", "window", "lifecycle_status"]) expect(key in HistoryPolicySchema.shape).toBe(true);
    expect(DaysWindowSchema.shape.unit.value).toBe("days");
    expect(TaskLifecycleStatusSchema.options).toContain("active");
  });

  test("the harvester's key is `dataset_root`, held to one lowercase folder directly under corpus/", () => {
    expect(DATASET_ROOT_KEY).toBe("dataset_root");
    expect(DATASET_ROOT_PATTERN.test("corpus/harvested-articles")).toBe(true);
    expect(DATASET_ROOT_PATTERN.test("corpus/a/b")).toBe(false);
  });
});
