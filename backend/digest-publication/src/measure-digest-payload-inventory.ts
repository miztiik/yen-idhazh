/** How large is the digest payload after the day and charts, before replacing run.json? */
import type { DigestDay } from "../../../packages/common-contracts/src/schemas/digest-day.schema";
import type { DigestChartWrite } from "./digest-day-assembly.types";
import { digestDayInventoryPaths, validateInventory } from "./record-digest-inventory";

export type DigestPayloadInventoryBase = {
  inventory: unknown;
  dayFileSizes: ReadonlyMap<string, number>;
};

export function measureDigestPayloadInventory(input: {
  base: DigestPayloadInventoryBase;
  day: DigestDay;
  dayJson: string | null;
  chartWrites: readonly DigestChartWrite[];
}): { site_bytes: number; site_files: number } {
  const { day, base } = input;
  const paths = digestDayInventoryPaths(day);
  const refreshed = new Set(paths);
  const sizes = new Map(base.dayFileSizes);
  for (const { path, bytes } of input.chartWrites) sizes.set(path, bytes.byteLength);
  if (input.dayJson !== null) sizes.set(paths[0], Buffer.byteLength(input.dayJson, "utf8"));
  if (!sizes.has(paths[0])) throw new Error("Digest inventory is missing the unchanged day file");

  let site_bytes = 0;
  let site_files = 0;
  for (const entry of validateInventory(base.inventory).entries ?? []) {
    if (entry.root === "public" && entry.path.startsWith("digest/") && !refreshed.has(entry.path)) {
      site_bytes += entry.bytes;
      site_files++;
    }
  }
  for (const path of refreshed) {
    const bytes = sizes.get(path);
    if (bytes === undefined) continue;
    site_bytes += bytes;
    site_files++;
  }
  return { site_bytes, site_files };
}
