/** Can every named shared export and test execute without importing a native service? */
import { expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const root = fileURLToPath(new URL("../", import.meta.url));
const sharedTests = [
  "test/server-events.test.ts", "test/write-server-events.ts", "test/run-host-lifetime.ts",
  "test/supervise-http-child.test.ts", "test/check-api-dependencies.test.ts",
];
const nativeServices = ["content-similarity-judge", "feed-ingest-plan", "host-fingerprints", "host-probes", "top-stories",
  "model-guardrails", "harvest-corpus", "data-delivery", "pages-publication", "live-telemetry"];
const ManifestSchema = z.object({
  exports: z.record(z.string(), z.string()).refine(
    exports => Object.keys(exports).length > 0, "The shared server must declare at least one export",
  ),
  dependencies: z.record(z.string(), z.string()),
  devDependencies: z.record(z.string(), z.string()),
});
const manifest = ManifestSchema.parse(await Bun.file(join(root, "package.json")).json());

function nativeReferences(value: string) {
  const parts = value.replaceAll("\\", "/").split(/[/@:]/);
  return nativeServices.filter(name => parts.includes(name));
}

test("all declared dependencies exclude native services", () => {
  expect(Object.keys(manifest.dependencies).sort()).toEqual(["@idhazh/common-contracts", "hono", "zod"]);
  for (const dependencies of [manifest.dependencies, manifest.devDependencies]) {
    for (const [name, specifier] of Object.entries(dependencies)) {
      expect(nativeReferences(name), name).toEqual([]);
      expect(nativeReferences(specifier), specifier).toEqual([]);
    }
  }
});

test("real Bun dependency graphs for shared exports and tests contain no native implementation", async () => {
  const entries = [...Object.values(manifest.exports), ...sharedTests];
  const options = {
    entrypoints: entries.map(entry => join(root, entry)), target: "bun" as const, write: false, metafile: true,
  };
  const result = await Bun.build(options);
  expect(result.success, result.logs.map(log => log.message).join("\n")).toBe(true);
  const metafile = result.metafile;
  expect(metafile).toBeDefined();
  if (metafile === undefined) throw new Error("Bun did not generate dependency metadata");
  const inputs = Object.keys(metafile.inputs);
  expect(inputs.length).toBeGreaterThan(0);
  for (const entry of entries) {
    const suffix = entry.replace(/^\.\//, "");
    expect(inputs.some(input => {
      const path = input.replaceAll("\\", "/").replace(/^\.\//, "");
      return path === suffix || path.endsWith(`/${suffix}`);
    }), entry).toBe(true);
  }
  for (const input of inputs) expect(nativeReferences(input), input).toEqual([]);
}, 25_000);
