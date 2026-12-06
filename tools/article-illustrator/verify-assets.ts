/** Admit only local image runtimes and weights whose bytes match committed pins. */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { arch, platform } from "node:os";
import { join } from "node:path";
import { IllustratorError, modelIds } from "./declare-batch";
import type { ModelId } from "./declare-batch";
import type { Settings } from "./load-settings";

type Pin = { file: string; sha256: string; bytes?: number };
export type RuntimeFiles = {
  server: string;
  workers: ReadonlyMap<ModelId, readonly string[]>;
};

export function modelPins(settings: Settings, id: ModelId) {
  return id === "A1"
    ? [settings.models.A1.weights, settings.models.A1.encoder, settings.models.A1.decoder]
    : [settings.models.A3.weights];
}

export function totalWeightBytes(settings: Settings, ids: readonly ModelId[]): number {
  return ids.flatMap(id => modelPins(settings, id)).reduce((sum, pin) => sum + pin.bytes, 0);
}

export async function verifyFile(root: string, pin: Pin): Promise<string> {
  const path = join(root, pin.file);
  try {
    const info = await stat(path);
    if (!info.isFile() || (pin.bytes !== undefined && info.size !== pin.bytes)) {
      throw new IllustratorError(`Local asset ${pin.file} has the wrong size or type.`);
    }
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest("hex") !== pin.sha256) throw new IllustratorError(`Checksum mismatch for ${pin.file}.`);
    return path;
  } catch (error) {
    if (error instanceof IllustratorError) throw error;
    throw new IllustratorError(`Local asset ${pin.file} is not readable.`, { cause: error });
  }
}

export async function verifyAssets(root: string, settings: Settings, ids: readonly ModelId[] = modelIds): Promise<RuntimeFiles> {
  const os = platform();
  const binary = arch() === "x64" && (os === "win32" || os === "linux")
    ? settings.runtime.binaries[`${os}-x64`] : undefined;
  if (!binary) throw new IllustratorError("No pinned CPU runtime for this platform.");
  const server = await verifyFile(root, binary);
  const workers = new Map<ModelId, readonly string[]>();
  for (const id of ids) {
    const [weights, encoder, decoder] = await Promise.all(modelPins(settings, id).map(pin => verifyFile(root, pin)));
    if (!weights || (id === "A1" && (!encoder || !decoder))) {
      throw new IllustratorError(`Incomplete image model assets for ${id}.`);
    }
    workers.set(id, encoder && decoder
      ? ["--diffusion-model", weights, "--llm", encoder, "--vae", decoder] : ["--model", weights]);
  }
  return { server, workers };
}
