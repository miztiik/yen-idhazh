/** How does one day's run go from ranked stories to a published exchange, or to why there is none? */
import { ThinkleRunsRowContract, type ThinklePageEntry, type ThinkleRunsRow, type ThinkleRunStatus } from "@idhazh/common-contracts";
import type { ThinkleSettings } from "@idhazh/common-contracts/config-files/thinkle-settings";
import { ThinkleCallRefused, type CallThinkle } from "./call-thinkle-api";
import {
  JUDGE_THINKLES_PATH, PICK_THINKLE_PATH, RANK_CANDIDATES_PATH, SCREEN_THINKLES_PATH, WRITE_THINKLES_PATH,
} from "./declare-api-paths";
import {
  ThinkleDraftSchema, ThinkleJudgementSchema, ThinklePickSchema, ThinkleRankingSchema, ThinkleScreenSchema,
  type ThinkleCandidate, type ThinkleDraft, type ThinkleJudgement, type ThinklePick,
} from "./declare-thinkle-contracts";
import { pickByCode } from "./pick-thinkle";
import { offersForPick } from "./screen-thinkles";

type Step = "rank" | "screen" | "pick" | "write" | "judge";
type Attempt = { item: ThinkleCandidate; reasoning: boolean; real_names: string[] };

export type DailyThinkle = Readonly<{ row: ThinkleRunsRow; entry: ThinklePageEntry | null }>;

export async function runDailyThinkle(input: {
  date: string;
  runId: string;
  settings: ThinkleSettings;
  model: string;
  call: CallThinkle;
  /** Aborts when the run's time limit is reached. */
  signal: AbortSignal;
}): Promise<DailyThinkle> {
  const { date, runId, call, signal } = input;
  const seconds: Record<Step, number> = { rank: 0, screen: 0, pick: 0, write: 0, judge: 0 };
  const timed = async <Result>(step: Step, work: () => Promise<Result>): Promise<Result> => {
    const started = performance.now();
    try { return await work(); }
    finally { seconds[step] += (performance.now() - started) / 1000; }
  };
  const causeOf = (error: unknown) => signal.aborted ? "time_limit"
    : error instanceof ThinkleCallRefused ? error.code : error instanceof Error ? error.name : "unknown";

  const ranking = await timed("rank", () => call(RANK_CANDIDATES_PATH, { date }, ThinkleRankingSchema, signal));
  // The pick reads code's first offers, unless the model's screen keeps some of the whole day.
  let items = offersForPick(ranking.candidates, [], input.settings.items_for_model);
  let screened: number | null = null;
  let pick: ThinklePick | null = null;
  let written: string | null = null;
  let judgement: ThinkleJudgement | null = null;
  let writes = 0;
  let namesFlagged = 0;

  const finish = (status: ThinkleRunStatus, block_reason: string | null): DailyThinkle => {
    const row = ThinkleRunsRowContract.schema.parse({
      date, run_id: runId, status, block_reason,
      items_in_day: ranking.items_in_day, items_set_aside: ranking.items_set_aside,
      items_eligible: ranking.items_eligible, items_screened: screened, items_sent: items.length,
      pick_by: pick?.picked_by ?? null, picks: pick?.picks ?? [], pick_reason: pick?.reason ?? null,
      written_item_id: written, writes, names_flagged: namesFlagged,
      is_satire: judgement?.is_satire ?? null, punches_down: judgement?.punches_down ?? null,
      hidden_adds: judgement?.hidden_adds ?? null, funny: judgement?.funny ?? null, bite: judgement?.bite ?? null,
      clarity: judgement?.clarity ?? null, fit: judgement?.fit ?? null, composite: judgement?.composite ?? null,
      writer_model: writes > 0 ? input.model : null, judge_model: judgement === null ? null : input.model,
      seconds_rank: seconds.rank, seconds_screen: seconds.screen, seconds_pick: seconds.pick,
      seconds_write: seconds.write, seconds_judge: seconds.judge,
      stories: items.map(item => {
        const shown = pick?.shown.indexOf(item.item_id) ?? -1;
        const rating = shown < 0 ? null : pick?.ratings?.[shown];
        return {
          item_id: item.item_id, title: item.title, event_id: item.event_id, rank: item.rank,
          shown_position: shown < 0 ? item.rank : shown + 1, factors: item.factors, score: item.score,
          rating: rating === null || rating === undefined ? null : rating / 3,
        };
      }),
    });
    const draft = status === "passed" ? judgement!.draft! : null;
    const entry = draft === null ? null : {
      date, run_id: runId, item_id: draft.item_id, title: draft.title, a: draft.a, b: draft.b,
      hidden: draft.hidden || null,
    };
    return { row, entry };
  };

  if (items.length === 0) return finish("no_story", null);
  if (input.settings.pick_by === "model") {
    const offers = ranking.candidates.map(({ item_id, title }) => ({ item_id, title }));
    try {
      const screen = await timed("screen", () => call(SCREEN_THINKLES_PATH, { date, offers }, ThinkleScreenSchema, signal));
      screened = screen.screened;
      items = offersForPick(ranking.candidates, screen.kept, input.settings.items_for_model);
    } catch (error) {
      if (signal.aborted) return finish("writer_failed", causeOf(error));
    }
  }
  try {
    pick = await timed("pick", () => call(PICK_THINKLE_PATH, { date, items }, ThinklePickSchema, signal));
  } catch (error) {
    if (signal.aborted) return finish("writer_failed", causeOf(error));
    pick = pickByCode(items, input.settings.picks);
  }
  const [first, second] = pick.picks.flatMap(id => items.filter(item => item.item_id === id));
  if (first === undefined) return finish("writer_failed", "no_pick");

  // One retry a run: a rewrite without names, a second pick, or a write without reasoning.
  let attempt: Attempt = { item: first, reasoning: true, real_names: [] };
  let retried = false;
  for (;;) {
    let draft: ThinkleDraft;
    writes++;
    try {
      draft = await timed("write", () => call(WRITE_THINKLES_PATH, { date, ...attempt }, ThinkleDraftSchema, signal));
    } catch (error) {
      if (signal.aborted || retried) return finish("writer_failed", causeOf(error));
      retried = true;
      attempt = { ...attempt, reasoning: false };
      continue;
    }
    written = draft.item_id;
    try {
      judgement = await timed("judge", () =>
        call(JUDGE_THINKLES_PATH, { date, item: attempt.item, draft }, ThinkleJudgementSchema, signal));
    } catch (error) {
      return finish("judge_failed", causeOf(error));
    }
    namesFlagged += judgement.real_names.length;
    if (judgement.status === "passed") return finish("passed", null);
    if (judgement.status === "judge_failed") return finish("judge_failed", judgement.block_reason);
    if (retried) return finish("blocked", judgement.block_reason);
    retried = true;
    if (judgement.block_reason === "real_names") {
      attempt = { ...attempt, reasoning: true, real_names: judgement.real_names };
    } else if (second !== undefined) {
      attempt = { item: second, reasoning: true, real_names: [] };
    } else {
      return finish("blocked", judgement.block_reason);
    }
  }
}
