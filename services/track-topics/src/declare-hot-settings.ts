/** Which hot-topic settings may the `hot` block of config/track-topics.json declare? */
import { z } from "zod";

const ratio = z.number().min(0).max(1);
const positive = z.int().positive();

export const HotSettingsSchema = z.strictObject({
  /** A topic turns hot at this many times the median of its own daily activity. */
  activity_ratio: z.number().positive(),
  /** A hot topic cools once its activity falls below this many times that median. */
  exit_ratio: z.number().positive(),
  /** Past days whose activity the median is taken over. */
  baseline_days: z.int().min(1).max(90),
  /** Publishers, copies counted once, a topic needs within outlet_hours to turn hot. */
  min_outlets: positive,
  outlet_hours: positive.max(336),
  /** Publishers within event_hours that make one event hot by itself. */
  event_outlets: positive,
  event_hours: positive.max(336),
  /** The most topics hot at once. */
  max_topics: z.int().nonnegative().max(100),
  /** The most of one published day's shown stories that may wear the pill. */
  max_home_share: ratio,
  /** The judged share of pilled stories that must belong to their topic or event before readers see the pill. */
  min_placement_precision: ratio,
  /** Measured days with no broken tree rule before readers see the pill; also the days the gate reads. */
  clean_days: z.int().min(1).max(90),
  /** Judged pilled stories the precision needs before it counts. */
  min_precision_cases: positive,
  /** Published days, ending with the window's last, whose stories may be pilled. */
  pill_days: z.int().min(1).max(14),
  /** A reader shows no pill from a list older than this. */
  stale_after_hours: z.number().positive().max(720),
}).refine(hot => hot.exit_ratio <= hot.activity_ratio, "exit_ratio is at most activity_ratio");
export type HotSettings = z.infer<typeof HotSettingsSchema>;
