/** Download pinned public assets for just the worker assigned to this job. */
import { chmod, mkdir, rename, unlink } from "node:fs/promises";
import { join } from "node:path";
import { IllustratorError } from "./declare-batch";
import type { ModelId } from "./declare-batch";
import type { Settings } from "./load-settings";
import { modelPins, verifyFile } from "./verify-assets";

type DownloadPin = { file: string; url: string; bytes: number; sha256: string };

async function stageDownload(root: string, pin: DownloadPin, seconds: number) {
  const partial = { ...pin, file: `${pin.file}.part` };
  const child = Bun.spawn([
    "curl", "--fail", "--silent", "--show-error", "--location",
    "--proto", "=https", "--proto-redir", "=https", "--max-time", String(seconds),
    "--max-filesize", String(pin.bytes), "--output", join(root, partial.file), pin.url,
  ], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
  if (await child.exited !== 0) throw new IllustratorError(`Download failed for ${pin.file}.`);
  const checked = await verifyFile(root, partial);
  const target = join(root, pin.file);
  await rename(checked, target);
  return target;
}

export async function stageWorkerAssets(root: string, id: ModelId, settings: Settings): Promise<void> {
  const binary = settings.runtime.binaries["linux-x64"];
  if (!binary?.archive || binary.file !== "runtime/sd-server") {
    throw new IllustratorError("Hosted workers need the pinned Linux CPU runtime archive.");
  }
  const runtime = join(root, "runtime");
  await mkdir(runtime, { recursive: true, mode: 0o700 });
  const archive = await stageDownload(root, binary.archive, settings.asset_download_seconds);
  const extracted = Bun.spawn(["unzip", "-oq", archive, "-d", runtime], {
    stdin: "ignore", stdout: "ignore", stderr: "ignore",
  });
  if (await extracted.exited !== 0) throw new IllustratorError("Cannot unpack the pinned CPU release.");
  await chmod(await verifyFile(root, binary), 0o700);
  await unlink(archive);
  await Promise.all(modelPins(settings, id).map(pin => stageDownload(root, pin, settings.asset_download_seconds)));
}
