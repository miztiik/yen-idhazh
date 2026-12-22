/** Does the TypeScript copy of the reasoning setting accept and refuse exactly what its Python twin does? */
import { describe, expect, test } from "bun:test";
import { ReasoningSettingSchema } from "../src/declare-reasoning-setting";
import type { ReasoningSetting } from "../src/declare-reasoning-setting";

// `backend/tests/contracts/test_reasoning_setting.py` runs these cases under the same names against the Pydantic model.
const accepts = (value: unknown) => ReasoningSettingSchema.safeParse(value).success;

describe("reasoning setting", () => {
  test("accepts off, on, and on with a budget", () => {
    expect(ReasoningSettingSchema.parse({ mode: "off" })).toEqual({ mode: "off" });
    expect(ReasoningSettingSchema.parse({ mode: "on" })).toEqual({ mode: "on" });
    expect(ReasoningSettingSchema.parse({ mode: "on", budget_tokens: 128 })).toEqual({ mode: "on", budget_tokens: 128 });
    expect(accepts({ mode: "on", budget_tokens: 1 })).toBe(true);
  });

  test("round trips through its own dump", () => {
    const settings: ReasoningSetting[] = [{ mode: "off" }, { mode: "on" }, { mode: "on", budget_tokens: 128 }];
    for (const value of settings) {
      expect(ReasoningSettingSchema.parse(JSON.parse(JSON.stringify(ReasoningSettingSchema.parse(value))))).toEqual(value);
    }
  });

  test("refuses a budget that is not a whole number of at least one", () => {
    for (const budget of [0, -1, 1.5, "128", null, true]) {
      expect(accepts({ mode: "on", budget_tokens: budget }), String(budget)).toBe(false);
    }
  });

  test("refuses a budget on off", () => {
    expect(accepts({ mode: "off", budget_tokens: 128 })).toBe(false);
  });

  test("refuses a missing or unknown mode, and extra keys", () => {
    const refused = [{ mode: "auto" }, { budget_tokens: 128 }, { mode: "off", extra: 1 }, { mode: "on", extra: 1 }, "off", null];
    for (const value of refused) expect(accepts(value), JSON.stringify(value)).toBe(false);
  });
});
