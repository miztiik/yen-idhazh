/** Build the native argv from the admitted preset and verified paths. */
import type { NativeModelOrigin } from "./read-native-model";

type LaunchPreset = {
  id: string;
  server: Readonly<Record<string, string | number | boolean | null>>;
  companion_files: readonly { flag?: string | null | undefined }[];
};

export function buildNativeModelCommand(
  binary: string, paths: readonly string[], preset: LaunchPreset, origin: NativeModelOrigin,
): [string, ...string[]] {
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
