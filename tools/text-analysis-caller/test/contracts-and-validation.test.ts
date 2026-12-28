/** Do spaCy, taxonomy, and dispatch contracts enforce strict compatibility and bounds? */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  dispatchInputsJsonSchema,
  readDispatchInputs,
} from "../src/contracts/dispatch-inputs.schema";
import { SpacyServiceSettingsSchema } from "../src/contracts/spacy-wire.schema";
import {
  TaxonomyConfigSchema,
  taxonomyConfigJsonSchema,
} from "../src/contracts/taxonomy.schema";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

describe("Contract validation and compatibility", () => {
  test("committed spaCy settings validate and retain strict listener controls", () => {
    const raw = JSON.parse(
      readFileSync(join(ROOT, "config/text-analysis/settings.json"), "utf8"),
    ) as Record<string, unknown>;
    const parsed = SpacyServiceSettingsSchema.parse(raw);

    expect(parsed.listener.host).toBe("127.0.0.1");
    expect(parsed.version).toBe("2026-12-28");
    const { listener: _omitted, ...withoutListener } = raw;
    expect(SpacyServiceSettingsSchema.safeParse(withoutListener).success).toBe(false);
  });

  test("spaCy settings written without linguistic tokens stay readable", () => {
    const earlier = JSON.parse(readFileSync(join(ROOT, "config/text-analysis/settings.json"), "utf8"));
    earlier.version = "2026-12-27";
    earlier.changelog = [{ version: "2026-12-27", change: "Retire orphan linguistic-token extraction." }];
    const drop = (features: string[]) => features.filter(feature => feature !== "linguistic_tokens");
    earlier.allowed_features = drop(earlier.allowed_features);
    for (const language of Object.values<{ supported_features: string[] }>(earlier.languages)) {
      language.supported_features = drop(language.supported_features);
    }
    expect(SpacyServiceSettingsSchema.parse(earlier).allowed_features).not.toContain("linguistic_tokens");
  });

  test("taxonomy schema accepts current and historical shapes but rejects ambiguous dual keys", () => {
    const current = JSON.parse(
      readFileSync(join(ROOT, "config/taxonomy.json"), "utf8"),
    ) as unknown;
    expect(TaxonomyConfigSchema.safeParse(current).success).toBe(true);
    expect(taxonomyConfigJsonSchema().version).toBe("2026-12-17");

    const historical = {
      version: "2026-11-28",
      verticals: [{ id: "ai", display_name: "AI", definition: "AI stories." }],
      lenses: [{ id: "chips", display_name: "Chips", definition: "Chip stories." }],
      events: [{ id: "release", display_name: "Release", definition: "Launches." }],
    };
    expect(TaxonomyConfigSchema.safeParse(historical).success).toBe(true);
    expect(
      TaxonomyConfigSchema.safeParse({
        ...historical,
        sections: historical.verticals,
      }).success,
    ).toBe(false);
  });

  test("dispatch inputs validate webhook payloads and reject blank text or unknown modes", () => {
    expect(dispatchInputsJsonSchema().version).toBe("2026-12-27");
    const valid = readDispatchInputs(
      {
        inputs: { text: "  Article prose  ", profile: "lg", feature_mode: "default" },
        ref: "refs/heads/main",
        repository: { full_name: "fixture/repo" },
      },
      { TEXT_ANALYSIS_PROFILE: "lg", TEXT_ANALYSIS_FEATURE_MODE: "all" },
    );
    expect(valid).toEqual({
      text: "  Article prose  ",
      profile: "lg",
      feature_mode: "all",
    });
    expect(() =>
      readDispatchInputs({ inputs: { text: "   " } }, {
        TEXT_ANALYSIS_PROFILE: "lg",
        TEXT_ANALYSIS_FEATURE_MODE: "default",
      }),
    ).toThrow();
    expect(() =>
      readDispatchInputs({ inputs: { text: "ok", unexpected_field: "{}" } }, {
        TEXT_ANALYSIS_PROFILE: "lg",
        TEXT_ANALYSIS_FEATURE_MODE: "default",
      }),
    ).toThrow();
    expect(() =>
      readDispatchInputs({ inputs: { text: "ok" } }, {
        TEXT_ANALYSIS_PROFILE: "xl",
        TEXT_ANALYSIS_FEATURE_MODE: "default",
      }),
    ).toThrow();
  });
});
