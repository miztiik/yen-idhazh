/** Are all five pinned encoder files present and intact in the local staging directory? */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { AssetPathSchema, type EncoderPreset } from "./declare-encoder-contracts";

const messages = {
  ASSETS_MISSING: "The encoder assets have not been staged.",
  ASSETS_INVALID: "The staged files do not match the encoder preset.",
  ASSET_DOWNLOAD_FAILED: "Could not download the pinned encoder assets.",
  ASSET_STAGE_FAILED: "Could not stage the verified encoder assets.",
} as const;

export class EncoderAssetError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
    this.name = "EncoderAssetError";
  }
}

export function isMissingPath(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

export async function requireAssetDirectory(path: string): Promise<void> {
  if (!(await lstat(path)).isDirectory() || relative(path, await realpath(path)) !== "") {
    throw new EncoderAssetError("ASSETS_INVALID");
  }
}

export function checkAssetContents(asset: EncoderPreset["assets"][number]) {
  const hash = createHash("sha256");
  let bytes = 0;
  return {
    update(chunk: Uint8Array) {
      bytes += chunk.byteLength;
      if (bytes > asset.bytes) throw new EncoderAssetError("ASSETS_INVALID");
      hash.update(chunk);
    },
    finish() {
      if (bytes !== asset.bytes || hash.digest("hex") !== asset.sha256) {
        throw new EncoderAssetError("ASSETS_INVALID");
      }
    },
  };
}

export async function verifyEncoderAssets(preset: EncoderPreset, assets: string): Promise<string> {
  const { options: paths } = AssetPathSchema;
  if (preset.assets.length !== paths.length || !paths.every(path => preset.assets.some(asset => asset.path === path))) {
    throw new EncoderAssetError("ASSETS_INVALID");
  }
  const root = resolve(assets);
  try {
    await requireAssetDirectory(root);
  } catch (error) {
    throw new EncoderAssetError(isMissingPath(error) ? "ASSETS_MISSING" : "ASSETS_INVALID");
  }
  try {
    await requireAssetDirectory(join(root, "onnx"));
    for (const asset of preset.assets) {
      const file = join(root, asset.path);
      const info = await lstat(file);
      if (!info.isFile() || info.size !== asset.bytes) throw new EncoderAssetError("ASSETS_INVALID");
      const check = checkAssetContents(asset);
      for await (const chunk of createReadStream(file)) check.update(chunk);
      check.finish();
    }
  } catch {
    throw new EncoderAssetError("ASSETS_INVALID");
  }
  return root;
}
