/** How is chart narration built from the same source figures as its marks? */
import Decimal from "decimal.js";
import type { DisplayedValue } from "./declare-derived-value";
import type { VisualElement } from "./declare-visual-elements";
import type { VisualChannels } from "./compile-visual-observations";
import { VisualCompileError, visualMarkText } from "./compile-visual-labels";
import type { VisualLabels } from "./compile-visual-labels";

export interface VisualFigure {
  stated: string;
  unit: string | null;
}

export const DISPLAY_UNIT_SYMBOLS: Readonly<Record<string, string>> = {
  w: "W", watt: "W", kw: "kW", kilowatt: "kW", mw: "MW", megawatt: "MW",
  gw: "GW", gigawatt: "GW", tw: "TW", terawatt: "TW", wh: "Wh", kwh: "kWh",
  mwh: "MWh", gwh: "GWh", twh: "TWh", g: "g", gram: "g", kg: "kg",
  kilogram: "kg", t: "t", tonne: "t", kt: "kt", kilotonne: "kt", mm: "mm",
  cm: "cm", km: "km", kilometre: "km", kilometer: "km", s: "s", second: "s",
  min: "min", minute: "min", hr: "h", hour: "h", day: "d",
};

export function visualFigure(value: DisplayedValue, elements: ReadonlyMap<string, VisualElement>): VisualFigure {
  if (value.derived !== null) return { stated: value.derived.value, unit: value.derived.unit };
  const element = value.element_id === null ? undefined : elements.get(value.element_id);
  if (!element || element.value === null) {
    throw new VisualCompileError("a bar's length has to be a figure the article states");
  }
  return { stated: element.value, unit: element.unit };
}

function formatted(value: string): string {
  // Decimal.normalize uses the default 28-digit, half-even arithmetic context.
  const original = new Decimal(value);
  const normalized = original.toSignificantDigits(28, Decimal.ROUND_HALF_EVEN).toFixed();
  const signed = original.isNegative() && original.isZero() && !normalized.startsWith("-")
    ? `-${normalized}` : normalized;
  const [whole = "0", fractional = ""] = signed.split(".");
  const normalizedFraction = fractional.replace(/0+$/, "");
  const negative = whole.startsWith("-");
  const digits = (negative ? whole.slice(1) : whole).replace(/^0+(?=\d)/, "");
  const grouped = digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${normalizedFraction ? `.${normalizedFraction}` : ""}`;
}

function clip(text: string): string {
  return Array.from(text).slice(0, 300).join("");
}

export function visualAltText(input: {
  type: string;
  channels: VisualChannels;
  figures: readonly VisualFigure[];
  labels: VisualLabels;
  maxLabelCharacters: number | null;
  declaredWhole: { text: string } | null;
  histogramUnit: string | null;
}): string {
  const { type, channels, figures, labels, maxLabelCharacters } = input;
  const text = (value: DisplayedValue, max = maxLabelCharacters) => visualMarkText(value, labels, max);
  const figure = (value: DisplayedValue) => visualFigure(value, labels.elements);
  const unit = figures[0]?.unit ? ` ${figures[0].unit}` : "";
  if (type === "scatter" || type === "bubble") {
    const facts = figures.map((y, index) => {
      const x = figure(channels.quantity_x[index]!);
      const label = text(channels.entity[index]!);
      if (type === "scatter") return `${label}: x ${x.stated} ${x.unit ?? ""}, y ${y.stated}${unit}`;
      const size = figure(channels.size[index]!);
      return `${label}: x ${x.stated} ${x.unit ?? ""}, y ${y.stated} ${y.unit ?? ""}, area ${size.stated} ${size.unit ?? ""}`;
    });
    return clip(`${type === "scatter" ? "Scatter" : "Bubble"} chart. ${facts.join("; ")}.`);
  }
  if (type === "bar" || type === "dot") {
    const facts = figures.map((value, index) => {
      const series = channels.series.length ? ` (${text(channels.series[index]!)})` : "";
      return `${text(channels.category[index]!)}${series} ${formatted(value.stated)}${unit}`;
    });
    return clip(`${type === "bar" ? "Bar" : "Dot"} chart. ${facts.join("; ")}.`);
  }
  if (type === "stacked_bar") {
    const row = text(channels.category[0]!, null);
    const currentUnit = figures[0]?.unit ?? "";
    const symbol = DISPLAY_UNIT_SYMBOLS[currentUnit] ?? currentUnit;
    const suffix = symbol ? ` ${symbol}` : "";
    const facts = figures.map((value, index) =>
      `${text(channels.series[index]!, null)} ${formatted(value.stated)}${suffix}`);
    return clip(`Stacked bar chart. ${row}: ${facts.join("; ")}.`);
  }
  if (type === "pie") {
    if (input.declaredWhole === null) throw new VisualCompileError("a pie has no declared whole to read out");
    const facts = figures.map((value, index) =>
      `${text(channels.category[index]!)} ${formatted(value.stated)}${unit}`);
    return clip(`Pie chart. Declared total: ${input.declaredWhole.text}. ${facts.join("; ")}.`);
  }
  if (type === "histogram") {
    const facts = channels.bins.map((value, index) => {
      const derived = value.derived;
      if (!derived || derived.bin_lower === null || derived.bin_upper === null) {
        throw new VisualCompileError("a histogram bin has no recorded edges");
      }
      const closing = index === channels.bins.length - 1 ? "]" : ")";
      return `[${derived.bin_lower}, ${derived.bin_upper}${closing} ${figures[index]!.stated}`;
    });
    const histogramUnit = input.histogramUnit ?? "";
    return clip(`Histogram chart. ${facts.join("; ")} ${DISPLAY_UNIT_SYMBOLS[histogramUnit] ?? histogramUnit}.`);
  }
  const times = channels.time.map(value => text(value));
  if (type === "line") {
    const facts = figures.map((value, index) => {
      const name = channels.series.length ? `${text(channels.series[index]!)}: ` : "";
      return `${name}${times[index]} ${formatted(value.stated)}${unit}`;
    });
    return clip(`Line chart. ${facts.join("; ")}.`);
  }
  const facts: string[] = [];
  for (let index = 0; index < figures.length / 2; index++) {
    const label = channels.entity.length ? text(channels.entity[index]!) : text(channels.series[index]!);
    const family = channels.entity.length && channels.series.length
      ? ` (${text(channels.series[index]!)})` : "";
    facts.push(`${label}${family}: ${times[0]} ${formatted(figures[index * 2]!.stated)}${unit}; `
      + `${times[1]} ${formatted(figures[index * 2 + 1]!.stated)}${unit}`);
  }
  return clip(`Slope chart. ${facts.join("; ")}.`);
}
