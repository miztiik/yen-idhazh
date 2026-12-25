import { expect, test } from "bun:test";
import { nextReportId, reportPath } from "../src/name-report";

test("a report takes the day's first free number", async () => {
  const taken = new Set([reportPath("20261225-1"), reportPath("20261225-2")]);
  expect(await nextReportId("20261225", async path => taken.has(path))).toBe("20261225-3");
  // The site build probes the same path under public/ (frontend/scripts/lab-reports.mjs).
  expect(reportPath("20261225-1")).toBe("frontend/public/lab/small-model-tests/20261225-1.html");
});
