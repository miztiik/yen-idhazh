/** What has this visit asked, and how was each question answered? */
import { embedQuery } from '$lib/assist/loader';
import type { AnswerBudget, BrowserChatSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
import type { Outcome } from '../../../../packages/curious-chat/src/declare-turn-trace';
import type { DigestReader } from '../../../../packages/curious-chat/src/gather-stories';
import { listFinishedSteps } from '../../../../packages/curious-chat/src/list-finished-steps';
import type { Judges } from '../../../../packages/curious-chat/src/load-helper-models';
import { measureTurn } from '../../../../packages/curious-chat/src/measure-turn';
import { canLookFurther } from '../../../../packages/curious-chat/src/parse-time-window';
import {
	recordTurn,
	rememberTurn,
	type RememberedTurn
} from '../../../../packages/curious-chat/src/record-chat-turn';
import {
	runChatTurn,
	type ChatTurnResult,
	type StageEvent
} from '../../../../packages/curious-chat/src/run-chat-turn';
import type { HeldChatJudges } from './hold-chat-judges.svelte';
import { reasonOf, type ChatRecorder, type HeldModel } from './hold-chat-model.svelte';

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

export class ShownTurn {
	record = $state() as ExportedTurn;
	phase = $state<TurnPhase>('answering');
	/** The stories the model reads, in prompt order: the first is [1]. */
	sources = $state.raw<SourceStory[]>([]);
	/** The model's search query, when one was used. */
	rewrite = $state<string | null>(null);
	/** Candidate stories retrieval found. */
	found = $state<number | null>(null);
	/** Stories kept for the model to read, once ranked. */
	kept = $state(0);
	/** Words of the finished answer; null until the model stops writing. */
	drafted = $state<number | null>(null);
	/** The answer as the reader sees it, growing as it is written. */
	answer = $state('');
	outcome = $state<Outcome | null>(null);
	/** The headline count code wrote the answer from; null when a model answered. */
	count = $state<number | null>(null);
	/** True when the reader stopped the answer before the model finished. */
	stopped = $state(false);
	/** How far back asking again would search, in days; null when that could find nothing more. */
	widerDays = $state<number | null>(null);
	/** When the question was asked, to say when it is taking long. */
	readonly openedAt = performance.now();
	/** True when the model wrote as many tokens as it may, so the answer ends mid-way. */
	cutOff = $state(false);
	/** The step whose model was asked. */
	writtenBy = $state.raw<LadderStep | null>(null);
	/** The newest published day, read because today has nothing yet. */
	newestDay = $state<string | null>(null);
	readonly id: number;

	constructor(id: number, question: string) {
		this.id = id;
		this.record = recordTurn(question, null);
	}

	/** The finished stages, shown while answering and kept, folded, afterwards. */
	get steps(): string[] {
		return listFinishedSteps(this);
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
	/** The last answer's check, which the model takes before it is asked anything else. */
	private scoring: Promise<void> = Promise.resolve();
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
	open(question: string): ShownTurn {
		const turn = new ShownTurn(this.asked++, question);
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
		try {
			await this.scoring;
			const judges = await helpers.prepare(signal);
			if (signal.aborted) return false;
			const settings = furthest
				? { ...this.settings, window_days: this.settings.max_window_days }
				: this.settings;
			const result = await runChatTurn(
				{ question, earlier: this.previous, today: new Date().toISOString().slice(0, 10), budget },
				{
					model: held.worker, judges, reader: this.reader, signal,
					onStage: (event) => this.follow(turn, event),
					onText: (shown) => (turn.answer = shown)
				},
				settings
			);
			// The reader left while it was being written, so it is not remembered.
			if (!this.turns.includes(turn)) return true;
			this.show(turn, held, result);
			const further = result.kind === 'question' && (result.weak || turn.outcome === 'nothing_found')
				&& canLookFurther(question, result.window, settings);
			turn.widerDays = further ? settings.max_window_days : null;
			turn.record.total_ms = Math.round(performance.now() - started);
			turn.stopped = signal.aborted;
			this.previous = rememberTurn(question, result, this.previous);
			turn.phase = 'done';
			this.record('curious-chat.answer.completed', $state.snapshot(turn.record));
			// Checked after the answer is shown, so the reader never waits for it; chat states no news to check.
			if (result.prompt !== null && result.kind !== 'chat') {
				this.scoring = this.score(turn, held, result, judges, budget, signal);
			}
		} catch (error) {
			turn.record.error = reasonOf(error);
			turn.record.model = held.model;
			turn.phase = 'failed';
			this.record('curious-chat.answer.failed', $state.snapshot(turn.record));
		} finally {
			this.busy = false;
		}
		return true;
	}

	/** Each stage's finding, as it lands: written to the console, and the stories the answer will cite. */
	private follow(turn: ShownTurn, event: StageEvent): void {
		if (event.stage === 'query') {
			turn.rewrite = event.query.rewrite;
			this.record('curious-chat.query.rewritten', event.query);
		} else if (event.stage === 'retrieve') {
			turn.found = event.candidates;
			turn.newestDay = event.newest_day;
		} else {
			turn.sources = event.stories.map(({ date, item_id, title, source_name, source_id }) =>
				({ date, item_id, title, source_name, source_id }));
			turn.kept = event.stories.length;
			this.record('curious-chat.stories.reranked', { candidates: event.candidates });
		}
	}

	private show(turn: ShownTurn, held: HeldModel, result: ChatTurnResult): void {
		turn.record = recordTurn(turn.record.question, result);
		turn.count = result.count?.count ?? null;
		turn.record.model = result.prompt === null ? null : held.model;
		turn.cutOff = result.cut_off;
		turn.sources = result.stories.map(({ date, item_id, title, source_name, source_id }) =>
			({ date, item_id, title, source_name, source_id }));
		turn.outcome = result.trace.outcome;
		turn.answer = result.shown;
		turn.drafted = result.prompt === null ? null : result.shown.split(/\s+/u).filter(Boolean).length;
	}

	/** The answer's check and measures, written into its record when they land. */
	private async score(
		turn: ShownTurn, held: HeldModel, result: ChatTurnResult, judges: Judges | null, budget: AnswerBudget,
		signal: AbortSignal
	): Promise<void> {
		const started = performance.now();
		try {
			const { checked, metrics } = await measureTurn(
				{ question: turn.record.question, shown: result.shown, stories: result.stories },
				{
					model: held.worker, embed: (text) => embedQuery(text), judges, settings: this.settings,
					charsMax: budget.story_chars, signal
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
		}
	}

	rate(turn: ShownTurn, thumb: Feedback['thumb'], reason: Feedback['reason']): void {
		turn.record.feedback = { thumb, reason };
		this.record('curious-chat.feedback.recorded', $state.snapshot(turn.record));
	}
}
