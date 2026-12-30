/** Which data does the page read on opening, and what does it show if that data cannot be read? */
import type { ReportPage } from "../declare-report-page";
import { el } from "./build-elements";
import { mountReport } from "./mount-report";

const root = document.getElementById("report")!;
try {
  const page = JSON.parse(document.getElementById("report-data")!.textContent!) as ReportPage;
  let storage: Storage | null = null;
  try {
    storage = window.localStorage;
  } catch {
    storage = null;
  }
  mountReport(root, page, storage);
} catch (error) {
  root.replaceChildren(el("section", { class: "card error page-error", role: "alert" },
    el("h1", {}, "This report could not be drawn"), el("p", {}, error instanceof Error ? error.message : "Unknown error"),
    el("p", {}, "Render it again from the same result folders.")));
}
