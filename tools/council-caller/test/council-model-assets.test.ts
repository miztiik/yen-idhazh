/** Check the Council preset and release handed to the native serving owner. */
import { expect, test } from "bun:test";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildNativeModelCommand } from "@idhazh/llama-serving/build-native-model-command";
import { bindCouncilModel, verifyCouncilModel } from "../src/bind-council-model";
import { readCouncilRuntimeRelease } from "../src/read-council-runtime-release";
import { readCouncilRoster } from "../src/read-council-roster";

const repo = resolve(import.meta.dir, "../../..");
const tenant = "content-similarity-judge";

test("native installers validate the draw selection rather than a checkout pin", () => {
  const release = { build: "b99999", asset: "llama-b99999-bin-ubuntu-x64.tar.gz", sha256: null };
  const env = { LLAMA_CPP_RELEASE: JSON.stringify(release), LLAMA_CPP_BUILD: release.build };
  expect(readCouncilRuntimeRelease(env)).toEqual(release);
  expect(readCouncilRuntimeRelease({
    ...env, LLAMA_CPP_RELEASE: JSON.stringify({ ...release, sha256: "a".repeat(64) }),
  }).sha256).toBe("a".repeat(64));
  expect(() => readCouncilRuntimeRelease({ ...env, LLAMA_CPP_BUILD: "b1" })).toThrow("selected release");
  expect(() => readCouncilRuntimeRelease({})).toThrow("selection");
  for (const change of [{ asset: "../runtime.tar.gz" }, { sha256: "bad" }, { build: "b1" }]) {
    expect(() => readCouncilRuntimeRelease({
      ...env, LLAMA_CPP_RELEASE: JSON.stringify({ ...release, ...change }),
    })).toThrow();
  }
});

async function withRoot(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(process.cwd(), ".council-model-test-"));
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test("the selected preset replaces native flag aliases before the verified owner launches it", async () => {
  const config = join(repo, "config");
  const roster = await readCouncilRoster(config);
  const declared = roster.declaration(tenant);
  const bound = await bindCouncilModel(config, declared);
  const model = bound === null ? null : { ...bound.selected, model_observation: null };
  const judge = { tenant, model, status: "active" as const, dates: ["2026-12-05"], shards: 8 };
  const verified = await verifyCouncilModel(config, roster, judge);
  if (verified === null) throw new Error("Fixture must have a model");
  const preset = { ...verified.preset.entry, server: verified.server };
  const argv = buildNativeModelCommand("/verified/llama-server", ["/verified/weights.gguf"], preset, {
    url: "http://127.0.0.1:8080", host: "127.0.0.1", port: 8080,
  });
  expect(argv.slice(0, 8)).toEqual([
    "/verified/llama-server", "--model", "/verified/weights.gguf", "--alias", preset.id, "--no-context-shift", "--port", "8080",
  ]);
  expect(argv.slice(-6)).toEqual(["--ctx-size", "16384", "--cache-ram", "0", "--host", "127.0.0.1"]);
  expect(argv.filter(arg => arg === "--ctx-size" || arg === "--cache-ram")).toHaveLength(2);
  expect(argv[argv.indexOf("--metrics") + 1]).toStartWith("--");
  expect(argv).not.toContain("--props");
  const companion = { ...preset, file: "draft/head.gguf", flag: "--model-draft" };
  expect(buildNativeModelCommand("/verified/llama-server", ["/verified/weights.gguf", "/verified/draft/head.gguf"],
    { ...preset, companion_files: [companion] }, { url: "http://127.0.0.1:8080", host: "127.0.0.1", port: 8080 })
    .slice(-4)).toEqual(["--model-draft", "/verified/draft/head.gguf", "--host", "127.0.0.1"]);
});

test("retired presets and preset flags that move the owned listener are refused", async () => {
  const config = join(repo, "config");
  const declaration = (await readCouncilRoster(config)).declaration(tenant);
  const bound = await bindCouncilModel(config, declaration);
  if (bound === null) throw new Error("Fixture must run a model");
  const { selected } = bound;
  const raw = await Bun.file(join(config, selected.models_file)).json();
  await withRoot(async root => {
    await mkdir(join(root, "models"));
    for (const name of ["idhazh.json", "llama-serving.json"]) await copyFile(join(config, name), join(root, name));
    const target = join(root, selected.models_file);
    await writeFile(target, JSON.stringify({ ...raw, summarizer: { ...raw.summarizer, status: "retired" } }));
    await expect(bindCouncilModel(root, declaration)).rejects.toThrow("preset is retired");
    await writeFile(target, JSON.stringify({
      ...raw, summarizer: { ...raw.summarizer, server: { ...raw.summarizer.server, "--host": "0.0.0.0" } },
    }));
    await expect(bindCouncilModel(root, declaration)).rejects.toThrow("owned native launch field");
  });
});

test("historical model evidence does not depend on the rewritten preset bytes", async () => {
  const config = join(repo, "config");
  const roster = await readCouncilRoster(config);
  const selected = (await bindCouncilModel(config, roster.declaration(tenant)))!.selected;
  const judge = {
    tenant, status: "active" as const, dates: ["2026-12-05"], shards: 8,
    model: { ...selected, preset_sha256: "a".repeat(64), weights_sha256: "b".repeat(64) },
  };
  expect(await verifyCouncilModel(config, roster, judge)).toBeNull();
  await expect(verifyCouncilModel(config, roster, {
    ...judge, model: { ...judge.model, models_file: "models/other-preset.json" },
  })).rejects.toThrow("Historical model selection differs");
});
