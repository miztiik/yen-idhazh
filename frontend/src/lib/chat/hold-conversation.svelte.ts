/** What has this visit asked, and how was each question answered? */
import { embedQuery } from '$lib/assist/loader';
import type { CheckedSentence } from '../../../../packages/digest-chat/src/check-answer';
import type { BrowserChatSettings } from '../../../../packages/digest-chat/src/declare-chat-config';
import type { ExportedTurn } from '../../../../packages/digest-chat/src/declare-chat-export';
import { gatherStories, type DigestReader } from '../../../../packages/digest-chat/src/gather-stories';
import {
	recordTurn,
	rememberTurn,
	type RememberedTurn
} from '../../../../packages/digest-chat/src/record-chat-turn';
import { recallFromMemory, runChatTurn, type AnswerModel } from '../../../../packages/digest-chat/src/run-chat-turn';
import { reasonOf, type ChatRecorder } from './hold-chat-model.svelte';

export interface SourceStory {
	date: string;
	item_id: string;
	title: string;
	source_name: string;
}
type Feedback = NonNullable<ExportedTurn['feedback']>;

export class ShownTurn {
	record = $state() as ExportedTurn;
	phase = $state<'finding' | 'writing' | 'done' | 'failed'>('finding');
	/** The stories in citation order: the first is [1]. */
	sources = $state.raw<SourceStory[]>([]);
	sentences = $state.raw<CheckedSentence[] | null>(null);
	/** True when code wrote the answer, without the model. */
	byCode = $state(false);
	/** True when the reader stopped the answer before the model finished. */
	stopped = $state(false);
	streamed = $state('');
	memory = $state.raw<{ text: string; done: boolean } | null>(null);
	readonly id: number;
	readonly writtenBy: string;

	constructor(id: number, question: string, writtenBy: string) {
		this.id = id;
		this.writtenBy = writtenBy;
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

	constructor(settings: BrowserChatSettings, reader: DigestReader, record: ChatRecorder) {
		this.settings = settings;
		this.reader = reader;
		this.record = record;
	}

	/** Ends the answer being written; the words written until then are still checked and cited. */
	stop(): void {
		this.writing.abort();
	}

	async ask(question: string, model: AnswerModel, limit: number, writtenBy: string): Promise<void> {
		const turn = new ShownTurn(this.turns.length, question, writtenBy);
		this.turns = [...this.turns, turn];
		this.busy = true;
		this.writing = new AbortController();
		const { signal } = this.writing;
		try {
			const today = new Date().toISOString().slice(0, 10);
			const asked = { earlier: this.history.at(-1) ?? null, today, limit, settings: this.settings };
			const gathered = await gatherStories(question, asked, this.reader);
			turn.record = recordTurn(question, gathered, null);
			turn.sources = gathered.stories.map(({ date, item_id, title, source_name }) =>
				({ date, item_id, title, source_name }));
			const selected = $state.snapshot(turn.record);
			this.record('digest-chat.stories.selected',
				{ question, kind: selected.kind, window: selected.window, stories: selected.stories });
			turn.phase = 'writing';
			const result = await runChatTurn(
				{ question, kind: selected.kind, count: gathered.count, stories: gathered.stories, earlier: this.history },
				{
					model, embed: (text) => embedQuery(text), settings: this.settings, signal,
					onText: (text) => (turn.streamed += text)
				}
			);
			turn.record = recordTurn(question, gathered, result);
			turn.byCode = result.prompt === null;
			turn.stopped = signal.aborted;
			turn.sentences = result.checked.sentences;
			this.history.push(rememberTurn(question, result));
			turn.phase = 'done';
			this.record('digest-chat.answer.completed', $state.snapshot(turn.record));
		} catch (error) {
			turn.record.error = reasonOf(error);
			turn.phase = 'failed';
			this.record('digest-chat.answer.failed', $state.snapshot(turn.record));
		} finally {
			this.busy = false;
		}
	}

	/** The model's own memory, asked only when the reader asks for it and kept apart from the cited answer. */
	async recall(turn: ShownTurn, model: AnswerModel): Promise<void> {
		this.busy = true;
		this.writing = new AbortController();
		turn.memory = { text: '', done: false };
		try {
			const reply = await recallFromMemory(turn.record.question, {
				model, settings: this.settings, signal: this.writing.signal,
				onText: (text) => (turn.memory = { text: (turn.memory?.text ?? '') + text, done: false })
			});
			turn.record.memory_answer = reply.answer;
			turn.memory = { text: reply.answer, done: true };
		} catch (error) {
			turn.memory = { text: `The model could not answer: ${reasonOf(error)}`, done: true };
		} finally {
			this.busy = false;
		}
	}

	rate(turn: ShownTurn, thumb: Feedback['thumb'], reason: Feedback['reason']): void {
		turn.record.feedback = { thumb, reason };
		this.record('digest-chat.feedback.recorded', $state.snapshot(turn.record));
	}
}
