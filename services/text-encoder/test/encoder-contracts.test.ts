import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { EncodeTextsRequestSchema } from "../src/declare-encoder-contracts";
import { loadEncoderConfig, readEncoderOptions } from "../src/load-encoder-config";

const root = fileURLToPath(new URL("../../../", import.meta.url));

test("trusted flags select bounded files and separate the caller's arguments", async () => {
  const options = readEncoderOptions(["--root", root, "--", "bun", "consumer.ts", "--consumer-flag"], true);
  expect(options.command).toEqual(["bun", "consumer.ts", "--consumer-flag"]);
  const selected = await loadEncoderConfig(options);
  expect(selected.presetPath).toBe(selected.settings.default_preset_file);
  expect(selected.assetPath).toBe(`backend/var/text-encoder/${selected.identity.preset_sha256}`);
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
