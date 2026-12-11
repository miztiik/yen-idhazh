/** Does a digest run read its date, scorer and timeout controls the way its jobs expect? */
import { expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  readDigestRunControls, readFaithfulness, readShardTimeoutMinutes, requirePlannerDay,
} from "../scripts/read-digest-run-controls";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("a dispatch date is accepted only when it is the planner's UTC day", () => {
  for (const blank of [undefined, "", "  "]) expect(requirePlannerDay(blank, "2026-12-11")).toBe("2026-12-11");
  expect(requirePlannerDay("2026-12-11", "2026-12-11")).toBe("2026-12-11");
  expect(() => requirePlannerDay("2026-12-10", "2026-12-11")).toThrow("planner's UTC day 2026-12-11");
  for (const unreadable of ["2026-02-31", "12/11/2026", "2026-12-11T00:00:00Z"]) {
    expect(() => requirePlannerDay(unreadable, "2026-12-11")).toThrow("YYYY-MM-DD");
  }
});

test("the scorer runs unless a dispatch turns it off", () => {
  expect([undefined, "", "true", "false"].map(readFaithfulness)).toEqual(["true", "true", "true", "false"]);
  expect(() => readFaithfulness("no")).toThrow("blank, true or false");
});

test("a shard timeout Actions cannot read as a whole number is refused before any job starts", () => {
  expect(readShardTimeoutMinutes({ run: { shard_timeout_minutes: 200 } })).toBe(200);
  for (const value of [200.5, "200", 0, -1, true, null, undefined]) {
    expect(() => readShardTimeoutMinutes({ run: { shard_timeout_minutes: value } })).toThrow("run.shard_timeout_minutes");
  }
  expect(() => readShardTimeoutMinutes({})).toThrow("run.shard_timeout_minutes");
});

test("the committed config gives the run the controls its jobs read", async () => {
  const directory = await mkdtemp(join(tmpdir(), "digest-controls-"));
  try {
    const output = join(directory, "output");
    const planned = { PLANNER_DATE: "2026-12-11", GITHUB_OUTPUT: output };
    await readDigestRunControls(root, { ...planned, DISPATCH_DATE: "", DISPATCH_FAITHFULNESS: "false" });
    const text = await readFile(output, "utf8");
    expect(text).toMatch(/shard_timeout_minutes<<output_[a-f0-9]+\n[1-9][0-9]*\noutput_[a-f0-9]+\n/);
    expect(text).toMatch(/faithfulness<<output_[a-f0-9]+\nfalse\noutput_[a-f0-9]+\n/);
    await expect(readDigestRunControls(root, { ...planned, DISPATCH_DATE: "2026-12-10" }))
      .rejects.toThrow("planner's UTC day");
    expect(await readFile(output, "utf8")).toBe(text);
    await expect(readDigestRunControls(root, { DISPATCH_DATE: "" })).rejects.toThrow("required");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
