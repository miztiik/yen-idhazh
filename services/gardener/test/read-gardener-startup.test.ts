/** Does the Gardener's startup refuse every control that is not exactly what the owner builds, and name the one that is wrong? */
import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { GARDENER_LEASE_BYTES } from "../src/declare-gardener-protocol";
import { GardenerListenerStartupSchema, GardenerStartupSchema, readGardenerApiIdentity } from "../src/read-gardener-startup";
import { buildHistoryCheckStartup, buildPlanStartup, buildPublishStartup, buildRunTasksStartup } from "./build-gardener-service";

const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
const valid = { ...buildPlanStartup(), lease };
const validShard = { ...buildRunTasksStartup(), lease };

function firstIssuePath(changes: Record<string, unknown>, base: Record<string, unknown> = valid): PropertyKey[] | undefined {
  const parsed = GardenerListenerStartupSchema.safeParse({ ...base, ...changes });
  return parsed.success ? undefined : parsed.error.issues[0]?.path;
}

describe("a startup the owner builds", () => {
  test("is read whole, and its readiness identity names the one gardener module and the observed process", () => {
    const parsed = GardenerListenerStartupSchema.parse(valid);

    expect(parsed.role).toBe("plan");
    expect(readGardenerApiIdentity(parsed, 4242)).toMatchObject({
      event: "typescript_api_ready", nonce: valid.nonce, pid: 4242, port: 8800, group: "gardener", modules: ["gardener"], enabled: true,
    });
  });
});

describe("a startup that is refused", () => {
  test.each([
    ["an absolute path", "/var/gardener"],
    ["a drive letter", "C:/gardener"],
    ["a backslash", "backend\\var\\gardener"],
    ["an empty path", ""],
  ])("a private folder that is %s is refused: it must be relative with POSIX separators", (_name, directory) => {
    expect(firstIssuePath({ directory })).toEqual(["directory"]);
  });

  test.each([
    ["nonce", { nonce: "not-a-uuid" }],
    ["revision", { revision: "0123456789abcdef0123456789abcdef0123456" }],
    ["revision", { revision: "0123456789ABCDEF0123456789ABCDEF01234567" }],
    ["revision", { revision: "0".repeat(64) }],
    ["today", { today: "2026-12-2" }],
    ["today", { today: "21-12-2026" }],
    ["today", { today: "2026-12-21T00:40:00Z" }],
    ["lease", { lease: lease.slice(1) }],
    ["lease", { lease: `z${lease.slice(1)}` }],
    ["group", { group: "planning" }],
  ])("a bad %s is refused, naming it", (field, changes) => {
    expect(firstIssuePath(changes)).toEqual([field]);
  });

  test("an unknown role and no role are refused", () => {
    expect(firstIssuePath({ role: "root" })).toEqual(["role"]);
    expect(GardenerListenerStartupSchema.safeParse({ ...valid, role: undefined }).success).toBe(false);
  });

  test("a plan startup that allows writes, or carries a key it does not declare, is refused", () => {
    expect(firstIssuePath({ writesAllowed: true })).toEqual(["writesAllowed"]);
    expect(GardenerListenerStartupSchema.safeParse({ ...valid, shard: 0 }).success).toBe(false);
  });

  test("the control run a plan is measured under is a key every plan startup states, null or a real run id and nothing more", () => {
    const { control: _control, ...withoutControl } = valid;
    const controlOf = (changes: Record<string, unknown>) => {
      const parsed = GardenerListenerStartupSchema.parse({ ...valid, ...changes });
      return parsed.role === "plan" ? parsed.control : undefined;
    };

    expect(GardenerListenerStartupSchema.safeParse(withoutControl).success).toBe(false);
    expect(controlOf({ control: null })).toBeNull();
    expect(controlOf({ control: { run_id: "2026-12-22-17" } })).toEqual({ run_id: "2026-12-22-17" });
    expect(firstIssuePath({ control: { run_id: "17" } })).toEqual(["control", "run_id"]);
    expect(GardenerListenerStartupSchema.safeParse({ ...valid, control: { run_id: "2026-12-22-17", attempt: 1 } }).success).toBe(false);
  });

  test("every role a startup can name has a listener form that adds the lease, and the startup itself never carries it", () => {
    const rolesOf = (options: readonly { shape: { role: { value: string } } }[]) => options.map(option => option.shape.role.value);
    const { lease: _lease, ...withoutLease } = valid;

    expect(rolesOf(GardenerListenerStartupSchema.options)).toEqual(rolesOf(GardenerStartupSchema.options));
    expect(GardenerStartupSchema.safeParse(withoutLease).success).toBe(true);
    expect(GardenerStartupSchema.safeParse(valid).success).toBe(false);
  });
});

describe("the startup of a shard", () => {
  test("is read whole, with the wake's run id beside the numeric run the server's evidence names, and it may write", () => {
    const parsed = GardenerListenerStartupSchema.parse(validShard);

    expect(parsed).toMatchObject({ role: "run-tasks", writesAllowed: true, run_id: "2026-12-21-17" });
    expect(parsed.run.run_id).toBe("17");
    expect(readGardenerApiIdentity(parsed, 4242)).toMatchObject({ pid: 4242, port: 8800, group: "gardener", modules: ["gardener"] });
  });

  test.each([
    ["writes switched off, which a shard that pushes cannot have", { writesAllowed: false }, "writesAllowed"],
    ["a run id that is only the numeric run", { run_id: "17" }, "run_id"],
    ["a run id that is not a day then a number", { run_id: "yesterday-17" }, "run_id"],
    ["no run id", { run_id: undefined }, "run_id"],
    ["no word on whether it is measured", { measure: undefined }, "measure"],
    ["a measure that is not true or false", { measure: "true" }, "measure"],
    ["the plan's control key, which a shard does not take", { control: null }, "control"],
    ["a shard number, which the command carries and not the startup", { shard: 0 }, "shard"],
  ])("refuses %s", (_name, changes, field) => {
    const refused = GardenerListenerStartupSchema.safeParse({ ...validShard, ...changes });
    const named = refused.error?.issues.flatMap(issue => (issue.code === "unrecognized_keys" ? issue.keys : issue.path.map(String))) ?? [];

    expect(refused.success).toBe(false);
    expect(named).toContain(field);
  });

  test("shares every control with the plan's startup but its two role keys, and says whether it is measured", () => {
    const { run_id: _run, role: _shardRole, writesAllowed: _shardWrites, measure: _measure, ...shared } = validShard;
    const { control: _control, role: _planRole, writesAllowed: _planWrites, ...planShared } = valid;

    expect(Object.keys(shared).sort()).toEqual(Object.keys(planShared).sort());
  });
});

describe("the startups of the history runner", () => {
  const check = { ...buildHistoryCheckStartup(), lease };
  const { force: _force, ...rewriteShape } = check;
  const rewrite = { ...rewriteShape, role: "history-rewrite", writesAllowed: true, directory: "backend/var/gardener/history/rewrite", run_id: "2026-12-21-17" };

  test("are each read whole: the check writes nothing and states the force input, the rewrite may push and takes none", () => {
    expect(GardenerListenerStartupSchema.parse(check)).toMatchObject({ role: "history-check", writesAllowed: false, force: false, history_root: "../gardener-history", control: null });
    expect(GardenerListenerStartupSchema.parse(rewrite)).toMatchObject({ role: "history-rewrite", writesAllowed: true, history_root: "../gardener-history", control: null });
    expect(firstIssuePath({ writesAllowed: true }, check)).toEqual(["writesAllowed"]);
    expect(firstIssuePath({ writesAllowed: false }, rewrite)).toEqual(["writesAllowed"]);
    expect(firstIssuePath({ force: "true" }, check)).toEqual(["force"]);
    expect(GardenerListenerStartupSchema.safeParse({ ...rewrite, force: false }).success).toBe(false);
  });

  test("state the control run id they are measured under, null or a real one", () => {
    for (const startup of [check, rewrite]) {
      expect(GardenerListenerStartupSchema.safeParse({ ...startup, control: { run_id: "2026-12-22-17" } }).success).toBe(true);
      expect(firstIssuePath({ control: { run_id: "17" } }, startup)).toEqual(["control", "run_id"]);
      expect(firstIssuePath({ control: undefined }, startup)).toEqual(["control"]);
    }
  });

  test.each(["gardener-history", "../gardener-history", "../parent/data.v2_1"])("admit the data root %s", history_root => {
    expect(GardenerListenerStartupSchema.safeParse({ ...check, history_root }).success).toBe(true);
  });

  test.each([
    ["absolute", "/srv/gardener-history"],
    ["on a drive", "C:/gardener-history"],
    ["with a backslash", "..\\gardener-history"],
    ["two steps up", "../../gardener-history"],
    ["a step up in the middle", "gardener-history/../code"],
    ["the code root itself", "."],
    ["the folder above the code root", ".."],
    ["a dot segment", "../gardener-history/."],
    ["an empty segment", "../gardener-history//x"],
    ["ending in a slash", "../gardener-history/"],
    ["empty", ""],
    ["with a space", "../gardener history"],
  ])("refuse a data root that is %s", (_name, history_root) => {
    for (const startup of [check, rewrite]) expect(firstIssuePath({ history_root }, startup)).toEqual(["history_root"]);
  });
});

describe("a publish startup", () => {
  const publish = { ...buildPublishStartup(), lease };
  const firstPublishIssuePath = (changes: Record<string, unknown>): PropertyKey[] | undefined => {
    const parsed = GardenerListenerStartupSchema.safeParse({ ...publish, ...changes });
    return parsed.success ? undefined : parsed.error.issues[0]?.path;
  };

  test("is read whole, and its readiness identity names the one gardener module", () => {
    const parsed = GardenerListenerStartupSchema.parse(publish);

    expect(parsed.role).toBe("publish-fingerprints");
    expect(readGardenerApiIdentity(parsed, 4242)).toMatchObject({ pid: 4242, group: "gardener", modules: ["gardener"], enabled: true });
  });

  test("states the control run id and whether it measures, and allows the writes only this job makes", () => {
    const { run_id: _runId, ...withoutRunId } = publish;
    const { measure: _measure, ...withoutMeasure } = publish;

    expect(GardenerListenerStartupSchema.safeParse(withoutRunId).success).toBe(false);
    expect(GardenerListenerStartupSchema.safeParse(withoutMeasure).success).toBe(false);
    expect(firstPublishIssuePath({ run_id: "17" })).toEqual(["run_id"]);
    expect(firstPublishIssuePath({ run_id: "2026-02-30" })).toEqual(["run_id"]);
    expect(firstPublishIssuePath({ measure: "true" })).toEqual(["measure"]);
    expect(firstPublishIssuePath({ writesAllowed: false })).toEqual(["writesAllowed"]);
  });

  test("names no path to read, no attempt and no committer: a key it does not declare is refused", () => {
    for (const key of ["incoming", "plan_attempt", "committer", "control"]) {
      expect(GardenerListenerStartupSchema.safeParse({ ...publish, [key]: "x" }).success).toBe(false);
    }
  });

  test("is not a plan startup: the plan's own control key is not one it may carry, and a plan may not carry its", () => {
    expect(GardenerListenerStartupSchema.safeParse({ ...publish, control: null }).success).toBe(false);
    expect(GardenerListenerStartupSchema.safeParse({ ...valid, run_id: "2026-11-30-17", measure: false }).success).toBe(false);
  });
});
