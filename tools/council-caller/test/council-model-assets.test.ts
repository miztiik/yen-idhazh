/** Check actual weight hashes, launch arguments and the reusable cache layout. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { bindCouncilModel, verifyCouncilModel } from "../src/bind-council-model";
import { councilNativeCommand } from "../src/own-council-native-model";
import {
  councilModelCacheKey, councilModelFiles, installCouncilRuntimeCache, verifyCouncilWeights,
  withVerifiedCouncilRuntime,
} from "../src/prepare-council-model-assets";
import { readCouncilRuntimeRelease } from "../src/read-council-runtime-release";
import { readCouncilRoster } from "../src/read-council-roster";

const repo = resolve(import.meta.dir, "../../..");
const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const signal = new AbortController().signal;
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
  const root = await mkdtemp(join(tmpdir(), "council-model-"));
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
  const argv = councilNativeCommand("/verified/llama-server", ["/verified/weights.gguf"], preset, {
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
  expect(councilNativeCommand("/verified/llama-server", ["/verified/weights.gguf", "/verified/draft/head.gguf"],
    { ...preset, companion_files: [companion] }, { url: "http://127.0.0.1:8080", host: "127.0.0.1", port: 8080 })
    .slice(-4)).toEqual(["--model-draft", "/verified/draft/head.gguf", "--host", "127.0.0.1"]);
  expect(councilModelCacheKey(councilModelFiles(preset), "b12359"))
    .toBe("llm-8d7131420eb5fcbb0ace67e2f006cb5c9192ad7d1a2316324876c32b87d80173-b12359-v5");
  expect(councilModelCacheKey(councilModelFiles(preset), "b99999"))
    .not.toBe(councilModelCacheKey(councilModelFiles(preset), "b12359"));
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

test("corrupt or wrong-sized cached companions are refused before their path can reach argv", async () => {
  await withRoot(async root => {
    const refs = [
      { repo: "fixtures/model", revision: "a".repeat(40), file: "model.gguf", sha256: digest("weights"), byte_count: 7 },
      { repo: "fixtures/companion", revision: "b".repeat(40), file: "nested/head.gguf", sha256: digest("head"), byte_count: 4 },
    ];
    const directory = join(root, "backend", "models");
    const head = join(directory, "nested", "head.gguf");
    await mkdir(join(directory, "nested"), { recursive: true });
    await writeFile(join(directory, "model.gguf"), "weights");
    await writeFile(head, "HEAD");
    await expect(verifyCouncilWeights(root, refs, signal, true)).rejects.toThrow("declared SHA-256");
    await writeFile(head, "head!");
    await expect(verifyCouncilWeights(root, refs, signal)).rejects.toThrow("declared size");
    await writeFile(head, "head");
    const paths = await verifyCouncilWeights(root, refs, signal);
    const parent = await realpath(directory);
    expect(paths.map(path => relative(parent, path).replaceAll("\\", "/"))).toEqual(["model.gguf", "nested/head.gguf"]);
    expect(councilModelCacheKey(refs, "b1")).toBe("llm-4aa8a941bc547a9b2c9018adc7dbb2f9159647ee5b4d7f65a3f001da619027cf-b1-v5");
    expect(councilModelCacheKey([...refs].reverse(), "b1")).not.toBe(councilModelCacheKey(refs, "b1"));
  });
});

test("a restored executable is never selected instead of the verified private extraction", async () => {
  await withRoot(async root => {
    const release = join(root, "distribution");
    await mkdir(release);
    await writeFile(join(release, "llama-server"), "verified executable");
    await writeFile(join(release, "libllama.so.1"), "verified library");
    if (process.platform === "linux") await symlink("libllama.so.1", join(release, "libllama.so"));
    const archive = join(root, "llama.tar.gz");
    const tar = Bun.spawnSync(["tar", "-czf", archive, "-C", root, "distribution"]);
    expect(tar.exitCode).toBe(0);
    const pin = { build: "b1", asset: "llama.tar.gz", sha256: digest(await readFile(archive)) };
    const input = { root, archive, pin, scratch: root, signal };
    await installCouncilRuntimeCache(input);
    const cache = join(root, "backend", "bin", "llama-server");
    expect(await readFile(cache, "utf8")).toBe("verified executable");
    if (process.platform === "linux") {
      await access(cache, constants.X_OK);
      expect(await readlink(join(root, "backend", "bin", "libllama.so"))).toBe("libllama.so.1");
      expect(await readFile(join(root, "backend", "bin", "libllama.so"), "utf8")).toBe("verified library");
    }
    await writeFile(cache, "foreign executable");
    const used = await withVerifiedCouncilRuntime({
      ...input, use: async binary => {
        expect(binary).not.toBe(cache);
        return readFile(binary, "utf8");
      },
    });
    expect(used).toBe("verified executable");
    const bad = join(root, "bad.tar.gz");
    await writeFile(bad, "not the pinned archive");
    await expect(withVerifiedCouncilRuntime({
      ...input, archive: bad, use: async () => { throw new Error("Unverified runtime reached the launch"); },
    })).rejects.toThrow("declared SHA-256");
  });
});
