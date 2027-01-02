/** Which bounded committed evidence produces the console band for a publication? */
import { daysAscending } from "@idhazh/ledger-file-writer";
import { composeConsoleBand, type ConsoleBandInputs } from "./console-band-compose";
import { readConsoleBandFeedHistory } from "./console-band-read-feed-history";
import { readConsoleBandHostEvidence } from "./read-console-band-host-evidence";
import { readConsoleCheckerHistory } from "./read-console-checker-history";
import { readConsoleDayCounts } from "./read-console-day-counts";
import { readConsoleManifestHistory } from "./read-console-manifest-history";
import { readDayMetricsLedger } from "./read-day-metrics-ledger";
import { serializeConsoleBand } from "./serialize-console-band";

type Settings = Pick<ConsoleBandInputs,
  "windowDays" | "successFloorPct" | "quarantineAfter" | "reliabilityFloor"
  | "minimumDecisions" | "declineRateFloor" | "declineRateCeiling"
>;

export async function prepareConsoleBand(input: {
  digestRoot: string;
  stateRoot: string;
  configRoot: string;
  today: string;
  generatedAt: string;
  settings: Settings;
  requiredFeedDays: number;
  feedRawDays?: readonly string[];
  sources: ConsoleBandInputs["sources"];
  compaction: Pick<ConsoleBandInputs, "compactionLagDays" | "rowsUncompacted" | "coversThrough">;
}) {
  const { digestRoot, stateRoot, configRoot, settings } = input;
  const history = await readConsoleManifestHistory({ digestRoot, today: input.today, windowDays: settings.windowDays });
  const hostFirst = new Date(`${history.first}T00:00:00Z`);
  hostFirst.setUTCDate(hostFirst.getUTCDate() - 1);
  const newest = history.manifests.at(-1);
  const [checker, feed, host, health, counts] = await Promise.all([
    readConsoleCheckerHistory({ stateRoot, configRoot, anchor: history.anchor, windowDays: settings.windowDays }),
    readConsoleBandFeedHistory({
      stateRoot, configRoot, windowDays: settings.windowDays,
      requiredDays: input.requiredFeedDays, ...(input.feedRawDays === undefined ? {} : { rawDays: input.feedRawDays }),
    }),
    readConsoleBandHostEvidence({
      stateRoot, configRoot, days: daysAscending(hostFirst.toISOString().slice(0, 10), history.anchor),
    }),
    newest === undefined ? Promise.resolve(null)
      : readDayMetricsLedger({ stateRoot, configRoot, date: newest.date, ledger: "item-health" }),
    readConsoleDayCounts({ digestRoot, dates: history.manifests.map(manifest => manifest.date) }),
  ]);
  const band = composeConsoleBand({
    ...settings, ...input.compaction,
    generatedAt: input.generatedAt,
    anchor: history.anchor,
    first: history.first,
    manifests: history.manifests,
    published: counts.published,
    readInPart: counts.readInPart,
    predecessorInputs: history.predecessorInputs,
    checkerVersions: checker.versions,
    feeds: feed.rows,
    feedHistoryComplete: feed.complete,
    healthRows: health?.rows ?? [],
    hostReadings: host.hostReadings,
    sources: input.sources,
    declineRates: {},
  });
  return {
    band,
    json: serializeConsoleBand(band),
    warnings: [...checker.warnings, ...feed.warnings, ...host.warnings, ...(health?.warnings ?? [])],
  };
}
