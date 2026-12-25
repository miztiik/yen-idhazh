/** Check model selection, asset identity and the private archive lifecycle without downloads. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import {
  LLAMA_SERVING_CONTRACT_VERSION, LlamaModelPresetSchema, type LlamaRuntimeRelease,
} from "@idhazh/common-contracts/schemas/llama-serving";
import {
  buildObservedModelCacheKey, describeServingCache, verifyObservedModelAssets, withVerifiedObservedNativeRuntime,
} from "../src/prepare-native-assets";
import { readServingPreset, type ServingPreset, type ServingSettings } from "../src/load-serving-settings";
import { bindObservationToPreset, resolveModelObservation } from "../src/resolve-model-observation";
import { stageCandidateConfig } from "../src/stage-candidate-config";

const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const signal = new AbortController().signal;
async function withRoot(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(".idhazh-native-assets-");
  try { await run(root); }
  finally { await rm(root, { recursive: true, force: true }); }
}

const settings: ServingSettings = {
  version: "2026-12-25",
  max_request_bytes: 4096, max_response_bytes: 4096, body_read_timeout_ms: 1000,
  entry_proof_output_tokens: 32, max_native_metadata_bytes: 4096,
  native_probe_timeout_ms: 1000, native_poll_interval_ms: 50, native_metrics_timeout_ms: 1000,
  completion_progress_interval_ms: 1000,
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

test("the scratch candidate changes the selection without moving the serving recipient or copying pins", async () => {
  await withRoot(async root => {
    const authorityRoot = join(root, "config");
    const configRoot = join(root, "backend", "var", "candidate-config");
    await mkdir(join(authorityRoot, "models"), { recursive: true });
    await writeFile(join(authorityRoot, "llama-serving.json"), JSON.stringify(settings));
    const app = {
      models_file: "models/other-model.json", model_server: { base_url: "http://[::1]:8080/" },
      run: { trial_state_dirname: null, delivery_enabled: false },
    };
    await writeFile(join(authorityRoot, "idhazh.json"), JSON.stringify(app));
    const bytes = JSON.stringify({ version: LLAMA_SERVING_CONTRACT_VERSION, summarizer: entry });
    await writeFile(join(authorityRoot, preset.models_file), bytes);
    await stageCandidateConfig(root, preset.models_file, "test-trial");
    const path = join(configRoot, preset.models_file);
    const selected = await readServingPreset({ configRoot, authorityRoot });
    expect(selected.entry).toEqual(preset.entry);
    expect(selected.files).toEqual(preset.files);
    expect(selected.preset_sha256).toBe(digest(bytes));
    expect(selected.native).toEqual({ url: "http://[::1]:8080", host: "::1", port: 8080 });
    const pointer = join(configRoot, "idhazh.json");
    const scratch = { ...app, models_file: preset.models_file, run: { ...app.run, trial_state_dirname: "test-trial" } };
    expect(JSON.parse(await readFile(pointer, "utf8"))).toEqual(scratch);
    await writeFile(path, JSON.stringify({
      version: LLAMA_SERVING_CONTRACT_VERSION, summarizer: { ...entry, revision: "f".repeat(40) },
    }));
    await expect(readServingPreset({ configRoot, authorityRoot })).rejects.toThrow("Unrecognized key");
    await writeFile(path, bytes);
    await writeFile(pointer, JSON.stringify({ ...scratch, model_server: { base_url: "http://127.0.0.1:8081" } }));
    await expect(readServingPreset({ configRoot, authorityRoot })).rejects.toThrow("cannot change the committed model server address");
    await expect(stageCandidateConfig(root, "../config/idhazh.json", undefined)).rejects.toThrow();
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
  const cachedBlobHead = {
    status: 307,
    headers: ["x-repo-commit", revision, "x-linked-size", "4", "x-linked-etag", `"${blobId}"`],
  };
  const cached = await resolveModelObservation({ preset, settings, signal }, async url =>
    url.pathname.endsWith("/model.gguf") ? linkedHead : cachedBlobHead,
  );
  expect(cached.files).toEqual(observed.files);
  await expect(resolveModelObservation({ preset, settings, signal }, async () => cachedBlobHead))
    .rejects.toThrow("complete");
  const edited = { ...preset, models_file: "models/candidate.json", preset_sha256: digest("candidate") };
  expect(bindObservationToPreset(edited, observed)).toMatchObject({
    models_file: edited.models_file, preset_sha256: edited.preset_sha256, files: observed.files,
  });
  expect(() => bindObservationToPreset({ ...edited, files: [primary] }, observed)).toThrow("ordered sources");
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
    const scratch = join(root, "backend", "var", "llama-serving");
    const model = join(root, "backend", "models");
    const template = join(model, "nested", "template.txt");
    await mkdir(dirname(template), { recursive: true });
    await mkdir(scratch, { recursive: true });
    await writeFile(join(model, primary.file), "weights");
    await writeFile(template, "head");
    await writeFile(join(scratch, releaseAsset.asset), "archive bytes");
    const release: LlamaRuntimeRelease = { ...releaseAsset, sha256: digest("archive bytes") };
    const observation = await resolveModelObservation({ preset, settings, signal }, readHead);
    const input = { root, scratch, preset, observation, release, settings, signal };
    const verified = await verifyObservedModelAssets(input);
    expect(verified.weights).toEqual([join(await realpath(model), primary.file), await realpath(template)]);
    expect(verified.archive).toEqual(join(await realpath(scratch), release.asset));
    const workspace = await realpath(root);
    expect(describeServingCache(observation, release).cache_paths).toEqual(
      [...verified.weights, verified.archive].map(path => relative(workspace, path).replaceAll("\\", "/")),
    );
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
    await writeFile(template, "head!");
    await expect(verifyObservedModelAssets(input)).rejects.toThrow("declared size");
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
    const restored = join(root, "llama-server");
    await writeFile(restored, "foreign cached executable");
    const binary = await withVerifiedObservedNativeRuntime({
      ...input, use: async binary => {
        expect(binary).not.toBe(restored);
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
