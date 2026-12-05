/** How does UTC story age attenuate a lead candidate's score without touching the stream? */
import type { TopStoriesPolicy } from "./declare-selection-contracts";

const MILLISECONDS_PER_HOUR = 3_600_000;
const MILLISECONDS_PER_DAY = 86_400_000;

export function hoursBetween(laterUtc: string, earlierUtc: string): number {
  return (Date.parse(laterUtc) - Date.parse(earlierUtc)) / MILLISECONDS_PER_HOUR;
}

export function previousUtcDay(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const previousMs = Date.UTC(year!, month! - 1, day!) - MILLISECONDS_PER_DAY;
  return new Date(previousMs).toISOString().slice(0, 10);
}

export function datedToUtcDay(publishedAt: string | null, utcDay: string): boolean {
  return publishedAt !== null && publishedAt.startsWith(utcDay);
}

export function freshnessMultiplier(
  publishedAt: string | null,
  nowUtc: string,
  policy: Pick<TopStoriesPolicy, "freshness_offset_hours" | "freshness_scale_hours" | "freshness_decay_at_scale">,
): number {
  if (policy.freshness_decay_at_scale >= 1.0 || publishedAt === null) {
    return 1.0;
  }
  const pastTheShoulder = Math.max(0.0, hoursBetween(nowUtc, publishedAt)) - policy.freshness_offset_hours;
  if (pastTheShoulder <= 0.0) {
    return 1.0;
  }
  const sigmaSquared = -(policy.freshness_scale_hours ** 2) / (2.0 * Math.log(policy.freshness_decay_at_scale));
  return Math.exp(-(pastTheShoulder ** 2) / (2.0 * sigmaSquared));
}
