/** Freeze the native Work visual lookback from the job's checked-out revision. */
import { constants } from "node:fs";
import { copyFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { VisualsConfigSchema } from "@idhazh/visuals";
import { z } from "zod";
import type { PublisherBaseControl, PublisherBaseLimits } from "../../digest-publisher/src/publisher-base-git";
import { PublisherBaseSnapshot } from "../../digest-publisher/src/publisher-base-snapshot";
import { prepareWorkVisualHistory } from "../../digest-publisher/src/prepare-work-visual-history";

const WorkVisualSettings = z.object({ visuals: VisualsConfigSchema });
export async function readWorkVisualSettings(configDirectory: string) {
  return WorkVisualSettings.parse(await Bun.file(join(configDirectory, "idhazh.json")).json()).visuals;
}

export const WORK_VISUAL_HISTORY_FILE = "visual-history.json";

export async function prepareWorkVisualInput(input: {
  root: string; revision: string; date: string; lookbackDays: number;
  scratch: string; control: PublisherBaseControl; limits: PublisherBaseLimits;
}) {
  const snapshot = await PublisherBaseSnapshot.fromCheckedOutCommit({
    repository: input.root, expectedCommit: input.revision, scratchParent: input.scratch,
    control: input.control, limits: input.limits,
  });
  try {
    const history = await prepareWorkVisualHistory({
      snapshot, date: input.date, lookbackDays: input.lookbackDays,
    });
    await copyFile(resolve(input.root, ...history.visualHistoryPath.split("/")),
      join(input.scratch, WORK_VISUAL_HISTORY_FILE), constants.COPYFILE_EXCL);
  } finally { await snapshot.dispose(); }
}
