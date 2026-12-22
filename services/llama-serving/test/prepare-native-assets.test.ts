/** Check the shared cache key, model byte checks and archive lifecycle without downloads. */
import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { access, mkdir, mkdtemp, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import {
  buildNativeModelCacheKey, installNativeRuntimeCache, verifyNativeWeights, withVerifiedNativeRuntime,
} from "../src/prepare-native-assets";

const digest = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const signal = new AbortController().signal;
const operation = "Native asset test";

async function withRoot(run: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "idhazh-native-assets-"));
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
