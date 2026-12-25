/** Does a refusal carry exactly what its code says: the file and rule of a refused config, the check of a refused check, the commit of an unconfirmed push, and nothing else? */
import { describe, expect, test } from "bun:test";
import { CHECK_REFUSED_IDS } from "../src/declare-control-checks";
import {
  createCheckRefusal, createConfigRefusal, createGardenerRefusal, createUnconfirmedRefusal, GARDENER_REFUSAL_CODES,
  GARDENER_SCHEMA_VERSION, GardenerRefusalSchema, gardenerRefusalStatus,
} from "../src/declare-gardener-protocol";
import type { GardenerRefusalCode } from "../src/declare-gardener-protocol";
import { CONTROL_JOBS } from "../src/name-control-evidence";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const DECLARATION = { file: "config/gardener/seen.json", rule: "too_small@window.value" };
const CHECK = { id: "bytes-changed", job: "plan" };
const refusal = (fields: Record<string, unknown>) => ({ version: GARDENER_SCHEMA_VERSION, status: "refused", ...fields });
// What each code names beside itself. A code added to the list without a row here does not compile, so no code can be left out.
const BESIDE = {
  INPUT: {}, LISTING_FAILED: {}, DELIVERY: {}, CANCELLED: {},
  CONFIG_REFUSED: { declaration: DECLARATION },
  CHECK_REFUSED: { check: CHECK },
  UNCONFIRMED: { candidate_commit: COMMIT },
} as const satisfies Record<GardenerRefusalCode, Record<string, unknown>>;
// Each of these codes is refused with nothing beside it; the other three name one thing each.
const PLAIN_CODES = GARDENER_REFUSAL_CODES.filter(code => Object.keys(BESIDE[code]).length === 0);
const NAMES_SOMETHING = GARDENER_REFUSAL_CODES.filter(code => Object.keys(BESIDE[code]).length > 0);
// The issue the union gives a key that the code of the refusal does not carry: an unrecognized key of the refusal itself.
const unrecognized = (parsed: { error?: { issues: readonly { code: string; keys?: readonly string[] }[] } }) =>
  parsed.error?.issues.map(issue => [issue.code, issue.keys]);

describe("every code is a refusal", () => {
  test.each(GARDENER_REFUSAL_CODES)("the code %s is a refusal with what it names beside it, and has a status", code => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code, ...BESIDE[code] })).success).toBe(true);
    expect(gardenerRefusalStatus(code)).toBeGreaterThanOrEqual(400);
  });

  test.each(NAMES_SOMETHING)("the code %s is refused by the schema when it names nothing", code => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code })).success).toBe(false);
  });

  test.each(PLAIN_CODES)("the code %s is a refusal on its own", code => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code })).success).toBe(true);
  });

  test("a code the list does not hold is refused", () => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "SOMETHING_ELSE" })).success).toBe(false);
  });
});

describe("which refusals name a declaration", () => {
  test("a refused config names its declaration, and says so with nothing else beside it", () => {
    expect<unknown>(GardenerRefusalSchema.parse(refusal({ code: "CONFIG_REFUSED", declaration: DECLARATION }))).toEqual(
      refusal({ code: "CONFIG_REFUSED", declaration: DECLARATION }),
    );
  });

  test("a refused config that names no declaration is refused by the schema, at the declaration", () => {
    const parsed = GardenerRefusalSchema.safeParse(refusal({ code: "CONFIG_REFUSED" }));

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map(issue => issue.path)).toEqual([["declaration"]]);
  });

  test.each([
    ["a file that is not a committed config file", { file: "/config/gardener/seen.json", rule: "missing" }],
    ["a rule that is a sentence", { file: DECLARATION.file, rule: "is missing" }],
    ["a key beside the file and the rule", { ...DECLARATION, message: "is missing" }],
  ])("a refused config with %s is refused by the schema, at the declaration", (_label, declaration) => {
    const parsed = GardenerRefusalSchema.safeParse(refusal({ code: "CONFIG_REFUSED", declaration }));

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.every(issue => issue.path[0] === "declaration")).toBe(true);
  });

  test.each(GARDENER_REFUSAL_CODES.filter(code => code !== "CONFIG_REFUSED"))("a declaration beside the code %s is refused by the schema", code => {
    const parsed = GardenerRefusalSchema.safeParse(refusal({ code, ...BESIDE[code], declaration: DECLARATION }));

    expect(parsed.success).toBe(false);
    expect(unrecognized(parsed)).toEqual([["unrecognized_keys", ["declaration"]]]);
  });
});

describe("which refusals name a check", () => {
  test("a refused check names the check and the runner whose evidence it was, with nothing else beside it", () => {
    expect<unknown>(GardenerRefusalSchema.parse(refusal({ code: "CHECK_REFUSED", check: CHECK }))).toEqual(refusal({ code: "CHECK_REFUSED", check: CHECK }));
  });

  test.each(CHECK_REFUSED_IDS)("the check %s is one a refusal may name", id => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "CHECK_REFUSED", check: { id, job: "history" } })).success).toBe(true);
  });

  test.each(CONTROL_JOBS)("the runner %s is one a refusal may name", job => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "CHECK_REFUSED", check: { id: "evidence-absent", job } })).success).toBe(true);
  });

  test("a check that is about no runner's evidence names no runner", () => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "CHECK_REFUSED", check: { id: "not-on-revision", job: null } })).success).toBe(true);
  });

  test.each([
    ["a check that is not on the closed list", { id: "bytes-changed-in-a-file", job: "plan" }],
    ["a check that is a sentence", { id: "the bytes changed", job: "plan" }],
    ["a runner that is not a control runner", { id: "bytes-changed", job: "run-tasks" }],
    ["a runner that is left out", { id: "bytes-changed" }],
    ["a check that is left out", { job: "plan" }],
    ["a key beside the check and the runner", { ...CHECK, path: "state/raw/x" }],
  ])("a refused check with %s is refused by the schema, at the check", (_label, check) => {
    const parsed = GardenerRefusalSchema.safeParse(refusal({ code: "CHECK_REFUSED", check }));

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.every(issue => issue.path[0] === "check")).toBe(true);
  });

  test("a refused check that names no check is refused by the schema, at the check", () => {
    const parsed = GardenerRefusalSchema.safeParse(refusal({ code: "CHECK_REFUSED" }));

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map(issue => issue.path)).toEqual([["check"]]);
  });

  test.each(GARDENER_REFUSAL_CODES.filter(code => code !== "CHECK_REFUSED"))("a check beside the code %s is refused by the schema", code => {
    const parsed = GardenerRefusalSchema.safeParse(refusal({ code, ...BESIDE[code], check: CHECK }));

    expect(parsed.success).toBe(false);
    expect(unrecognized(parsed)).toEqual([["unrecognized_keys", ["check"]]]);
  });
});

describe("which refusals name a commit", () => {
  test("an unconfirmed landing still names its candidate and no declaration", () => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "UNCONFIRMED", candidate_commit: COMMIT })).success).toBe(true);
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "UNCONFIRMED" })).success).toBe(false);
  });

  test.each(GARDENER_REFUSAL_CODES.filter(code => code !== "UNCONFIRMED"))("a candidate commit beside the code %s is refused by the schema", code => {
    const parsed = GardenerRefusalSchema.safeParse(refusal({ code, ...BESIDE[code], candidate_commit: COMMIT }));

    expect(parsed.success).toBe(false);
    expect(unrecognized(parsed)).toEqual([["unrecognized_keys", ["candidate_commit"]]]);
  });
});

describe("the constructors", () => {
  test("a refused config is built only from a declaration, and the reply it makes is one the schema admits", () => {
    const built = createConfigRefusal(DECLARATION);

    expect<unknown>(built).toEqual(refusal({ code: "CONFIG_REFUSED", declaration: DECLARATION }));
    expect(GardenerRefusalSchema.safeParse(built).success).toBe(true);
  });

  test.each([
    ["a file outside config/", { file: "state/seen.json", rule: "missing" }],
    ["a rule that is a sentence", { file: DECLARATION.file, rule: "is missing" }],
  ])("a refused config built from %s is a defect, and no reply is made", (_label, declaration) => {
    expect(() => createConfigRefusal(declaration)).toThrow();
  });

  test("a refused check is built only from a check on the closed list, and the reply it makes is one the schema admits", () => {
    const built = createCheckRefusal({ id: "duplicate-path", job: "history" });

    expect<unknown>(built).toEqual(refusal({ code: "CHECK_REFUSED", check: { id: "duplicate-path", job: "history" } }));
    expect(GardenerRefusalSchema.safeParse(built).success).toBe(true);
    expect<unknown>(createCheckRefusal({ id: "not-on-revision", job: null })).toEqual(refusal({ code: "CHECK_REFUSED", check: { id: "not-on-revision", job: null } }));
  });

  test("a refused check built from a check outside the closed list is a defect, and no reply is made", () => {
    expect(() => createCheckRefusal({ id: "the bytes changed" as never, job: "plan" })).toThrow();
    expect(() => createCheckRefusal({ id: "bytes-changed", job: "run-tasks" as never })).toThrow();
  });

  test("a refused unconfirmed push is built only from a commit id, and the reply it makes is one the schema admits", () => {
    const built = createUnconfirmedRefusal(COMMIT);

    expect<unknown>(built).toEqual(refusal({ code: "UNCONFIRMED", candidate_commit: COMMIT }));
    expect(GardenerRefusalSchema.safeParse(built).success).toBe(true);
    expect(() => createUnconfirmedRefusal("the commit on main")).toThrow();
  });

  test("a refusal with only a code names nothing beside it", () => {
    expect<unknown>(createGardenerRefusal("INPUT")).toEqual(refusal({ code: "INPUT" }));
  });
});
