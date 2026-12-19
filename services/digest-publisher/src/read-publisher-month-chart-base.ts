/** Which month-index days and identity-derived charts are present at one base? */
import { DateStampSchema } from "@idhazh/common-contracts";
import { DigestDaySchema } from "@idhazh/common-contracts/schemas/digest-day";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseLedgerCatalog } from "../../../packages/common-contracts/src/ledger-catalog";
import { expectedDigestChartPath } from "../../../backend/digest-publication/src/digest-chart-path";
import type { AdmittedDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import type { SearchDay } from "../../../backend/digest-publication/src/build-month-search-index";
import type { PublisherBaseSnapshot, PublisherNamedFile } from "./publisher-base-snapshot";
import { readPublisherDayBase } from "./read-publisher-day-base";

export async function readPublisherMonthChartBase(input: {
  snapshot: PublisherBaseSnapshot;
  admission: AdmittedDigestInput;
}) {
  const date = DateStampSchema.parse(input.admission.workers.selection.date);
  const instant = new Date(`${date}T00:00:00Z`);
  if (!Number.isFinite(instant.valueOf()) || date.startsWith("0000-")
    || instant.toISOString().slice(0, 10) !== date) {
    throw new Error("Publisher month requires a real UTC day");
  }
  const month = date.slice(0, 7);
  const end = new Date(instant);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  const last = end.getUTCDate();
  const paths = Array.from({ length: last }, (_, index) => {
    const day = `${month}-${String(index + 1).padStart(2, "0")}`;
    return { day, path: `frontend/public/digest/${day.replaceAll("-", "/")}/digest.json` };
  }).filter(held => held.day !== date);
  const catalog = parseLedgerCatalog(JSON.parse(await readFile(
    join(input.snapshot.repositoryRoot, "config", "ledgers.json"), "utf8",
  )));
  const registration = catalog.require("digest-fragments");
  if (registration.grain !== "tree") throw new Error("Digest fragments registration is invalid");
  const [files, base] = await Promise.all([
    input.snapshot.readNamed(paths.map(held => held.path)),
    readPublisherDayBase({
      snapshot: input.snapshot, date, digestRoot: "frontend/public/digest",
      fragmentsRoot: `state/${registration.prefix}`,
    }),
  ]);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const monthDays: SearchDay[] = [];
  for (const { day, path } of paths) {
    const file = files.get(path);
    if (file == null) continue;
    const parsed = DigestDaySchema.parse(JSON.parse(decoder.decode(file.bytes)));
    if (parsed.date !== day) throw new Error("Month digest belongs to another day");
    monthDays.push({
      date: parsed.date,
      items: parsed.items.map(item => ({
        item_id: item.item_id, title: item.title, vertical: item.vertical ?? null,
      })),
      embeddings: parsed.embeddings,
    });
  }

  const ids = new Set([
    ...input.admission.workers.items.filter(item => item.visual?.kind === "chart"
      && item.visual.visual_state === "rendered").map(item => item.selected.item_id),
    ...(base.day?.items.filter(item => item.visual?.data_path != null).map(item => item.item_id) ?? []),
    ...base.fragments.flatMap(fragment => fragment.items
      .filter(item => item.visual?.data_path != null).map(item => item.item_id)),
  ]);
  const chartNames = [...ids].map(id => expectedDigestChartPath(date, id)).sort();
  const chartEntries = await input.snapshot.readNamed(chartNames.map(path => `frontend/public/${path}`));
  const chartPaths = new Set<string>();
  const chartFiles: PublisherNamedFile[] = [];
  for (const path of chartNames) {
    const file = chartEntries.get(`frontend/public/${path}`);
    if (file != null) {
      chartPaths.add(path);
      chartFiles.push(file);
    }
  }
  return { base, monthDays, chartPaths, chartFiles };
}
