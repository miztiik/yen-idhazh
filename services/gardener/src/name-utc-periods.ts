/** Which UTC day, month or year does a stamp name, and which one lies a given number of them away? */
import { TaskInputError } from "./declare-task-errors";

// A stamp is ASCII digits and hyphens. JavaScript's `\d` is ASCII-only, so another script's numerals never pass.
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const YEAR = /^\d{4}$/;

// UTC keeps no daylight saving, so every UTC day is exactly this long.
export const MILLISECONDS_PER_DAY = 86_400_000;

const pad = (value: number, width: number): string => String(value).padStart(width, "0");

/** `YYYY-MM-DD` and nothing else, and a real calendar day of a year from 1: the width is checked as well as the parse. */
export function isUtcDay(text: string): boolean {
  if (!DAY.test(text) || text.startsWith("0000")) return false;
  const instant = Date.parse(`${text}T00:00:00Z`);
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === text;
}

/** True only for a real calendar month written `YYYY-MM` in ASCII, of a year from 1. */
export function isMonthStem(text: string): boolean {
  if (!MONTH.test(text) || text.startsWith("0000")) return false;
  const month = Number(text.slice(5, 7));
  return month >= 1 && month <= 12;
}

export function isYearStamp(text: string): boolean {
  return YEAR.test(text) && !text.startsWith("0000");
}

/** The UTC day an instant falls in. An invalid instant is refused. */
export function utcDayOf(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

function dayStart(day: string): number {
  if (!isUtcDay(day)) throw new TaskInputError(`a day is YYYY-MM-DD, not ${JSON.stringify(day)}`);
  return Date.parse(`${day}T00:00:00Z`);
}

/** The instant a UTC day starts: 00:00 UTC on it. */
export function startOfUtcDay(day: string): Date {
  return new Date(dayStart(day));
}

/** The UTC day this many days after `day`, or before it when `days` is negative. */
export function addUtcDays(day: string, days: number): string {
  return new Date(dayStart(day) + days * MILLISECONDS_PER_DAY).toISOString().slice(0, 10);
}

/** How many whole days after `first` the day `last` falls; negative when it falls before. */
export function daysBetween(first: string, last: string): number {
  return Math.round((dayStart(last) - dayStart(first)) / MILLISECONDS_PER_DAY);
}

function monthNumbers(stem: string): [year: number, month: number] {
  if (!isMonthStem(stem)) throw new TaskInputError(`${JSON.stringify(stem)} is not a real YYYY-MM month`);
  return [Number(stem.slice(0, 4)), Number(stem.slice(5, 7))];
}

function stemOfTotal(total: number): string {
  return `${pad(Math.floor(total / 12), 4)}-${pad((total % 12) + 1, 2)}`;
}

const totalOf = (year: number, month: number): number => year * 12 + month - 1;

/** The `YYYY-MM` month `count` months after `month`, or before it when `count` is negative. */
export function shiftMonth(month: string, count: number): string {
  if (!Number.isInteger(count)) throw new TaskInputError(`a month is shifted by a whole number of months, not ${count}`);
  const [year, number] = monthNumbers(month);
  const shifted = stemOfTotal(totalOf(year, number) + count);
  if (!isMonthStem(shifted)) throw new TaskInputError(`${count} months from ${month} is not a month of a year from 1`);
  return shifted;
}

/** The `YYYY` year `count` years after `year`, or before it when `count` is negative. */
export function shiftYear(year: string, count: number): string {
  if (!isYearStamp(year)) throw new TaskInputError(`${JSON.stringify(year)} is not a real YYYY year`);
  const shifted = Number(year) + count;
  if (!Number.isInteger(shifted) || shifted < 1 || shifted > 9999) {
    throw new TaskInputError(`${count} years from ${year} is not a year from 1 to 9999`);
  }
  return pad(shifted, 4);
}

const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const;

/** The number of days a UTC month holds, by the Gregorian rule. */
export function daysInMonth(stem: string): number {
  const [year, month] = monthNumbers(stem);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return month === 2 && leap ? 29 : (MONTH_LENGTHS[month - 1] ?? 0);
}

/** Every UTC day of a `YYYY-MM` month, in order. */
export function daysOfMonth(month: string): string[] {
  return Array.from({ length: daysInMonth(month) }, (_unused, offset) => `${month}-${pad(offset + 1, 2)}`);
}

/** Every UTC month of a `YYYY` year, January to December. */
export function monthsOfYear(year: string): string[] {
  if (!isYearStamp(year)) throw new TaskInputError(`${JSON.stringify(year)} is not a real YYYY year`);
  return Array.from({ length: 12 }, (_unused, offset) => `${year}-${pad(offset + 1, 2)}`);
}

/** Every UTC day from `first` to `last`, both named; none when `last` comes before `first`. */
export function daysFromTo(first: string, last: string): string[] {
  const count = daysBetween(first, last) + 1;
  return Array.from({ length: Math.max(count, 0) }, (_unused, offset) => addUtcDays(first, offset));
}

/**
 * The oldest `YYYY-MM` stem an age of `months` still keeps. `months` counts the month being written as one of
 * them, so 13 on any day of August 2026 keeps 2025-08 through 2026-08: a whole year of complete months plus
 * the partial one. Counted in months rather than thirty-day steps because the thing kept is a month file.
 */
export function oldestMonthKept(today: string, months: number): string {
  if (!Number.isInteger(months) || months < 1) {
    throw new TaskInputError("keeping fewer than one month would delete the month being written");
  }
  dayStart(today);
  const [year, month] = monthNumbers(today.slice(0, 7));
  return stemOfTotal(totalOf(year, month) - (months - 1));
}

/** Every real calendar month in the inclusive range, oldest first. */
export function monthsBetween(first: string, last: string): string[] {
  const [firstYear, firstMonth] = monthNumbers(first);
  const [lastYear, lastMonth] = monthNumbers(last);
  const from = totalOf(firstYear, firstMonth);
  const to = totalOf(lastYear, lastMonth);
  if (from > to) throw new TaskInputError(`month range starts after it ends: ${first} > ${last}`);
  return Array.from({ length: to - from + 1 }, (_unused, offset) => stemOfTotal(from + offset));
}

/** The `lookback` months immediately before an exclusive month boundary, oldest first. */
export function monthsBefore(firstKept: string, lookback: number): string[] {
  const [year, month] = monthNumbers(firstKept);
  if (!Number.isInteger(lookback) || lookback < 1) throw new TaskInputError("month lookback must be at least one");
  const total = totalOf(year, month);
  return monthsBetween(stemOfTotal(total - lookback), stemOfTotal(total - 1));
}

/** The first UTC day of the `first` month and the last UTC day of the `last` month. */
export function dayBounds(first: string, last: string): [first: string, last: string] {
  const months = monthsBetween(first, last);
  const newest = months.at(-1) ?? last;
  return [`${months[0] ?? first}-01`, `${newest}-${pad(daysInMonth(newest), 2)}`];
}
