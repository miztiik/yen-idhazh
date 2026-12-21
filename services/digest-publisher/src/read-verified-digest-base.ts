/** Which day, month, charts and published URLs belong to this verified base? */
import { join } from "node:path";
import type { AdmittedDigestInput } from "../../../backend/digest-publication/src/admit-digest-input";
import { readPublishedUrlKeys } from "../../cluster-stories/src/settle-story-clusters-candidate";
import { readVerifiedStoryHistory } from "./prepare-verified-story-draft";
import type { VerifiedStoryHistory } from "./prepare-verified-story-draft";
import type { PublisherBaseSnapshot } from "./publisher-base-snapshot";
import { readPublisherMonthChartBase } from "./read-publisher-month-chart-base";

export async function readVerifiedDigestBase(input: {
  snapshot: PublisherBaseSnapshot;
  history: VerifiedStoryHistory;
  admission: AdmittedDigestInput;
}) {
  const held = readVerifiedStoryHistory(input);
  const date = input.admission.workers.selection.date;
  if (held.history.date !== date) throw new Error("Story history belongs to another edition");
  const [monthChart, publishedUrlKeys] = await Promise.all([
    readPublisherMonthChartBase({ snapshot: input.snapshot, admission: input.admission, configRoot: held.configRoot }),
    readPublishedUrlKeys(
      join(held.root, ...held.history.baseDir.split("/"), "state"), date,
      held.history.publishedWindowDays, held.configRoot,
    ),
  ]);
  return { ...monthChart, publishedUrlKeys };
}
