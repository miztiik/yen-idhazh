/** Project bounded published days to the cluster draw's article window, without stored vectors. */
import { readCouncilFile } from "@idhazh/serve-pipeline-apis/council-files";
import { z } from "zod";
import { ClusterDrawArticle, type ClusterDrawRequest } from "./declare-cluster-draw";
import { UtcDay } from "./declare-similarity-preparation";
import { utcDaysBefore } from "./read-similarity-corpus";
import { decodeUtf8 } from "./read-similarity-config";

const PublishedDay = z.object({ date: UtcDay, items: z.array(ClusterDrawArticle) });
export async function readClusterDrawDay(digestRoot: string, date: string) {
  let bytes: Buffer;
  try { bytes = await readCouncilFile(digestRoot, `${date.replaceAll("-", "/")}/digest.json`); }
  catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
  const day = PublishedDay.parse(JSON.parse(decodeUtf8(bytes)));
  if (day.date !== date) throw new Error("Cluster draw corpus date differs from its published slot");
  return day;
}

export async function readClusterDrawWindow(
  digestRoot: string, today: z.infer<typeof PublishedDay>, hours: number,
): Promise<Pick<ClusterDrawRequest, "cutoff" | "articles">> {
  // Article times have second precision. The final second of the reviewed UTC day
  // makes a rerun independent of the planner's wall clock.
  const cutoff = `${today.date}T23:59:59Z`;
  const dates = utcDaysBefore(today.date, Math.floor((hours + 1 / 3600) / 24));
  const earlier = (await Promise.all(dates.map(date => readClusterDrawDay(digestRoot, date))))
    .filter(day => day !== undefined);
  const articles = new Map<string, ClusterDrawRequest["articles"][number]>();
  for (const day of [today, ...earlier]) {
    for (const article of day.items) {
      if (!articles.has(article.item_id)) articles.set(article.item_id, { day: day.date, article });
    }
  }
  return { cutoff, articles: [...articles.values()] };
}
