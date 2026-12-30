/** What does the comparison report page receive, in the one JSON document it reads? */
import type { LineReplayArm } from "../../../cluster-stories/src/declare-line-replay";
import type { Ruling } from "../declare-canary-report";

export type Verdict = "YES" | "NO";
export type Truth = "same" | "different";
export type Outcome = "right" | "missed_repeat" | "wrong_merge" | "unread" | "unruled";
export type ReadingState = "accepted" | "refused" | "timeout" | "failed" | "pending";
export type ReasonChange =
  | "dash" | "quote mark" | "accent" | "other script" | "emoji" | "symbol" | "spacing" | "length" | "missing";
export type ClaimTab = "verdict" | "prompts" | "reasons" | "speed" | "line";
export type VerdictFilter = Verdict | "changed";

export type PageJudge = {
  key: string;
  name: string;
  short: string;
  quant: string | null;
  /** Repository and file of the first weights file a run observed. */
  weights: string | null;
  models_file: string;
  current: boolean;
};

export type PageArm = {
  /** 12 hex characters of the prompt's digest, which the analysis names it by. */
  id: string;
  label: string;
  run_ids: string[];
  system: string;
  reask: string;
  /** Judges any of its runs scheduled. */
  judges: number[];
};

export type PageSide = { title: string | null; published_at: string | null; summary: string };

export type PagePair = {
  date: string;
  cosine: number;
  score: number;
  /** The pairs this one stands for in the fold-line estimates; 0 when the sample already stands for it. */
  weight: number;
  together: Record<LineReplayArm, boolean[]>;
  nightly: { verdict: "YES" | "NO" | "UNCLEAR" | null; verdict_swapped: "YES" | "NO" | "UNCLEAR" | null };
};

export type PageCase = {
  id: string;
  kind: "known" | "pair";
  expected: Verdict | null;
  /** In the order the judges read them. */
  sides: [PageSide, PageSide] | null;
  pair: PagePair | null;
  /** The prompt text that copies this case's facts. */
  in_prompt: string | null;
  /** Runs that read another published text for this pair. */
  other_text_runs: string[];
};

export type PageTimings = {
  prompt_n: number | null; prompt_ms: number | null; predicted_n: number | null; predicted_ms: number | null;
};

export type PageReading = {
  arm: number;
  judge: number;
  case: number;
  state: ReadingState;
  verdict: Verdict | null;
  reason: string | null;
  /** The reason as the model wrote it, kept when it was refused or cleaned. */
  raw_reason: string | null;
  changes: ReasonChange[];
  refusal: string | null;
  failure: string | null;
  finish: string | null;
  seconds: number | null;
  cpu: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  thought_tokens: number | null;
  timings: PageTimings | null;
  thinking: string;
  answer: string;
};

export type PageDay = { date: string; trusted: boolean; folded_items: Record<LineReplayArm, number[]> };

/** A claim's number as checked, with what it measures so the charts can mark it. */
export type PageClaimNumber = {
  label: string; value: number; actual: number | null; matches: boolean;
  metric: string; judge: number | null; arm: number | null; cpu: string | null; bucket: string | null;
};

export type PageClaimFilter = {
  judge: number | null;
  arm: number | null;
  outcome: Exclude<Outcome, "unruled"> | null;
  verdict: VerdictFilter | null;
  bucket: string | null;
  line: number | null;
  line_arm: LineReplayArm | null;
  cpu: string | null;
};

export type PageClaim = {
  id: string;
  tab: ClaimTab;
  text: string;
  filter: PageClaimFilter;
  /** Ruled and known cases only: a claim never points at a pair a person has not ruled. */
  cases: number[];
  unruled_skipped: number;
  numbers: PageClaimNumber[];
};

export type PageAnalysis =
  | { state: "none" }
  | { state: "rejected"; file: string; problem: string }
  | {
    state: "ready";
    written_at: string;
    rulings_seen: number;
    headline: string;
    claims: PageClaim[];
    buckets: { id: string; name: string; definition: string }[];
    assignments: { arm: number; judge: number; case: number; bucket: string }[];
  };

export type ReportPage = {
  rendered_at: string;
  rulings_version: string;
  pick_margin: number;
  queue_limit: number;
  planted_case: string;
  line_values: number[];
  today: number;
  line_arms: LineReplayArm[];
  near_line: { min_score: number; max_score: number; picked: number; eligible: number };
  judges: PageJudge[];
  /** Oldest prompt first. */
  arms: PageArm[];
  cases: PageCase[];
  readings: PageReading[];
  days: PageDay[];
  /** Case indexes: unruled candidates heaviest first, then the pairs already ruled or skipped. */
  queue: number[];
  rulings: Record<string, Ruling>;
  prompts: { trial: { file: string; system: string; reask: string } | null; live: { file: string; system: string } };
  mirrors: { id: string; prompt_text: string }[];
  analysis: PageAnalysis;
  about: {
    runs: { run_id: string; arm: number; git_sha: string; runtime: string; judges: string[]; folder: string }[];
    unmatched_rulings: number;
    /** For each judge asked again under one prompt: how often, and how often its verdict changed. */
    repeated: { judge: number; total: number; changed: number }[];
  };
};
