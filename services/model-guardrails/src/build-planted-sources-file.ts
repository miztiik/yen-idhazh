/** Which sources file makes the planner fetch the picked planted canaries' feeds and nothing else? */
import { SourcesFileSchema } from "@idhazh/common-contracts";
import type { GetCanariesResponse } from "./declare-canary-routes";

// Every feed in a planted run is one of these, so they share these values and cannot change which
// planted page ranks above another; the page rules, not the feed, decide whether a page is selected.
const PLANTED_FEED = {
  status: "active",
  retired_on: null,
  added_on: null,
  publisher_id: null,
  retirement_reason: null,
  weight: 1,
  tier: 1,
} as const;

/** One feed per pick: the case id names the feed and its RSS address is the feed address. */
export function buildPlantedSourcesFile(picks: GetCanariesResponse["picks"]) {
  return SourcesFileSchema.parse({
    feeds: picks.map(pick => ({ ...PLANTED_FEED, id: pick.canary_id, url: pick.rss_url, title: pick.canary_id })),
  });
}
