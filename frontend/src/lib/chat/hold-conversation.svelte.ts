/** What has this visit asked, and how was each question answered? */
import { embedQuery } from '$lib/assist/loader';
import type { AnswerBudget, BrowserChatSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
import type { CheckedSentence, Outcome, QueryStage } from '../../../../packages/curious-chat/src/declare-turn-trace';
import type { DigestReader } from '../../../../packages/curious-chat/src/gather-stories';
import type { ChatMessage } from '../../../../packages/curious-chat/src/load-chat-model';
import type { Judges } from '../../../../packages/curious-chat/src/load-helper-models';
import { measureTurn } from '../../../../packages/curious-chat/src/measure-turn';
import { canLookFurther, type TimeWindow } from '../../../../packages/curious-chat/src/parse-time-window';
import {
	recordTurn,
	rememberTurn,
	type RememberedTurn
} from '../../../../packages/curious-chat/src/record-chat-turn';
import {
	runChatTurn,
	type ChatTurnResult,
	type ModelCall,
	type StageEvent
} from '../../../../packages/curious-chat/src/run-chat-turn';
import { offersFollowUps, suggestQuestions } from '../../../../packages/curious-chat/src/suggest-questions';
import type { Ranking } from '../../../../packages/curious-chat/src/summarise-ranking';
import { watchHidden } from '../../../../packages/curious-chat/src/watch-hidden';
import type { HeldChatJudges } from './hold-chat-judges.svelte';
import { reasonOf, type ChatRecorder, type HeldModel } from './hold-chat-model.svelte';
import { ModelRunError } from './model-run-error';

export interface SourceStory {
	date: string;
	item_id: string;
	title: string;
	source_name: string;
	source_id: string;
}
type Feedback = NonNullable<ExportedTurn['feedback']>;

export type TurnPhase = 'answering' | 'done' | 'failed';

export interface TurnSize {
	/** What one answer may read and write on this device. */
	budget: AnswerBudget;
	/** True to search as far back as the chat reaches, not only the default window. */
	furthest: boolean;
}

/** The steps of one answer, in order: plan the search, search, rank, read, think, write, check. */
const STEPS = ['plan', 'search', 'rank', 'read', 'think', 'write', 'check'] as const;
export type StepName = (typeof STEPS)[number];
/** When a step started and ended, in `performance.now()` milliseconds; `to` is null while it runs. */
export interface Span {
	from: number;
	to: number | null;
}
/** What the model has written in one call, its reasoning beside it. */
export interface Writing {
	reply: string;
	reasoning: string | null;
}

export class ShownTurn {
	record = $state() as ExportedTurn;
	phase = $state<TurnPhase>('answering');
	/** The stories the model reads, in prompt order: the first is [1]. */
	sources = $state.raw<SourceStory[]>([]);
	/** What ranking read and left out; null when nothing was ranked. */
	ranking = $state.raw<Ranking | null>(null);
	/** True when this answer's sentences will be checked, so their step is held before it runs. */
	checkable = $state(false);
	/** Candidate stories retrieval found. */
	found = $state<number | null>(null);
	/** The days searched. */
	window = $state.raw<TimeWindow | null>(null);
	/** The older days searched for background. */
	background = $state.raw<TimeWindow | null>(null);
	/** The answer as the reader sees it, growing as it is written. */
	answer = $state('');
	outcome = $state<Outcome | null>(null);
	/** The headline count code wrote the answer from; null when a model answered. */
	count = $state<number | null>(null);
	/** True when the reader stopped the answer before the model finished. */
	stopped = $state(false);
	/** How far back asking again would search, in days; null when that could find nothing more. */
	widerDays = $state<number | null>(null);
	/** True when the model wrote as many tokens as it may, so the answer ends mid-way. */
	cutOff = $state(false);
	/** The step whose model was asked. */
	writtenBy = $state.raw<LadderStep | null>(null);
	/** The newest published day, read because today has nothing yet. */
	newestDay = $state<string | null>(null);
	/** True while the previous answer's check still runs. */
	waiting = $state(false);
	spans = $state.raw<Partial<Record<StepName, Span>>>({});
	/** What the model wrote while planning the search. */
	planning = $state.raw<Writing | null>(null);
	/** What was understood and searched. */
	plan = $state.raw<QueryStage | null>(null);
	/** What the model was sent to answer from. */
	sent = $state.raw<ChatMessage[] | null>(null);
	/** What the model wrote while answering. */
	writing = $state.raw<Writing | null>(null);
	checking = $state(false);
	/** Each sentence's check; null when nothing was checked. */
	checks = $state.raw<CheckedSentence[] | null>(null);
	/** True while the model writes what the reader might ask next. */
	suggesting = $state(false);
	/** The questions offered under the answer. */
	followUps = $state.raw<string[]>([]);
	readonly id: number;
	/** True when the question was suggested under the answer before it. */
	readonly followUp: boolean;
	/** True when the model itself failed, so another model may answer. */
	modelFailed = false;

	constructor(id: number, question: string, followUp = false) {
		this.id = id;
		this.followUp = followUp;
		this.record = recordTurn(question, null);
	}

	begin(step: StepName): void {
		if (!this.spans[step]) this.spans = { ...this.spans, [step]: { from: performance.now(), to: null } };
	}

	end(step: StepName): void {
		const span = this.spans[step];
		if (span && span.to === null) this.spans = { ...this.spans, [step]: { ...span, to: performance.now() } };
	}

	/** Ends whatever still runs, once the turn is over. */
	settle(): void {
		for (const step of STEPS) this.end(step);
	}
}

export class Conversation {
	turns = $state.raw<ShownTurn[]>([]);
	busy = $state(false);

	private readonly settings: BrowserChatSettings;
	private readonly reader: DigestReader;
	private readonly record: ChatRecorder;
	private previous: RememberedTurn | null = null;
	private writing = new AbortController();
	/** What the model still does for the last answer, which ends before it is asked anything else. */
	private finishing: Promise<void> = Promise.resolve();
	private asked = 0;

	constructor(settings: BrowserChatSettings, reader: DigestReader, record: ChatRecorder) {
		this.settings = settings;
		this.reader = reader;
		this.record = record;
	}

	/** Ends the answer being written; the words written until then stay, with their sources. */
	stop(): void {
		this.writing.abort();
	}

	/** Shows the question at once, before any model is ready to answer it. */
	open(question: string, followUp = false): ShownTurn {
		const turn = new ShownTurn(this.asked++, question, followUp);
		this.turns = [...this.turns, turn];
		return turn;
	}

	/** Takes back a question no model could start to answer. */
	drop(turn: ShownTurn): void {
		this.turns = this.turns.filter((shown) => shown !== turn);
	}

	/** Starts a new conversation: nothing asked before is shown or followed. */
	clear(): void {
		this.turns = [];
		this.previous = null;
	}

	/** The reader is leaving the page: writing stops, and a question not yet answered is taken back. */
	leave(): void {
		this.writing.abort();
		this.turns = this.turns.filter((turn) => turn.phase === 'done' || turn.phase === 'failed');
	}

	/** False when the reader stopped it before anything was asked, so the question goes back to the box. */
	async answer(
		turn: ShownTurn, held: HeldModel, helpers: HeldChatJudges, { budget, furthest }: TurnSize
	): Promise<boolean> {
		const question = turn.record.question;
		turn.writtenBy = held.step;
		this.busy = true;
		this.writing = new AbortController();
		const { signal } = this.writing;
		const started = performance.now();
		const hiddenFor = watchHidden(document);
		try {
			turn.waiting = true;
			await this.finishing;
			const queued = performance.now();
			turn.waiting = false;
			const judges = await helpers.prepare(signal);
			const ready = performance.now();
			if (signal.aborted) return false;
			turn.checkable = judges !== null;
			const settings = furthest
				? { ...this.settings, window_days: this.settings.max_window_days }
				: this.settings;
			turn.begin('plan');
			const result = await runChatTurn(
				{
					question, earlier: this.previous, followUp: turn.followUp,
					today: new Date().toISOString().slice(0, 10), budget
				},
				{
					model: held.worker, judges, reader: this.reader, signal,
					onStage: (event) => this.follow(turn, event),
					onWriting: (call, reply, reasoning) => this.write(turn, call, { reply, reasoning }),
					onText: (shown) => (turn.answer = shown)
				},
				settings
			);
			// The reader left while it was being written, so it is not remembered.
			if (!this.turns.includes(turn)) return true;
			this.show(turn, held, result);
			if (turn.record.trace) {
				turn.record.trace.queued_ms = Math.round(queued - started);
				turn.record.trace.helpers_ms = Math.round(ready - queued);
				turn.record.trace.hidden_ms = hiddenFor();
			}
			const further = result.kind === 'question' && (result.weak || turn.outcome === 'nothing_found')
				&& canLookFurther(question, result.window, settings);
			turn.widerDays = further ? settings.max_window_days : null;
			turn.record.total_ms = Math.round(performance.now() - started);
			turn.stopped = signal.aborted;
			// A question stopped before its answer is not one a follow-up points back to.
			if (result.trace.outcome !== 'stopped') {
				this.previous = rememberTurn(question, result, this.previous, this.settings);
			}
			turn.phase = 'done';
			this.record('curious-chat.answer.completed', $state.snapshot(turn.record));
			// Checked, then suggested, after the answer is shown, so the reader never waits; chat states no news.
			if (result.prompt !== null && result.kind !== 'chat') {
				this.finishing = this.score(turn, held, result, judges, budget, signal)
					.then(() => this.suggest(turn, held, result, judges, budget, signal));
			}
		} catch (error) {
			turn.record.error = reasonOf(error);
			turn.record.model = held.model;
			turn.modelFailed = error instanceof ModelRunError;
			turn.phase = 'failed';
			this.record('curious-chat.answer.failed', $state.snapshot(turn.record));
		} finally {
			// Stops watching the page on every way out; a second call changes nothing.
			hiddenFor();
			turn.settle();
			this.busy = false;
		}
		return true;
	}

	/** Each stage's finding, as it lands: written to the console, and shown as a step. */
	private follow(turn: ShownTurn, event: StageEvent): void {
		if (event.stage === 'query') {
			turn.plan = event.query;
			turn.end('plan');
			turn.begin('search');
			this.record('curious-chat.query.rewritten', event.query);
		} else if (event.stage === 'retrieve') {
			turn.end('plan');
			turn.begin('search');
			turn.end('search');
			turn.begin('rank');
			turn.found = event.candidates;
			turn.window = event.window;
			turn.background = event.background;
			turn.newestDay = event.newest_day;
		} else if (event.stage === 'rerank') {
			turn.sources = event.stories.map(({ date, item_id, title, source_name, source_id }) =>
				({ date, item_id, title, source_name, source_id }));
			turn.ranking = event.ranking;
			turn.end('rank');
			this.record('curious-chat.stories.reranked', { candidates: event.candidates });
		} else {
			turn.sent = event.messages;
			turn.begin('read');
		}
	}

	private write(turn: ShownTurn, call: ModelCall, writing: Writing): void {
		if (call === 'query') {
			turn.planning = writing;
			return;
		}
		turn.writing = writing;
		turn.end('read');
		if (writing.reasoning && !writing.reply) turn.begin('think');
		else turn.end('think');
		if (writing.reply) turn.begin('write');
	}

	private show(turn: ShownTurn, held: HeldModel, result: ChatTurnResult): void {
		turn.record = recordTurn(turn.record.question, result);
		turn.count = result.count?.count ?? null;
		turn.record.model = result.prompt === null ? null : held.model;
		turn.cutOff = result.cut_off;
		turn.window = result.window;
		turn.sources = result.stories.map(({ date, item_id, title, source_name, source_id }) =>
			({ date, item_id, title, source_name, source_id }));
		turn.outcome = result.trace.outcome;
		turn.answer = result.shown;
	}

	/** The questions the reader might ask next, offered under the answer once the model has them. */
	private async suggest(
		turn: ShownTurn, held: HeldModel, result: ChatTurnResult, judges: Judges | null, budget: AnswerBudget,
		signal: AbortSignal
	): Promise<void> {
		if (signal.aborted || !offersFollowUps(result, this.settings)) return;
		turn.suggesting = true;
		try {
			// Without a verifier, or when the check failed, there are no verdicts to build on.
			const sentences = turn.record.trace?.sentences ?? [];
			const stage = await suggestQuestions(
				{
					question: turn.record.question, result,
					checks: judges && sentences.length > 0 ? sentences : null, charsMax: budget.story_chars
				},
				{ model: held.worker, judges, signal },
				this.settings
			);
			if (!stage) return;
			turn.followUps = stage.questions;
			if (turn.record.trace) turn.record.trace.follow_ups = stage;
			this.record('curious-chat.questions.suggested', stage);
		} catch (error) {
			// An answer with no next question is still an answer.
			console.warn('[chat] no next question could be suggested', error);
		} finally {
			turn.suggesting = false;
		}
	}

	/** The answer's check and measures, shown and written into its record when they land. */
	private async score(
		turn: ShownTurn, held: HeldModel, result: ChatTurnResult, judges: Judges | null, budget: AnswerBudget,
		signal: AbortSignal
	): Promise<void> {
		const started = performance.now();
		turn.checking = judges !== null;
		if (judges) turn.begin('check');
		try {
			const { checked, metrics } = await measureTurn(
				{ question: turn.record.question, shown: result.shown, stories: result.stories },
				{
					model: held.worker, embed: (text) => embedQuery(text), judges, settings: this.settings,
					charsMax: budget.story_chars, signal,
					onChecked: ({ sentences }) => {
						turn.checking = false;
						turn.end('check');
						// Without a verifier every claim reads unconfirmed, which is no check to show.
						if (!judges) return;
						turn.checks = sentences;
						if (turn.record.trace) turn.record.trace.check_ms = Math.round(performance.now() - started);
					}
				}
			);
			turn.record.flags = checked.flags;
			if (turn.record.trace) {
				turn.record.trace.sentences = checked.sentences;
				turn.record.trace.metrics = metrics;
				turn.record.trace.stage_ms.score = Math.round(performance.now() - started);
			}
			this.record('curious-chat.answer.verified', { outcome: result.trace.outcome, sentences: checked.sentences });
			this.record('curious-chat.turn.scored', metrics);
		} catch (error) {
			// A turn that cannot be checked is still answered.
			console.warn('[chat] the answer could not be checked', error);
		} finally {
			turn.checking = false;
		}
	}

	rate(turn: ShownTurn, thumb: Feedback['thumb'], reason: Feedback['reason']): void {
		turn.record.feedback = { thumb, reason };
		this.record('curious-chat.feedback.recorded', $state.snapshot(turn.record));
	}
}
