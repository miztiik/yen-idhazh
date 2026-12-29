/** How are the report's numbers, verdicts and times written out? Every value from data goes through `html`. */
import { html } from "hono/html";
import type { Range } from "./estimate-fold-lines";
import type { Verdict } from "./read-canary-answers";
import type { NightlyReading, Truth } from "./resolve-pair-truth";

export type Html = ReturnType<typeof html>;
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** A publishing score bound as the replay writes it. */
export const scoreBound = (value: number) => value.toFixed(2);
export const count = (value: number) => whole.format(Math.round(value));
export const signed = (value: number) => Math.round(value) > 0 ? `+${count(value)}` : count(value);
export function span({ low, high }: Range, format: (value: number) => string = count) {
  const [from, to] = [format(low), format(high)];
  return from === to ? from : `${from} to ${to}`;
}
export const share = (range: Range, of: number) =>
  of > 0 ? span({ low: 100 * range.low / of, high: 100 * range.high / of }, value => `${Math.round(value)}%`) : "-";
export function utc(instant: string | null) {
  if (instant === null) return "time unknown";
  const at = new Date(instant);
  return Number.isNaN(at.getTime()) ? instant : `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export const verdictWord = (verdict: Verdict) => verdict === "YES" ? "Same" : "Different";
export function nightlyWords({ verdict, verdict_swapped }: NightlyReading) {
  const word = (answer: NightlyReading["verdict"]) => answer === "YES" ? "Same" : answer === "NO" ? "Different" : answer ?? "none";
  return `${word(verdict)} / ${word(verdict_swapped)}`;
}
export const verdictBadge = (verdict: Verdict | null, missing: string): Html => verdict === null
  ? html`<span class="badge none">${missing}</span>`
  : html`<span class="badge ${verdict === "YES" ? "same" : "diff"}">${verdictWord(verdict)}</span>`;
export const truthBadge = (truth: Truth): Html =>
  html`<span class="badge ${truth === "same" ? "same" : truth === "different" ? "diff" : "none"}">${truth}</span>`;
