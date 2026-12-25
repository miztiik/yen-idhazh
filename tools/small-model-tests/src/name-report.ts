/** What number does this run's report take? */
import { appendFile } from "node:fs/promises";
import { gitOutput } from "./run-git";

export const REPORT_DIR = "frontend/public/lab/small-model-tests";
export const reportPath = (id: string) => `${REPORT_DIR}/${id}.html`;

/** The day's first free number. The site build finds a day's reports by counting up from 1. */
export async function nextReportId(day: string, taken: (path: string) => Promise<boolean>): Promise<string> {
  let number = 1;
  while (await taken(reportPath(`${day}-${number}`))) number += 1;
  return `${day}-${number}`;
}

if (import.meta.main) {
  const root = process.cwd();
  await gitOutput(root, ["fetch", "--no-tags", "origin", "main"]);
  const base = await gitOutput(root, ["rev-parse", "FETCH_HEAD"]);
  const day = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const id = await nextReportId(day, async path => await gitOutput(root, ["ls-tree", base, "--", path]) !== "");
  if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, `report_id=${id}\n`);
  process.stdout.write(`Report ${id}\n`);
}
