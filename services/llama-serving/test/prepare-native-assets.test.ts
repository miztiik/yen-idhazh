/** Check model selection, asset identity and the private archive lifecycle without downloads. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import {
  LLAMA_SERVING_CONTRACT_VERSION, LlamaModelPresetSchema, type LlamaRuntimeRelease,
} from "@idhazh/common-contracts/schemas/llama-serving";
import {
  buildNativeModelCacheKey, buildObservedModelCacheKey, installNativeRuntimeCache,
  verifyNativeWeights, verifyObservedModelAssets, withVerifiedNativeRuntime, withVerifiedObservedNativeRuntime,
} from "../src/prepare-native-assets";
import { readServingPreset, type ServingPreset, type ServingSettings } from "../src/load-serving-settings";
import { resolveModelObservation } from "../src/resolve-model-observation";

const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const signal = new AbortController().signal;
const operation = "Native asset test";

async function withRoot(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(".idhazh-native-assets-");
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

test("cached companions are checked for corruption and size before returning ordered paths", async () => {
  await withRoot(async root => {
    const refs = [
      { repo: "fixtures/model", revision: "a".repeat(40), file: "model.gguf", sha256: digest("weights"), byte_count: 7 },
      { repo: "fixtures/companion", revision: "b".repeat(40), file: "nested/head.gguf", sha256: digest("head"), byte_count: 4 },
    ];
    const directory = join(root, "weights");
    const head = join(directory, "nested", "head.gguf");
    await mkdir(join(directory, "nested"), { recursive: true });
    await writeFile(join(directory, "model.gguf"), "weights");
    await writeFile(head, "HEAD");
    const setup = {
      operation, signal,
      ensureDirectory: async (parent: string) => join(directory, parent),
    };
    await expect(verifyNativeWeights(refs, {
      ...setup, downloadUrl: asset => pathToFileURL(join(directory, asset.file)).href,
    })).rejects.toThrow("declared SHA-256");
    await writeFile(head, "head!");
    await expect(verifyNativeWeights(refs, setup)).rejects.toThrow("declared size");
    await writeFile(head, "head");
    const paths = await verifyNativeWeights(refs, setup);
    const parent = await realpath(directory);
    expect(paths.map(path => relative(parent, path).replaceAll("\\", "/"))).toEqual(["model.gguf", "nested/head.gguf"]);
    expect(buildNativeModelCacheKey(refs, "b1")).toBe("llm-4aa8a941bc547a9b2c9018adc7dbb2f9159647ee5b4d7f65a3f001da619027cf-b1-v5");
    expect(buildNativeModelCacheKey([...refs].reverse(), "b1")).not.toBe(buildNativeModelCacheKey(refs, "b1"));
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
    const pin = { sha256: digest(await readFile(archive)) };
    const input = { archive, pin, scratch: root, signal, operation };
    const destination = join(root, "runtime-cache");
    await installNativeRuntimeCache({ ...input, prepareDestination: async () => destination });
    const cache = join(destination, "llama-server");
    expect(await readFile(cache, "utf8")).toBe("verified executable");
    if (process.platform === "linux") {
      await access(cache, constants.X_OK);
      expect(await readlink(join(destination, "libllama.so"))).toBe("libllama.so.1");
      expect(await readFile(join(destination, "libllama.so"), "utf8")).toBe("verified library");
    }
    await writeFile(cache, "foreign executable");
    const used = await withVerifiedNativeRuntime({
      ...input, use: async binary => {
        expect(binary).not.toBe(cache);
        expect(await readFile(binary, "utf8")).toBe("verified executable");
        return binary;
      },
    });
    await expect(access(used)).rejects.toMatchObject({ code: "ENOENT" });
    const bad = join(root, "bad.tar.gz");
    await writeFile(bad, "not the pinned archive");
    await expect(withVerifiedNativeRuntime({
      ...input, archive: bad, use: async () => { throw new Error("Unverified runtime reached the launch"); },
    })).rejects.toThrow("declared SHA-256");
  });
});

const settings: ServingSettings = {
  version: LLAMA_SERVING_CONTRACT_VERSION,
  max_request_bytes: 4096, max_response_bytes: 4096, body_read_timeout_ms: 1000,
  entry_proof_output_tokens: 32, max_native_metadata_bytes: 4096,
  assets: {
    model_hub_origin: "https://hub.invalid", runtime_release_base_url: "https://releases.invalid/download",
    metadata_timeout_ms: 1000, metadata_max_header_bytes: 4096, download_connect_seconds: 1,
    download_timeout_seconds: 2, download_retries: 0, download_min_bytes_per_second: 1, download_max_redirects: 1,
    archive_max_bytes: 65536, archive_max_unpacked_bytes: 65536, archive_max_members: 16,
    archive_max_listing_bytes: 4096, tool_timeout_ms: 10000,
  },
};
const primary = { repo: "fixtures/model", file: "model.gguf" };
const companion = { repo: primary.repo, file: "nested/template.txt" };
const entry = {
  ...primary, id: "local-model", arch: "qwen35", quantisation: "Q4_K_M",
  server: { "--metrics": null }, sampling: {}, request_timeout_minutes: 2,
  companion_files: [{ ...companion, flag: "--chat-template-file" }],
};
const preset: ServingPreset = {
  entry: LlamaModelPresetSchema.parse({ version: LLAMA_SERVING_CONTRACT_VERSION, summarizer: entry }).summarizer,
  files: [primary, companion], models_file: "models/local-model.json", preset_sha256: digest("preset"),
  native: { url: "http://127.0.0.1:8080", host: "127.0.0.1", port: 8080 },
  request_timeout_ms: 120_000, settings,
};
const revision = "a".repeat(40);
const blobId = "7266ebb383fab07522cdf02586290cace6e3474c"; // Git's blob ID for the four bytes `head`.
const linkedHead = {
  status: 302,
  headers: [
    "X-Repo-Commit", revision, "X-Linked-Size", "7", "X-Linked-Etag", `"${digest("weights")}"`,
    "Content-Length", "112", "Location", "https://cdn.invalid/delivery?signature=discard-me",
  ],
};
const blobHead = { status: 200, headers: ["x-repo-commit", revision, "content-length", "4", "etag", `"${blobId}"`] };
const readHead = async (url: URL) => url.pathname.endsWith("/model.gguf") ? linkedHead : blobHead;
const releaseAsset = { build: "b1", asset: "llama-b1-bin-ubuntu-x64.tar.gz" };

test("the named scratch preset contributes launch settings and exact declaration bytes, not its legacy pins", async () => {
  await withRoot(async configRoot => {
    await mkdir(join(configRoot, "models"));
    await writeFile(join(configRoot, "llama-serving.json"), JSON.stringify(settings));
    await writeFile(join(configRoot, "idhazh.json"), JSON.stringify({
      models_file: "models/other-model.json", model_server: { base_url: "http://[::1]:8080/" },
    }));
    const pins = { revision: "f".repeat(40), sha256: digest("old"), byte_count: 21 };
    const legacy = {
      ...entry, ...pins, declared_for: digest("different"),
      companion_files: entry.companion_files.map(file => ({ ...file, ...pins })),
    };
    const path = join(configRoot, preset.models_file);
    const bytes = JSON.stringify({ version: "2026-12-21", summarizer: legacy });
    await writeFile(path, bytes);
    const selected = await readServingPreset({ configRoot, modelsFile: preset.models_file });
    expect(selected.entry).toEqual(preset.entry);
    expect(selected.files).toEqual(preset.files);
    expect(selected.preset_sha256).toBe(digest(bytes));
    expect(selected.native).toEqual({ url: "http://[::1]:8080", host: "::1", port: 8080 });
    await writeFile(path, JSON.stringify({ version: LLAMA_SERVING_CONTRACT_VERSION, summarizer: legacy }));
    await expect(readServingPreset({ configRoot, modelsFile: preset.models_file })).rejects.toThrow("Unrecognized keys");
    await expect(readServingPreset({ configRoot, modelsFile: "../config/idhazh.json" })).rejects.toThrow();
  });
});

test("observation reads only the declared main routes and rejects incomplete or mixed metadata", async () => {
  const targets: string[] = [];
  const observed = await resolveModelObservation({ preset, settings, signal }, async url => {
    targets.push(url.href);
    return readHead(url);
  });
  expect(targets).toEqual([
    "https://hub.invalid/fixtures/model/resolve/main/model.gguf",
    "https://hub.invalid/fixtures/model/resolve/main/nested/template.txt",
  ]);
  expect(observed.files).toEqual([
    { ...primary, revision, byte_count: 7, content_id: { kind: "sha256", digest: digest("weights") } },
    { ...companion, revision, byte_count: 4, content_id: { kind: "git-blob", digest: blobId } },
  ]);
  const otherRevision = ["x-repo-commit", "b".repeat(40), ...blobHead.headers.slice(2)];
  await expect(resolveModelObservation({ preset, settings, signal }, async url =>
    url.pathname.endsWith("/model.gguf") ? linkedHead : { ...blobHead, headers: otherRevision },
  )).rejects.toThrow("consistent byte metadata");
  await expect(resolveModelObservation({ preset, settings, signal }, async () => ({
    status: 302, headers: ["x-repo-commit", revision, "x-linked-size", "7", ...blobHead.headers.slice(2)],
  }))).rejects.toThrow("complete");
  await expect(resolveModelObservation({ preset, settings, signal }, async () => ({
    ...linkedHead, headers: [...linkedHead.headers, "x-unused", "x".repeat(settings.assets.metadata_max_header_bytes)],
  }))).rejects.toThrow("usable byte metadata");
});

test("staged assets must match the admitted observation, including plain Git companions", async () => {
  await withRoot(async root => {
    const scratch = join(root, "assets");
    const model = join(root, "backend", "models");
    const template = join(model, "nested", "template.txt");
    await mkdir(dirname(template), { recursive: true });
    await mkdir(scratch);
    await writeFile(join(model, primary.file), "weights");
    await writeFile(template, "head");
    await writeFile(join(scratch, releaseAsset.asset), "archive bytes");
    const release: LlamaRuntimeRelease = { ...releaseAsset, sha256: digest("archive bytes") };
    const observation = await resolveModelObservation({ preset, settings, signal }, readHead);
    const input = { root, scratch, preset, observation, release, settings, signal };
    const verified = await verifyObservedModelAssets(input);
    expect(verified.weights).toEqual([join(await realpath(model), primary.file), await realpath(template)]);
    expect(verified.archive).toEqual(join(await realpath(scratch), release.asset));
    const [main, plain] = observation.files;
    const moved = {
      ...observation, preset_sha256: digest("edited"), model_id: "edited",
      files: [{ ...main, revision: "b".repeat(40) }, { ...plain!, revision: "b".repeat(40) }] as typeof observation.files,
    };
    expect(buildObservedModelCacheKey(observation, release)).toBe(buildObservedModelCacheKey(moved, release));
    expect(buildObservedModelCacheKey(observation, release)).not.toBe(
      buildObservedModelCacheKey(observation, { ...release, sha256: digest("different archive bytes") }),
    );
    await expect(verifyObservedModelAssets({ ...input, observation: moved })).rejects.toThrow("selected preset");
    await expect(verifyObservedModelAssets({ ...input, release: { ...release, sha256: null } })).rejects.toThrow("no upstream SHA-256");
    await writeFile(template, "HEAD");
    await expect(verifyObservedModelAssets(input)).rejects.toMatchObject({ code: "MODEL_SOURCE_MOVED" });
    await rm(template);
    await expect(verifyObservedModelAssets(input)).rejects.toMatchObject({ code: "ENOENT" });
  });
});

test("an observed launch extracts only a verified bounded runtime with safe relative library paths", async () => {
  await withRoot(async root => {
    const distribution = join(root, "distribution");
    const archive = join(root, releaseAsset.asset);
    await mkdir(distribution);
    await writeFile(join(distribution, "llama-server"), "verified executable");
    await writeFile(join(distribution, "libllama.so.1"), "verified library");
    if (process.platform === "linux") await symlink("libllama.so.1", join(distribution, "libllama.so"));
    const pack = async () => {
      expect(Bun.spawnSync(["tar", "-czf", archive, "-C", root, "distribution"]).exitCode).toBe(0);
      return { ...releaseAsset, sha256: digest(await readFile(archive)) };
    };
    const release = await pack();
    const input = { archive, release, scratch: root, settings, signal };
    const binary = await withVerifiedObservedNativeRuntime({
      ...input, use: async binary => {
        expect(await readFile(binary, "utf8")).toBe("verified executable");
        const library = process.platform === "linux" ? "libllama.so" : "libllama.so.1";
        expect(await readFile(join(dirname(binary), library), "utf8")).toBe("verified library");
        return binary;
      },
    });
    await expect(access(binary)).rejects.toMatchObject({ code: "ENOENT" });
    const neverUse = async () => { throw new Error("Unverified runtime reached the launch"); };
    await expect(withVerifiedObservedNativeRuntime({
      ...input, settings: { ...settings, assets: { ...settings.assets, archive_max_unpacked_bytes: 512 } }, use: neverUse,
    })).rejects.toThrow("configured byte bound");
    await writeFile(join(distribution, "unsupported member"), "extra");
    const differentRelease = await pack();
    await expect(withVerifiedObservedNativeRuntime({ ...input, use: neverUse })).rejects.toThrow("declared SHA-256");
    await expect(withVerifiedObservedNativeRuntime({ ...input, release: differentRelease, use: neverUse }))
      .rejects.toThrow("unsafe or unsupported members");
  });
});
