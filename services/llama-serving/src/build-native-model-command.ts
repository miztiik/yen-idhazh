/** Build the native argv from the admitted preset and verified paths. */
import { execFile } from "node:child_process";
import { dirname } from "node:path";
import { promisify } from "node:util";
import type { NativeModelOrigin } from "./read-native-model";

type LaunchPreset = {
  id: string;
  server: Readonly<Record<string, string | number | boolean | null>>;
  companion_files: readonly { flag?: string | null | undefined }[];
};

const OwnedLaunchFields = new Set([
  "--host", "--port", "-m", "--model", "-a", "--alias", "-mu", "--model-url",
  "-hf", "-hfr", "--hf-repo", "-hff", "--hf-file", "-hft", "--hf-token",
  "--models-dir", "--models-preset", "--context-shift", "--no-context-shift", "--rpc",
]);
const FlagGroup = /^\s*(-{1,2}[A-Za-z0-9][A-Za-z0-9-]*(?:\s*,\s*-{1,2}[A-Za-z0-9][A-Za-z0-9-]*)*)/u;
const runCommand = promisify(execFile);

function verifyFlags(preset: LaunchPreset, owned: ReadonlySet<string>) {
  const flags = [...Object.keys(preset.server), ...preset.companion_files.flatMap(({ flag }) => flag == null ? [] : [flag])];
  if (flags.some(flag => owned.has(flag))) throw new Error("Preset overrides a launch field owned by the serving task");
}

export async function verifyNativeLaunchFlags(input: {
  binary: string; preset: LaunchPreset; maxBytes: number; timeoutMs: number; signal: AbortSignal;
}) {
  const { binary, preset, maxBytes, timeoutMs, signal } = input;
  verifyFlags(preset, OwnedLaunchFields);
  const cwd = dirname(binary);
  const { stdout, stderr } = await runCommand(binary, ["--help"], {
    cwd, env: { LD_LIBRARY_PATH: cwd, LC_ALL: "C" }, signal, timeout: timeoutMs, maxBuffer: maxBytes,
  });
  if (Buffer.byteLength(stdout) + Buffer.byteLength(stderr) > maxBytes) {
    throw new Error("Native launch flag evidence exceeded its byte limit");
  }
  const owned = new Set(OwnedLaunchFields);
  const groups = `${stdout}\n${stderr}`.split(/\r?\n/u).flatMap(line => {
    const names = FlagGroup.exec(line)?.[1];
    return names === undefined ? [] : [names.split(",").map(flag => flag.trim())];
  });
  for (const group of groups) {
    if (!group.some(flag => OwnedLaunchFields.has(flag))) continue;
    if (group.some(flag => groups.filter(candidate => candidate.includes(flag)).length !== 1)) {
      throw new Error("Owned launch flag aliases are ambiguous");
    }
    for (const flag of group) owned.add(flag);
  }
  verifyFlags(preset, owned);
}

export function buildNativeModelCommand(
  binary: string, paths: readonly string[], preset: LaunchPreset, origin: NativeModelOrigin,
): [string, ...string[]] {
  verifyFlags(preset, OwnedLaunchFields);
  const weights = paths[0];
  if (weights === undefined || paths.length !== 1 + preset.companion_files.length) {
    throw new Error("Native launch requires all verified weights and companions");
  }
  return [
    binary, "--model", weights, "--alias", preset.id, "--no-context-shift", "--port", String(origin.port),
    ...Object.entries(preset.server).flatMap(([flag, value]) =>
      value === null ? [flag] : [flag, typeof value === "boolean" ? value ? "True" : "False" : String(value)]),
    ...preset.companion_files.flatMap(({ flag }, index) => flag == null ? [] : [flag, paths[index + 1]!]),
    "--host", origin.host,
  ];
}
