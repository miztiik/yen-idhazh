/** How is one day's console record prepared from the committed ledger slice? */
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { serializeDayMetrics } from "../../../packages/common-contracts/src/schemas/day-metrics.schema";
import { RelPathSchema } from "../../../packages/common-contracts/src/schemas/primitives";
import { regularLedgerPath } from "@idhazh/ledger-file-writer";
import { buildDayMetrics } from "./build-day-metrics";
import { readDayMetricsLedger } from "./read-day-metrics-ledger";

const registryProjection = z.object({
  families: z.array(z.object({
    name: z.string(),
    ledgers: z.array(z.object({ name: z.string(), suffix: z.string().nullable() })),
  })),
});

export async function prepareDayMetrics(input: {
  stateRoot: string;
  configRoot: string;
  date: string;
  day: unknown;
  manifest: unknown;
}) {
  const registry = JSON.parse(await readFile(await regularLedgerPath(
    input.configRoot, "ledgers.json", "file", () => new Error("ledger registry is not a regular file"),
  ), "utf8")) as unknown;
  const catalog = parseLedgerCatalog(registry);
  const family = catalog.families.find(entry => entry.name === "day-metrics");
  const entry = catalog.require("day-metrics");
  const projected = registryProjection.parse(registry).families
    .find(candidate => candidate.name === "day-metrics")?.ledgers
    .find(candidate => candidate.name === "day-metrics");
  if (!family || entry.grain !== "day" || projected?.suffix !== ".json") {
    throw new Error("day-metrics ledger registration is invalid");
  }
  const [scores, health] = await Promise.all([
    readDayMetricsLedger({ ...input, ledger: "summary-quality-evals" }),
    readDayMetricsLedger({ ...input, ledger: "item-health" }),
  ]);
  const record = buildDayMetrics({
    date: input.date, day: input.day, manifest: input.manifest,
    scoreRows: scores.rows, healthRows: health.rows,
  });
  const path = RelPathSchema.parse(`state/${entry.prefix}/${input.date.replaceAll("-", "/")}${projected.suffix}`);
  return {
    record,
    write: family.lifecycle_status === "active"
      ? { path, bytes: new TextEncoder().encode(serializeDayMetrics(record)) } : null,
    warnings: [...scores.warnings, ...health.warnings],
  };
}
