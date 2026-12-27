/** What has this visit asked, and how was each question answered? */
import { embedQuery } from '$lib/assist/loader';
import type { CheckedSentence } from '../../../../packages/curious-chat/src/check-answer';
import type { BrowserChatSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { ExportedTurn } from '../../../../packages/curious-chat/src/declare-chat-export';
import { gatherStories, type DigestReader } from '../../../../packages/curious-chat/src/gather-stories';
import {
	recordTurn,
	rememberTurn,
	type RememberedTurn
} from '../../../../packages/curious-chat/src/record-chat-turn';
import { outputLimit, recallFromMemory, runChatTurn } from '../../../../packages/curious-chat/src/run-chat-turn';
import { reasonOf, type ChatRecorder, type HeldModel } from './hold-chat-model.svelte';

export interface SourceStory {
	date: string;
	item_id: string;
	title: string;
	source_name: string;
	source_id: string;
}
type Feedback = NonNullable<ExportedTurn['feedback']>;

export class ShownTurn {
	record = $state() as ExportedTurn;
	/** `waiting` is a question whose model is still loading. */
	phase = $state<'waiting' | 'finding' | 'writing' | 'done' | 'failed'>('waiting');
	/** The stories in citation order: the first is the prompt's [1]. */
	sources = $state.raw<SourceStory[]>([]);
	sentences = $state.raw<CheckedSentence[] | null>(null);
	/** True when code wrote the answer, without the model. */
	byCode = $state(false);
	/** True when the reader stopped the answer before the model finished. */
	stopped = $state(false);
	/** True when the model wrote as many tokens as it may, so the answer ends mid-way. */
	cutOff = $state(false);
	streamed = $state('');
	memory = $state.raw<{ text: string; done: boolean; timings: ExportedTurn['timings'] | null; cutOff: boolean } | null>(
		null
	);
	/** The step whose model was asked. */
	writtenBy = $state.raw<LadderStep | null>(null);
	readonly id: number;

	constructor(id: number, question: string) {
		this.id = id;
		this.record = recordTurn(question, null, null);
	}
}

export class Conversation {
	turns = $state.raw<ShownTurn[]>([]);
	busy = $state(false);

	private readonly settings: BrowserChatSettings;
	private readonly reader: DigestReader;
	private readonly record: ChatRecorder;
	private readonly history: RememberedTurn[] = [];
	private writing = new AbortController();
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

	async answer(turn: ShownTurn, held: HeldModel, limit: number): Promise<void> {
		const question = turn.record.question;
		turn.writtenBy = held.step;
		turn.phase = 'finding';
		this.busy = true;
		this.writing = new AbortController();
		const { signal } = this.writing;
		const started = performance.now();
		try {
			const today = new Date().toISOString().slice(0, 10);
			const asked = { earlier: this.history.at(-1) ?? null, today, limit, settings: this.settings };
			const gathered = await gatherStories(question, asked, this.reader);
			turn.record = recordTurn(question, gathered, null);
			turn.sources = gathered.stories.map(({ date, item_id, title, source_name, source_id }) =>
				({ date, item_id, title, source_name, source_id }));
			const selected = $state.snapshot(turn.record);
			this.record('curious-chat.stories.selected',
				{ question, kind: selected.kind, window: selected.window, stories: selected.stories });
			turn.phase = 'writing';
			const result = await runChatTurn(
				{ question, kind: selected.kind, count: gathered.count, stories: gathered.stories, earlier: this.history },
				{
					model: held.worker, embed: (text) => embedQuery(text), settings: this.settings, signal,
					onText: (text) => (turn.streamed = text)
				}
			);
			turn.record = recordTurn(question, gathered, result);
			turn.record.total_ms = Math.round(performance.now() - started);
			turn.byCode = result.prompt === null;
			turn.record.model = turn.byCode ? null : held.model;
			turn.stopped = signal.aborted;
			const maxTokens = outputLimit(held.worker.maxOutputTokens, this.settings, 'answer');
			turn.cutOff = !signal.aborted && (result.timings?.decode_tokens ?? 0) >= maxTokens;
			turn.sentences = result.checked.sentences;
			this.history.push(rememberTurn(question, result));
			turn.phase = 'done';
			this.record('curious-chat.answer.completed', $state.snapshot(turn.record));
		} catch (error) {
			turn.record.error = reasonOf(error);
			turn.record.model = held.model;
			turn.phase = 'failed';
			this.record('curious-chat.answer.failed', $state.snapshot(turn.record));
		} finally {
			this.busy = false;
		}
	}

	/** The model's own memory, asked only when the reader asks for it and kept apart from the cited answer. */
	async recall(turn: ShownTurn, held: HeldModel): Promise<void> {
		this.busy = true;
		this.writing = new AbortController();
		const { signal } = this.writing;
		turn.memory = { text: '', done: false, timings: null, cutOff: false };
		try {
			const reply = await recallFromMemory(turn.record.question, {
				model: held.worker, settings: this.settings, signal,
				onText: (text) => (turn.memory = { text, done: false, timings: null, cutOff: false })
			});
			turn.record.memory_answer = reply.answer;
			const maxTokens = outputLimit(held.worker.maxOutputTokens, this.settings, 'memory');
			const cutOff = !signal.aborted && (reply.timings.decode_tokens ?? 0) >= maxTokens;
			turn.memory = { text: reply.answer, done: true, timings: reply.timings, cutOff };
		} catch (error) {
			turn.memory = { text: `The model could not answer: ${reasonOf(error)}`, done: true, timings: null, cutOff: false };
		} finally {
			this.busy = false;
		}
	}

	rate(turn: ShownTurn, thumb: Feedback['thumb'], reason: Feedback['reason']): void {
		turn.record.feedback = { thumb, reason };
		this.record('curious-chat.feedback.recorded', $state.snapshot(turn.record));
	}
}
