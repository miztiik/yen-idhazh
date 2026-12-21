/** How do chart channels pair into measurable observations? */
import type { DisplayedValue } from "./declare-derived-value";
import type { VisualPlan, VisualRole } from "./declare-visual-plan";
import { VisualCompileError, visualMarkText } from "./compile-visual-labels";
import type { VisualLabels } from "./compile-visual-labels";

export type VisualChannels = Readonly<Record<VisualRole, readonly DisplayedValue[]>>;
type Observation = { values: readonly DisplayedValue[]; markIds: readonly string[] };

function distinct(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

export function checkVisualChannels(
  type: string, channels: VisualChannels, labels: VisualLabels, maxLabelCharacters: number | null,
): void {
  const text = (value: DisplayedValue) => visualMarkText(value, labels, maxLabelCharacters);
  const quantities = channels.quantity;
  if (type === "scatter" || type === "bubble") {
    if (!distinct(channels.entity.map(text))) {
      throw new VisualCompileError("relationship entity labels must remain distinct after fitting");
    }
    if (type === "bubble" && channels.size.length !== quantities.length) {
      throw new VisualCompileError("a bubble needs one size measure for every point");
    }
    return;
  }
  if (type === "bar" || type === "dot") {
    if (!channels.category.length || channels.category.length !== quantities.length) {
      throw new VisualCompileError("category and quantity channels do not pair");
    }
    if (channels.series.length && channels.series.length !== quantities.length) {
      throw new VisualCompileError("series and quantity channels do not pair");
    }
    return;
  }
  if (type === "stacked_bar") {
    if (channels.category.length !== 1 || quantities.length < 2 || channels.series.length !== quantities.length) {
      throw new VisualCompileError("a stacked bar has one whole and one label for each part");
    }
    if (!distinct(channels.series.map(text))) {
      throw new VisualCompileError("stacked-bar part labels must remain distinct as source text");
    }
    return;
  }
  if (type === "pie") {
    if (channels.category.length !== quantities.length) {
      throw new VisualCompileError("a pie pairs one category with each part quantity");
    }
    if (!distinct(channels.category.map(text))) {
      throw new VisualCompileError("pie category names must remain distinct after fitting");
    }
    return;
  }
  if (type === "histogram") {
    if (channels.bins.length < 2 || channels.bins.length > 8) {
      throw new VisualCompileError("a histogram needs between two and eight configured bins");
    }
    if (Object.entries(channels).some(([role, values]) => role !== "bins" && values.length)) {
      throw new VisualCompileError("a histogram draws only its bins channel");
    }
    return;
  }
  if (type === "line") {
    if (quantities.length < 2 || channels.time.length !== quantities.length) {
      throw new VisualCompileError("a line needs at least two quantities paired with dates");
    }
    if (channels.series.length && channels.series.length !== quantities.length) {
      throw new VisualCompileError("a line needs one series label for each quantity");
    }
    const datesBySeries = new Map<string, Set<string>>();
    const precisions = new Set<number>();
    for (const [index, time] of channels.time.entries()) {
      const element = time.element_id === null ? undefined : labels.elements.get(time.element_id);
      if (!element || element.kind !== "date" || element.value === null) {
        throw new VisualCompileError("a line time has no source date");
      }
      precisions.add(element.value.length);
      const label = channels.series.length ? text(channels.series[index]!) : "";
      const dates = datesBySeries.get(label) ?? new Set<string>();
      if (dates.has(element.value)) throw new VisualCompileError("a line has two readings for one series and date");
      dates.add(element.value);
      datesBySeries.set(label, dates);
    }
    if (precisions.size !== 1) throw new VisualCompileError("a line cannot mix year and day precision");
    if ([...datesBySeries.values()].some(dates => dates.size < 2)) {
      throw new VisualCompileError("each line series needs at least two dates");
    }
    return;
  }
  const pairCount = quantities.length / 2;
  if (channels.time.length !== 2 || quantities.length < 4 || quantities.length % 2 !== 0) {
    throw new VisualCompileError("a slope needs two times and an even pair of at least four quantities");
  }
  if (!channels.entity.length && !channels.series.length) {
    throw new VisualCompileError("a slope needs an entity or series label for each line");
  }
  if (channels.entity.length && channels.entity.length !== pairCount) {
    throw new VisualCompileError("a slope needs one entity label for each quantity pair");
  }
  if (channels.series.length && channels.series.length !== pairCount) {
    throw new VisualCompileError("a slope needs one series label for each quantity pair");
  }
  if (!distinct(channels.time.map(text))) throw new VisualCompileError("a slope needs two distinct time labels");
  if (!channels.entity.length && !distinct(channels.series.map(text))) {
    throw new VisualCompileError("a slope needs distinct series labels when entity labels are absent");
  }
}

function observations(type: string, channels: VisualChannels, ids: ReadonlyMap<string, string>): Observation[] {
  const id = (role: VisualRole, index: number) => {
    const result = ids.get(`${role}:${index}`);
    if (result === undefined) throw new VisualCompileError("a displayed measurement has no mark");
    return result;
  };
  if (type === "histogram") {
    return channels.bins.map((value, index) => ({ values: [value], markIds: [id("bins", index)] }));
  }
  return channels.quantity.map((quantity, index) => {
    let values: DisplayedValue[];
    if (type === "scatter" || type === "bubble") {
      values = [
        quantity, channels.quantity_x[index]!,
        ...(type === "bubble" ? [channels.size[index]!] : []),
        channels.entity[index]!,
        ...(channels.series.length ? [channels.series[index]!] : []),
      ];
    } else if (type === "bar" || type === "dot") {
      values = [channels.category[index]!, quantity, ...(channels.series.length ? [channels.series[index]!] : [])];
    } else if (type === "stacked_bar") {
      values = [channels.category[0]!, quantity, channels.series[index]!];
    } else if (type === "pie") {
      values = [channels.category[index]!, quantity];
    } else if (type === "line") {
      values = [quantity, channels.time[index]!, ...(channels.series.length ? [channels.series[index]!] : [])];
    } else {
      const line = Math.floor(index / 2);
      values = [
        quantity, channels.time[index % 2]!,
        ...(channels.entity.length ? [channels.entity[line]!] : []),
        ...(channels.series.length ? [channels.series[line]!] : []),
      ];
    }
    return { values, markIds: [id("quantity", index)] };
  });
}

const MARK_NAMES: Readonly<Record<string, string>> = {
  bar: "bars", dot: "dots", stacked_bar: "stacked-bar parts", slope: "slope measurements",
  line: "line measurements", scatter: "scatter points", bubble: "bubbles",
  pie: "pie parts", histogram: "histogram bins",
};

export function emphasizedVisualMark(
  plan: VisualPlan, type: string, channels: VisualChannels, ids: ReadonlyMap<string, string>,
): string | null {
  if (!plan.annotations.length) return null;
  const annotations = new Set(plan.annotations);
  const matched = new Set<string>();
  const selected = new Set<string>();
  for (const observation of observations(type, channels, ids)) {
    for (const value of observation.values) {
      const inputs = value.derived?.inputs ?? (value.element_id === null ? [] : [value.element_id]);
      for (const input of inputs) {
        if (annotations.has(input)) {
          matched.add(input);
          for (const markId of observation.markIds) selected.add(markId);
        }
      }
    }
  }
  if (matched.size !== annotations.size) {
    throw new VisualCompileError("an annotation does not identify a displayed measurement");
  }
  if (selected.size !== 1) {
    throw new VisualCompileError(
      `annotations select ${selected.size} distinct ${MARK_NAMES[type]}; exactly one is required`,
    );
  }
  return [...selected][0]!;
}
