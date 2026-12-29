/** What has this visit asked, and how was each question answered? */
import { embedQuery } from '$lib/assist/loader';
import type { CheckedSentence } from '../../../../packages/curious-chat/src/check-answer';
import { quoteEvidence } from '../../../../packages/curious-chat/src/decide-outcome';
import type { BrowserChatSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
import type { Evidence, Outcome } from '../../../../packages/curious-chat/src/declare-turn-trace';
import type { DigestReader } from '../../../../packages/curious-chat/src/gather-stories';
import { listFinishedSteps } from '../../../../packages/curious-chat/src/list-finished-steps';
import { measureTurn } from '../../../../packages/curious-chat/src/measure-turn';
import { canLookFurther } from '../../../../packages/curious-chat/src/parse-time-window';
import {
	recordTurn,
	rememberTurn,
	type RememberedTurn
} from '../../../../packages/curious-chat/src/record-chat-turn';
import {
	outputLimit,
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

/** `waiting` is a question whose model is still loading; the rest name the stage under way. */
export type TurnPhase =
	| 'waiting' | 'measuring' | 'helpers' | 'query' | 'searching' | 'ranking' | 'writing' | 'checking' | 'done'
	| 'failed';

export interface TurnSize {
	/** Stories one answer reads. */
	limit: number;
	/** Evidence sentences one answer reads. */
	sentences: number;
	/** True on a phone or tablet, which takes the smaller verifier. */
	mobile: boolean;
	/** True to search as far back as the chat reaches, not only the default window. */
	furthest: boolean;
}

export class ShownTurn {
	record = $state() as ExportedTurn;
	phase = $state<TurnPhase>('waiting');
	/** The stories the model reads, in citation order: the first is the prompt's [1]. */
	sources = $state.raw<SourceStory[]>([]);
	/** The model's search query, when one was used. */
	rewrite = $state<string | null>(null);
	/** Candidate stories retrieval found. */
	found = $state<number | null>(null);
	/** Words of the draft so far. */
	words = $state(0);
	/** Stories kept for the model to read, once ranked. */
	kept = $state(0);
	/** Words of the finished draft; null until the model stops writing. */
	drafted = $state<number | null>(null);
	/** The draft as written so far, shown greyed until checked; empty when nothing could check it. */
	draft = $state('');
	/** True while what the check removed from the draft fades away. */
	settling = $state(false);
	outcome = $state<Outcome | null>(null);
	/** Every sentence the model wrote, checked; only the supported claims are shown. */
	sentences = $state.raw<CheckedSentence[]>([]);
	/** The closest sentences, quoted when no written claim passed. */
	quotes = $state.raw<Evidence[]>([]);
	/** The headline count code wrote the answer from; null when a model answered. */
	count = $state<number | null>(null);
	/** True when the reader stopped the answer before the model finished. */
	stopped = $state(false);
	/** How far back asking again would search, in days; null when that could find nothing more. */
	widerDays = $state<number | null>(null);
	/** When the question was asked, for the elapsed time. */
	readonly openedAt = performance.now();
	/** True when the model wrote as many tokens as it may, so the answer ends mid-way. */
	cutOff = $state(false);
	/** The step whose model was asked. */
	writtenBy = $state.raw<LadderStep | null>(null);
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
	/** The last answer's measures, which the model takes before it is asked anything else. */
	private scoring: Promise<void> = Promise.resolve();
	private asked = 0;

	constructor(settings: BrowserChatSettings, reader: DigestReader, record: ChatRecorder) {
		this.settings = settings;
		this.reader = reader;
		this.record = record;
	}

	/** Ends the answer being written; the words written until then are still checked and cited. */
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
		turn: ShownTurn, held: HeldModel, helpers: HeldChatJudges, { limit, sentences, mobile, furthest }: TurnSize
	): Promise<boolean> {
		const question = turn.record.question;
		turn.writtenBy = held.step;
		turn.phase = 'measuring';
		this.busy = true;
		this.writing = new AbortController();
		const { signal } = this.writing;
		const started = performance.now();
		try {
			await this.scoring;
			turn.phase = 'helpers';
			const judges = await helpers.prepare(mobile, signal);
			if (signal.aborted) return false;
			turn.phase = 'query';
			const settings = furthest
				? { ...this.settings, window_days: this.settings.max_window_days }
				: this.settings;
			const result = await runChatTurn(
				{
					question, earlier: this.previous, today: new Date().toISOString().slice(0, 10), limit, sentences,
					mayRefuse: held.step.may_refuse
				},
				{
					model: held.worker, embed: (text) => embedQuery(text), judges, reader: this.reader, signal,
					onStage: (event) => this.follow(turn, event),
					onText: (text) => {
						turn.words = text.split(/\s+/u).filter(Boolean).length;
						// Only a draft that will be checked is shown.
						if (judges) turn.draft = text;
					}
				},
				settings
			);
			// The reader left while it was being written, so it is not remembered.
			if (!this.turns.includes(turn)) return true;
			this.show(turn, held, result);
			const further = result.kind === 'question' && (turn.outcome === 'related' || turn.outcome === 'nothing_found')
				&& canLookFurther(question, result.window, settings);
			turn.widerDays = further ? settings.max_window_days : null;
			turn.record.total_ms = Math.round(performance.now() - started);
			turn.stopped = signal.aborted;
			this.previous = rememberTurn(question, result, this.previous);
			turn.phase = 'done';
			this.record('curious-chat.answer.completed', $state.snapshot(turn.record));
			// Taken after the answer is shown, so the reader never waits for them.
			if (result.prompt !== null) this.scoring = this.score(turn, held, result, signal);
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

	/** Each stage's finding, as it lands: shown to the reader and written to the console. */
	private follow(turn: ShownTurn, event: StageEvent): void {
		if (event.stage === 'query') {
			turn.rewrite = event.query.rewrite;
			turn.phase = 'searching';
			this.record('curious-chat.query.rewritten', event.query);
		} else if (event.stage === 'retrieve') {
			turn.found = event.candidates;
			turn.phase = 'ranking';
		} else if (event.stage === 'rerank') {
			turn.sources = event.stories.map(({ date, item_id, title, source_name, source_id }) =>
				({ date, item_id, title, source_name, source_id }));
			turn.kept = event.stories.length;
			turn.phase = 'writing';
			this.record('curious-chat.stories.reranked', { candidates: event.candidates });
		} else if (event.stage === 'reason') {
			this.record('curious-chat.evidence.selected', { evidence: event.evidence });
		} else if (event.stage === 'draft') {
			turn.drafted = turn.words;
			turn.phase = 'checking';
		} else {
			this.record('curious-chat.answer.verified', { outcome: event.outcome, sentences: event.sentences });
		}
	}

	private show(turn: ShownTurn, held: HeldModel, result: ChatTurnResult): void {
		turn.record = recordTurn(turn.record.question, result);
		turn.count = result.count?.count ?? null;
		turn.record.model = result.prompt === null ? null : held.model;
		const maxTokens = outputLimit(held.worker.maxOutputTokens, this.settings);
		turn.cutOff = !this.writing.signal.aborted && (result.timings?.decode_tokens ?? 0) >= maxTokens;
		turn.sources = result.stories.map(({ date, item_id, title, source_name, source_id }) =>
			({ date, item_id, title, source_name, source_id }));
		turn.outcome = result.trace.outcome;
		turn.sentences = result.checked.sentences;
		turn.quotes = turn.outcome === 'related' ? quoteEvidence(result.trace.evidence, this.settings.quotes_max) : [];
		turn.settling = turn.outcome === 'answered' && turn.draft !== '';
	}

	/** The turn's RAGAS measures, written into its record when they land. */
	private async score(turn: ShownTurn, held: HeldModel, result: ChatTurnResult, signal: AbortSignal): Promise<void> {
		const started = performance.now();
		try {
			const metrics = await measureTurn(
				{ question: result.trace.query?.original ?? turn.record.question, sentences: result.checked.sentences,
					stories: result.stories.length, verified: result.trace.helpers.verifier !== null },
				{ model: held.worker, embed: (text) => embedQuery(text), settings: this.settings, signal }
			);
			if (turn.record.trace) {
				turn.record.trace.metrics = metrics;
				turn.record.trace.stage_ms.score = Math.round(performance.now() - started);
			}
			this.record('curious-chat.turn.scored', metrics);
		} catch (error) {
			// A turn that cannot be scored is still answered.
			console.warn('[chat] the answer could not be scored', error);
		}
	}

	rate(turn: ShownTurn, thumb: Feedback['thumb'], reason: Feedback['reason']): void {
		turn.record.feedback = { thumb, reason };
		this.record('curious-chat.feedback.recorded', $state.snapshot(turn.record));
	}
}
