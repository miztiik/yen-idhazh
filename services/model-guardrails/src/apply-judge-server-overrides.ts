/** Apply only admitted numeric context and cache RAM overrides, including their native aliases. */
import type { ServingPreset } from "@idhazh/llama-serving/settings";

type Preset = ServingPreset["entry"];
// The judge override contract names these controls; the owner checks the effective names against the selected binary.
const OverrideControls = [
  { names: ["--ctx-size", "-c"], minimum: 1, required: true },
  { names: ["--cache-ram", "-cram"], minimum: -1, required: false },
] as const;
const OwnedFlags = new Set([
  "--host", "--port", "-m", "--model", "-a", "--alias", "-mu", "--model-url",
  "-hf", "-hfr", "--hf-repo", "-hff", "--hf-file", "-hft", "--hf-token",
  "--models-dir", "--models-preset", "--context-shift", "--no-context-shift",
]);

export function applyJudgeServerOverrides(
  entry: Preset, overrides: Readonly<Record<string, number>>,
): Preset["server"] {
  const { server } = entry;
  const flags = [...Object.keys(server), ...entry.companion_files.flatMap(asset => asset.flag ?? [])];
  if (flags.some(flag => OwnedFlags.has(flag))) throw new Error("Judge preset overrides an owned native launch field");
  const allowed = new Set<string>();
  const replaced = new Set<string>();
  for (const { names, minimum, required } of OverrideControls) {
    const presetFlags = names.filter(flag => Object.hasOwn(server, flag));
    const supplied = names.filter(flag => Object.hasOwn(overrides, flag));
    if (presetFlags.length > 1 || supplied.length > 1 || (required && presetFlags.length !== 1)
      || supplied.some(flag => !Number.isInteger(overrides[flag]) || overrides[flag]! < minimum)) {
      throw new Error("Judge preset or judge-local native override is refused");
    }
    names.forEach(flag => allowed.add(flag));
    if (supplied.length > 0) names.forEach(flag => replaced.add(flag));
  }
  if (Object.keys(overrides).some(flag => !allowed.has(flag))) {
    throw new Error("Judge server override is not a context or cache RAM control");
  }
  return { ...Object.fromEntries(Object.entries(server).filter(([flag]) => !replaced.has(flag))), ...overrides };
}
