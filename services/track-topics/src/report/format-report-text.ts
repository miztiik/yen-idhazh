/** How is a value or a story's text written safely into the report page or the run summary? */
import type { Story } from "../declare-topic-contracts";

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/gu, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}

/** Keep story text from turning into Markdown structure, links or images in a run summary. */
export function escapeMarkdown(value: string): string {
  return value.replace(/(?:https?:\/\/|www\.)\S+/giu, "").replace(/\s+/gu, " ").replace(/[\\`*_[\]<>|#!~]/gu, "\\$&");
}

export function shortDay(value: string): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`)
    .toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export const dayRange = (from: string, to: string) => from.slice(0, 10) === to.slice(0, 10)
  ? shortDay(from) : `${shortDay(from)} to ${shortDay(to)}`;

export const count = (value: number) => value.toLocaleString("en-GB");

export const percent = (value: number) => `${Math.round(value * 100)}%`;

export function duration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const plural = (value: number, one: string, many = `${one}s`) => `${count(value)} ${value === 1 ? one : many}`;

/** Teal to magenta, so no topic reads as the green or amber that mark health. */
export const topicColour = (topic: number) => topic < 0
  ? "var(--ink-2)" : `hsl(${Math.round(175 + (topic * 137.508) % 170)} 58% var(--topic-l))`;

/** A story's title linking to its source, or plain text for anything but a web address. */
export const storyLink = (story: Story, text: string) => /^https?:\/\//iu.test(story.url)
  ? `<a href="${escapeHtml(story.url)}" target="_blank" rel="noopener noreferrer nofollow">${escapeHtml(text)}</a>`
  : escapeHtml(text);
