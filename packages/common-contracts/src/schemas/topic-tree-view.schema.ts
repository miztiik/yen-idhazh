/** What does the committed topic-tree view hold for the console's Topics tab? */
import { z } from "zod";
// Not from `primitives`, which hashes with `node:crypto` and so cannot load in a browser.
import { DateStampSchema } from "./date-stamp.schema";
import { TreeIdSchema, TreeInstantSchema } from "./tree-change.schema";

export const TOPIC_TREE_VIEW_VERSION = "2026-12-28" as const;
/** The one committed file: each nightly run replaces it, and git keeps the history. */
export const TOPIC_TREE_VIEW_PATH = "state/topic-tree-view/view.json";

export const EVENT_VIEW_STATES = ["emerging", "active", "fading", "dormant"] as const;
export type EventViewState = (typeof EVENT_VIEW_STATES)[number];
export const EVENT_LINK_KINDS = ["follows", "related"] as const;
export const REPORT_MARKS = ["agreed", "intruder", "missing", "unjudged"] as const;
export type ReportMark = (typeof REPORT_MARKS)[number];
export const EVENT_ASKS = ["who", "what", "whom", "where", "when", "why", "how", "why_how"] as const;

const Name = z.string().min(1).max(200);
const Count = z.int().nonnegative();
const Activity = z.number().finite().nonnegative();
const Named = z.strictObject({ id: TreeIdSchema, name: Name });

const EventAnswerSchema = z.strictObject({ ask: z.enum(EVENT_ASKS), text: z.string().min(1).max(600) });

const ThreadClusterSchema = z.strictObject({
  cluster_id: TreeIdSchema,
  name: Name,
  /** First and last report. */
  at: TreeInstantSchema,
  last_at: TreeInstantSchema,
  reports: z.int().positive(),
  /** Another event's cluster, when a link reaches outside this event. */
  event_id: TreeIdSchema,
  event_name: Name,
});
export type ThreadCluster = z.infer<typeof ThreadClusterSchema>;

const ThreadLinkSchema = z.strictObject({
  kind: z.enum(EVENT_LINK_KINDS),
  /** A follows link runs from the later cluster to the earlier one. */
  source_id: TreeIdSchema,
  target_id: TreeIdSchema,
  weight: z.number().finite().nullable(),
  weight_version: z.string().min(1).max(64).nullable(),
});
export type ThreadLink = z.infer<typeof ThreadLinkSchema>;

const ViewEventSchema = z.strictObject({
  event_id: TreeIdSchema,
  topic_id: TreeIdSchema.nullable(),
  /** A second topic the event also clearly belongs to, listed or not; views of 2026-12-27 hold none. */
  also_in: Named.nullable().default(null),
  name: Name,
  state: z.enum(EVENT_VIEW_STATES),
  half_life_days: z.number().finite().nonnegative().nullable(),
  /** Stories in the event; the view holds only events with two or more. */
  reports: z.int().min(2),
  /** Activity at the end of each day in `days`; null before the first report. */
  activity: z.array(Activity.nullable()),
  /** The day each state began, oldest first. */
  states: z.array(z.strictObject({ from: DateStampSchema, state: z.enum(EVENT_VIEW_STATES) })),
  five_w1h: z.array(EventAnswerSchema).max(EVENT_ASKS.length),
  /** In time order, oldest first. */
  clusters: z.array(ThreadClusterSchema),
  clusters_left_out: Count,
  links: z.array(ThreadLinkSchema),
});
export type ViewEvent = z.infer<typeof ViewEventSchema>;

const ViewTopicSchema = z.strictObject({
  /** Null for the events no topic holds. */
  topic_id: TreeIdSchema.nullable(),
  name: Name,
  /** The sum of all its events' activity at the end of each day; null after the day a topic merged away. */
  activity: z.array(Activity.nullable()),
  /** Its listed and unlisted events; 0 for a topic that merged away. */
  events: Count,
});
export type ViewTopic = z.infer<typeof ViewTopicSchema>;

const ViewChangeSchema = z.strictObject({
  change_id: TreeIdSchema,
  op: z.enum(["merge", "split"]),
  level: z.enum(["event", "topic"]),
  day: DateStampSchema,
  from: z.array(Named).min(1).max(100),
  into: z.array(Named).min(1).max(100),
  reason: z.string().min(1).max(300),
});
export type ViewChange = z.infer<typeof ViewChangeSchema>;

const ReportSchema = z.strictObject({
  story_id: TreeIdSchema,
  at: TreeInstantSchema,
  source: Name,
  title: z.string().min(1).max(300),
  mark: z.enum(REPORT_MARKS),
});
export type ViewReport = z.infer<typeof ReportSchema>;

const DayClusterSchema = z.strictObject({
  cluster_id: TreeIdSchema,
  name: Name,
  /** In time order; a report the judge places here but the cluster lacks is marked missing. */
  reports: z.array(ReportSchema).min(1),
  reports_left_out: Count,
});
export type ViewDayCluster = z.infer<typeof DayClusterSchema>;

const ClusterDaySchema = z.strictObject({
  date: DateStampSchema,
  /** Clusters of two or more reports, largest first. */
  clusters: z.array(DayClusterSchema),
  clusters_left_out: Count,
  /** Reports the judge says tell one occurrence, each left alone in its own cluster. */
  missed_groups: z.array(z.array(ReportSchema).min(2)),
  stood_alone: Count,
});
export type ViewClusterDay = z.infer<typeof ClusterDaySchema>;

export const TopicTreeViewSchema = z.strictObject({
  version: z.enum(["2026-12-27", TOPIC_TREE_VIEW_VERSION]),
  generated_at: TreeInstantSchema,
  run_id: z.string().min(1).max(64),
  /** The lineage's days, oldest first. */
  days: z.array(DateStampSchema).min(1),
  /** The rule behind the newest relation weight; only weights of one rule are compared. */
  relation_version: z.string().min(1).max(64).nullable(),
  topics: z.array(ViewTopicSchema),
  events: z.array(ViewEventSchema),
  changes: z.array(ViewChangeSchema),
  cluster_days: z.array(ClusterDaySchema),
}).superRefine((view, ctx) => {
  const days = view.days.length;
  const short = [...view.topics, ...view.events].filter(row => row.activity.length !== days);
  if (short.length > 0) ctx.addIssue({ code: "custom", message: "Each activity series has one value per day" });
  const topics = new Set(view.topics.map(topic => topic.topic_id));
  if (view.events.some(event => !topics.has(event.topic_id))) {
    ctx.addIssue({ code: "custom", message: "Each event's topic is listed" });
  }
}).meta({
  version: TOPIC_TREE_VIEW_VERSION,
  readCompatibility: "A 2026-12-27 view reads as one whose events have no second topic; the next night replaces it.",
  changelog: [
    {
      version: TOPIC_TREE_VIEW_VERSION,
      change: "Name an event's second topic.",
      why: "An event can clearly belong to two topics, and the lineage lists it under its primary one only.",
    },
    {
      version: "2026-12-27",
      change: "Declare the topic-tree view: lineage, event threads and judged story clusters by day.",
      why: "The console draws the tree from one committed file that each nightly run replaces.",
    },
  ],
});
export type TopicTreeView = z.infer<typeof TopicTreeViewSchema>;
