/** What does every view share: the data, what follows from the rulings, and how to open a pair? */
import type { ReportPage } from "../declare-report-page";
import type { ReportFacts } from "../derive-report-facts";
import type { RulingStore } from "./keep-rulings";
import type { ViewStore } from "./keep-view-state";
import type { Tooltip } from "./show-tooltip";

export type ReportContext = {
  page: ReportPage;
  facts: () => ReportFacts;
  view: ViewStore;
  rulings: RulingStore;
  tip: Tooltip;
  /** Opens the side sheet on a case; [ and ] step through `list`. */
  openPair: (at: number, list?: readonly number[]) => void;
  /** True the first time a chart is drawn, when its bars may grow. */
  firstDraw: (chart: string) => boolean;
  /** Measured width of a panel's content, for charts. */
  widthOf: (container: Element) => number;
};

/** A view draws itself into its panel, and again after any change. */
export type View = () => void;
