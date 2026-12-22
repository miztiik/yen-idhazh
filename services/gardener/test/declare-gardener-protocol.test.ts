/** Does a refusal name the committed file and closed rule of a refused config, and no other refusal, and say nothing else? */
import { describe, expect, test } from "bun:test";
import {
  createConfigRefusal, createGardenerRefusal, GARDENER_REFUSAL_CODES, GARDENER_SCHEMA_VERSION, GardenerRefusalSchema,
} from "../src/declare-gardener-protocol";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const DECLARATION = { file: "config/gardener/seen.json", rule: "too_small@window.value" };
const refusal = (fields: Record<string, unknown>) => ({ version: GARDENER_SCHEMA_VERSION, status: "refused", ...fields });
// Each of these codes is refused with nothing beside it; the other two name one thing each.
const PLAIN_CODES = GARDENER_REFUSAL_CODES.filter(code => code !== "CONFIG_REFUSED" && code !== "UNCONFIRMED");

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

  test.each([...PLAIN_CODES, "UNCONFIRMED"])("a declaration beside the code %s is refused by the schema, at the declaration", code => {
    const candidate = code === "UNCONFIRMED" ? { candidate_commit: COMMIT } : {};

    const parsed = GardenerRefusalSchema.safeParse(refusal({ code, declaration: DECLARATION, ...candidate }));

    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map(issue => issue.path)).toEqual([["declaration"]]);
  });

  test.each(PLAIN_CODES)("the code %s is a refusal on its own", code => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code })).success).toBe(true);
  });

  test("an unconfirmed landing still names its candidate and no declaration", () => {
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "UNCONFIRMED", candidate_commit: COMMIT })).success).toBe(true);
    expect(GardenerRefusalSchema.safeParse(refusal({ code: "UNCONFIRMED" })).success).toBe(false);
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

  test("a refusal with only a code names no declaration", () => {
    expect<unknown>(createGardenerRefusal("INPUT")).toEqual(refusal({ code: "INPUT" }));
  });
});
