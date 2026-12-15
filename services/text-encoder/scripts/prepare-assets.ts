/** How are only the pinned encoder files streamed and published as one verified local set? */
import { randomUUID } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import type { EncoderPreset } from "../src/declare-encoder-contracts";
import type { VerifierPreset } from "../src/declare-verifier-contracts";
import { loadEncoderConfig, readEncoderOptions } from "../src/load-encoder-config";
import { verifyVerifierAssets } from "../src/load-verifier-model";
import {
  checkAssetContents, EncoderAssetError, isMissingPath, requireAssetDirectory, verifyEncoderAssets,
} from "../src/verify-encoder-assets";

const HUB_ORIGIN = "https://huggingface.co";

async function prepareParent(path: string): Promise<void> {
  try {
    await requireAssetDirectory(path);
  } catch (error) {
    const parent = dirname(path);
    if (!isMissingPath(error) || parent === path) throw error;
    await prepareParent(parent);
    await mkdir(path, { recursive: true });
    await requireAssetDirectory(path);
  }
}

async function downloadAsset(
  revisionUrl: string, asset: EncoderPreset["assets"][number], staging: string, timeoutMs: number,
): Promise<void> {
  try {
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await fetch(`${revisionUrl}/${asset.path}`, { signal, credentials: "omit" });
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel();
      throw new EncoderAssetError("ASSET_DOWNLOAD_FAILED");
    }
    const check = checkAssetContents(asset);
    await pipeline(
      response.body,
      async function* (source: AsyncIterable<Uint8Array>) {
        for await (const chunk of source) {
          check.update(chunk);
          yield chunk;
        }
        check.finish();
      },
      createWriteStream(join(staging, asset.path), { flags: "wx" }),
      { signal },
    );
  } catch (error) {
    if (error instanceof EncoderAssetError) throw error;
    throw new EncoderAssetError("ASSET_DOWNLOAD_FAILED");
  }
}

export async function prepareAssets(preset: EncoderPreset, assets: string, timeoutMs: number): Promise<void> {
  const target = resolve(assets);
  try {
    await verifyEncoderAssets(preset, target);
    return;
  } catch (error) {
    if (!(error instanceof EncoderAssetError) || error.code !== "ASSETS_MISSING") throw error;
  }

  const parent = dirname(target);
  let staging: string | undefined;
  try {
    await prepareParent(parent);
    const candidate = join(parent, `.encoder-assets-${randomUUID()}`);
    await mkdir(candidate, { mode: 0o700 });
    staging = candidate;
    await mkdir(join(staging, "onnx"));
    const revisionUrl = `${HUB_ORIGIN}/${preset.model_id}/resolve/${preset.revision}`;
    for (const asset of preset.assets) await downloadAsset(revisionUrl, asset, staging, timeoutMs);
    try {
      await rename(staging, target);
      staging = undefined;
    } catch {
      // A concurrent preparer may already have published the same complete set.
      await verifyEncoderAssets(preset, target);
    }
  } catch (error) {
    if (error instanceof EncoderAssetError && error.code !== "ASSETS_MISSING") throw error;
    throw new EncoderAssetError("ASSET_STAGE_FAILED");
  } finally {
    if (staging) {
      try {
        await rm(staging, { recursive: true, force: true });
      } catch {
        throw new EncoderAssetError("ASSET_STAGE_FAILED");
      }
    }
  }
}

export async function prepareVerifierAssets(preset: VerifierPreset, assets: string, timeoutMs: number): Promise<void> {
  const target = resolve(assets);
  try {
    await verifyVerifierAssets(preset, target);
    return;
  } catch (error) {
    if (!(error instanceof EncoderAssetError) || error.code !== "ASSETS_MISSING") throw error;
  }

  const parent = dirname(target);
  let staging: string | undefined;
  try {
    await prepareParent(parent);
    const candidate = join(parent, `.verifier-assets-${randomUUID()}`);
    await mkdir(candidate, { mode: 0o700 });
    staging = candidate;
    await mkdir(join(staging, "onnx"));
    const revisionUrl = `${HUB_ORIGIN}/${preset.model_id}/resolve/${preset.revision}`;
    for (const asset of preset.assets) await downloadAsset(revisionUrl, asset, staging, timeoutMs);
    try {
      await rename(staging, target);
      staging = undefined;
    } catch {
      await verifyVerifierAssets(preset, target);
    }
  } catch (error) {
    if (error instanceof EncoderAssetError && error.code !== "ASSETS_MISSING") throw error;
    throw new EncoderAssetError("ASSET_STAGE_FAILED");
  } finally {
    if (staging) {
      try {
        await rm(staging, { recursive: true, force: true });
      } catch {
        throw new EncoderAssetError("ASSET_STAGE_FAILED");
      }
    }
  }
}

if (import.meta.main) {
  try {
    const options = readEncoderOptions(Bun.argv.slice(2), false);
    if (options.help) {
      console.log("Usage: bun run prepare-assets [--root PATH] [--settings PATH] [--preset PATH] [--assets PATH]");
    } else {
      const config = await loadEncoderConfig({ ...options, requireVerifier: true });
      await prepareAssets(config.preset, config.assets, config.settings.asset_timeout_ms);
      if (config.verifier !== null) {
        await prepareVerifierAssets(
          config.verifier.preset,
          config.verifier.assets,
          config.settings.asset_timeout_ms,
        );
      }
    }
  } catch (error) {
    console.error(error instanceof EncoderAssetError
      ? `Encoder assets (${error.code}): ${error.message}`
      : "Invalid encoder preparation options or configuration.");
    process.exitCode = 1;
  }
}
