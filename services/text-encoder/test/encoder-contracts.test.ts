import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { EncodeTextsRequestSchema, EncoderPresetSchema, EncoderSettingsSchema } from "../src/declare-encoder-contracts";
import { loadEncoderConfig, readEncoderOptions } from "../src/load-encoder-config";
import { loadEncoderModel } from "../src/load-encoder-model";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("a preset accepts its minimum runtime or a newer one", async () => {
  const { preset } = await loadEncoderConfig({ root });
  const withBun = (bun: string) => ({ ...preset, runtime_versions: { ...preset.runtime_versions, bun } });
  await expect(loadEncoderModel(withBun(">=999.0.0"), "missing-assets")).rejects.toThrow("Bun does not meet");
  await expect(loadEncoderModel(withBun(">=1.0.0"), "missing-assets")).rejects.toThrow("have not been staged");
  expect(EncoderPresetSchema.safeParse(withBun("^1.5.0")).success).toBe(false);
});

test("trusted flags select bounded files and separate the caller's arguments", async () => {
  const options = readEncoderOptions(["--root", root, "--", "bun", "consumer.ts", "--consumer-flag"], true);
  expect(options.command).toEqual(["bun", "consumer.ts", "--consumer-flag"]);
  const selected = await loadEncoderConfig(options);
  expect(selected.presetPath).toBe(selected.settings.default_preset_file);
  expect(selected.assetPath).toBe(`backend/var/text-encoder/${selected.identity.preset_sha256}`);
  const legacySettings = EncoderSettingsSchema.parse({
    ...selected.settings,
    version: "2026-12-20",
    changelog: [
      { version: "2026-12-20", change: "Legacy settings." },
      ...selected.settings.changelog.filter(entry => entry.version < "2026-12-20"),
    ],
    verifier_preset_file: "config/text-encoder/presets/retired.json",
    max_verify_pairs: 64,
    max_verify_pair_chars: 16384,
    max_verify_work_tokens: 98304,
  });
  expect(legacySettings).not.toHaveProperty("verifier_preset_file");
  expect(legacySettings).not.toHaveProperty("max_verify_pairs");
  expect(legacySettings).not.toHaveProperty("max_verify_pair_chars");
  expect(legacySettings).not.toHaveProperty("max_verify_work_tokens");
  await expect(loadEncoderConfig({ root, assets: "../outside" })).rejects.toThrow("inside the checkout");
  for (const args of [
    ["--port", "1234"], ["--preset"], ["--root", root, "--root", root], ["consumer"],
  ]) expect(() => readEncoderOptions(args, true)).toThrow();
});

test("text requests reject unpaired surrogates but preserve supplementary characters", () => {
  expect(EncodeTextsRequestSchema.safeParse({ texts: ["valid \u{1f30d}"] }).success).toBe(true);
  expect(EncodeTextsRequestSchema.safeParse({ texts: ["broken \ud800"] }).success).toBe(false);
  expect(EncodeTextsRequestSchema.safeParse({ texts: ["text"], preset: "other" }).success).toBe(false);
});
