/** Does the Gardener's startup refuse every control that is not exactly what the owner builds, and name the one that is wrong? */
import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { GARDENER_LEASE_BYTES } from "../src/declare-gardener-protocol";
import { GardenerListenerStartupSchema, GardenerStartupSchema, readGardenerApiIdentity } from "../src/read-gardener-startup";
import { buildPlanStartup } from "./build-gardener-service";

const lease = randomBytes(GARDENER_LEASE_BYTES).toString("hex");
const valid = { ...buildPlanStartup(), lease };

function firstIssuePath(changes: Record<string, unknown>): PropertyKey[] | undefined {
  const parsed = GardenerListenerStartupSchema.safeParse({ ...valid, ...changes });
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

  test("a role with no implementation yet, an unknown role and no role are refused", () => {
    for (const role of ["run-tasks", "history-rewrite", "root"]) expect(firstIssuePath({ role })).toEqual(["role"]);
    expect(GardenerListenerStartupSchema.safeParse({ ...valid, role: undefined }).success).toBe(false);
  });

  test("a plan startup that allows writes, or carries a key it does not declare, is refused", () => {
    expect(firstIssuePath({ writesAllowed: true })).toEqual(["writesAllowed"]);
    expect(GardenerListenerStartupSchema.safeParse({ ...valid, shard: 0 }).success).toBe(false);
  });

  test("the control run a plan is measured under is a key every plan startup states, null or a real run id and nothing more", () => {
    const { control: _control, ...withoutControl } = valid;

    expect(GardenerListenerStartupSchema.safeParse(withoutControl).success).toBe(false);
    expect(GardenerListenerStartupSchema.parse({ ...valid, control: null }).control).toBeNull();
    expect(GardenerListenerStartupSchema.parse({ ...valid, control: { run_id: "2026-12-22-17" } }).control).toEqual({ run_id: "2026-12-22-17" });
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
