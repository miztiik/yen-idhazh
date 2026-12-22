/** Does a step download only the periods that fit what is left of the shard's budget and time? */
import { afterAll, describe, expect, test } from "bun:test";
import { estimatePackCost } from "../src/estimate-pack-cost";
import { FileListing } from "../src/list-task-files";
import { rawDayFolderOf } from "../src/name-raw-day-folder";
import { prepareStepFetch } from "../src/prepare-step-fetch";
import { makeCheckout, plantFiles, removeCheckouts } from "./make-checkout";

afterAll(removeCheckouts);

const FOLDERS = { name: "gardener", grain: "raw-and-compact", prefix: ["gardener"] } as const;
const DAYS = ["2026-09-21", "2026-09-22", "2026-09-23"];
const fileOf = (day: string): string => `${rawDayFolderOf(FOLDERS, day)}/a.parquet`;
const fetchOf = (day: string) => ({ folders: [rawDayFolderOf(FOLDERS, day)] });
const costOf = () => estimatePackCost([], 10);

// Three days the commit holds and the checkout lacks, 30, 30 and 1 bytes. A widening brings the first day alone.
async function listingWith(budget: number | null): Promise<{ listing: FileListing; asked: (readonly string[])[] }> {
  const root = await makeCheckout();
  const asked: (readonly string[])[] = [];
  const listing = FileListing.fromCommit({
    repoRoot: root, folders: ["state/raw/gardener"], githubSizes: new Map(), paths: DAYS.map(day => rawDayFolderOf(FOLDERS, day)), budget,
    entries: DAYS.map((day, index) => ({ path: fileOf(day), blob: String(index + 1).repeat(40), size: index === 2 ? 1 : 30 })),
    widen: async entries => {
      asked.push(entries);
      await plantFiles(root, { [fileOf("2026-09-21")]: "x".repeat(30) });
    },
  });
  return { listing, asked };
}

describe("the periods a step downloads", () => {
  test("the run that fits is downloaded once, and the first day that does not fit ends it at the ceiling", async () => {
    const { listing, asked } = await listingWith(50);

    const fitted = await prepareStepFetch({ listing, periods: DAYS, fetchOf, costOf, timeLeftMs: null, maxCells: null });

    expect(fitted.fits).toEqual(["2026-09-21"]);
    expect(fitted.over).toMatchObject({ budget: "bytes", needed: 30, stop: { because: "ceiling", resume_from: "2026-09-22" } });
    expect(asked).toEqual([[rawDayFolderOf(FOLDERS, "2026-09-21")]]);
  });

  test("time short of the next day's pack ends the step at the ceiling", async () => {
    const { listing } = await listingWith(null);

    const fitted = await prepareStepFetch({ listing, periods: DAYS, fetchOf: day => ({ folders: day === DAYS[0] ? fetchOf(day).folders : [] }), costOf, timeLeftMs: 3000, maxCells: null });

    expect(fitted.fits).toEqual(["2026-09-21"]);
    expect(fitted.over).toMatchObject({ budget: "time", stop: { because: "ceiling", resume_from: "2026-09-22" } });
  });
});
