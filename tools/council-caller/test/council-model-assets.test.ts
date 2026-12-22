/** Check Council's admitted release and preset against the shared cache key and native launch arguments. */
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildNativeModelCommand } from "@idhazh/llama-serving/build-native-model-command";
import { buildNativeModelCacheKey } from "@idhazh/llama-serving/prepare-native-assets";
import { bindCouncilModel, verifyCouncilModel } from "../src/bind-council-model";
import { councilModelFiles } from "../src/prepare-council-model-assets";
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

test("the selected preset has the same cache key and native overrides as the shared installer", async () => {
  const config = join(repo, "config");
  const roster = await readCouncilRoster(config);
  const declared = roster.declaration(tenant);
  const model = await bindCouncilModel(repo, config, declared);
  const judge = { tenant, model, status: "active" as const, dates: ["2026-12-05"], shards: 8 };
  const preset = await verifyCouncilModel(repo, config, roster, judge);
  if (preset === null) throw new Error("Fixture must have a model");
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
  expect(buildNativeModelCacheKey(councilModelFiles(preset), "b12359"))
    .toBe("llm-8d7131420eb5fcbb0ace67e2f006cb5c9192ad7d1a2316324876c32b87d80173-b12359-v5");
  expect(buildNativeModelCacheKey(councilModelFiles(preset), "b99999"))
    .not.toBe(buildNativeModelCacheKey(councilModelFiles(preset), "b12359"));
});

test("retired presets and preset flags that move the owned listener are refused", async () => {
  const config = join(repo, "config");
  const declaration = (await readCouncilRoster(config)).declaration(tenant);
  const selected = await bindCouncilModel(repo, config, declaration);
  if (selected === null) throw new Error("Fixture must run a model");
  const raw = await Bun.file(join(config, selected.models_file)).json();
  await withRoot(async root => {
    await mkdir(join(root, "models"));
    const target = join(root, selected.models_file);
    await writeFile(target, JSON.stringify({ summarizer: { ...raw.summarizer, status: "retired" } }));
    await expect(bindCouncilModel(repo, root, declaration)).rejects.toThrow("preset is retired");
    await writeFile(target, JSON.stringify({
      summarizer: { ...raw.summarizer, server: { ...raw.summarizer.server, "--host": "0.0.0.0" } },
    }));
    await expect(bindCouncilModel(repo, root, declaration)).rejects.toThrow("owned native launch field");
  });
});
