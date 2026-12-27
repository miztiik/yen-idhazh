/** The local digest listening page, wired to the browser-only reading player. */
import '../../styles/app.css';
import './style.css';
import { mount } from 'svelte';
import ListenDock from '$lib/components/ListenDock.svelte';
import { bindMediaControls } from '$lib/speech/bind-media-controls';
import { connectVoiceWorker } from '$lib/speech/connect-voice-worker';
import { readAlong, type PageText, type ReadAlong } from '$lib/speech/read-along';
import { createStoryReader, type ReadingState, type StoryReader } from '$lib/speech/read-stories-aloud';
import {
	digestUrl,
	readSpeechDigest,
	type SpeechDigest,
	type SpeechDigestItem
} from './digest';

const config = __BROWSER_SPEECH__;

function element<T extends HTMLElement>(id: string): T {
	const found = document.getElementById(id);
	if (found === null) throw new Error(`The speech lab is missing #${id}.`);
	return found as T;
}

const fileInput = element<HTMLInputElement>('digest-file');
const dateInput = element<HTMLInputElement>('digest-date');
const dateForm = element<HTMLFormElement>('digest-date-form');
const sourceStatus = element<HTMLElement>('digest-status');
const list = element<HTMLOListElement>('story-list');
const emptyState = element<HTMLElement>('empty-state');
const template = element<HTMLTemplateElement>('story-template');
const search = element<HTMLInputElement>('story-search');
const storyCount = element<HTMLElement>('story-count');
const listenAll = element<HTMLButtonElement>('listen-all');
const listenNote = element<HTMLElement>('listen-note');
const clearButton = element<HTMLButtonElement>('clear-voice');

const CHOICE_KEY = 'idhazh-voice';

let reader: StoryReader | null = null;
let follower: ReadAlong | null = null;
let stories: SpeechDigestItem[] = [];
let buttons: HTMLButtonElement[] = [];
let reading: ReadingState | null = null;

// The story texts in the order the reader is given them.
const TEXTS = ['[data-story-title]', '[data-story-summary]'] as const;
const pageText: PageText = {
	textFor: (story, part) =>
		buttons[story]?.closest('[data-story-row]')?.querySelector<HTMLElement>(TEXTS[part]!) ?? null,
	whereIs(element) {
		const text = element.closest<HTMLElement>(TEXTS.join());
		const row = text?.closest<HTMLElement>('[data-story-row]');
		return text && row ? { story: Number(row.dataset.storyIndex), part: text.matches(TEXTS[0]) ? 0 : 1 } : null;
	}
};

const LABELS = { idle: 'Listen', playing: 'Pause', paused: 'Resume' } as const;

function paintStory(index: number, current: boolean, action: keyof typeof LABELS): void {
	const button = buttons[index];
	if (!button) return;
	button.querySelector('[data-listen-label]')!.textContent = LABELS[action];
	button.dataset.state = action;
	button.closest<HTMLElement>('[data-story-row]')!.dataset.current = String(current);
}

const countStories = (count: number) => `${count} ${count === 1 ? 'story' : 'stories'}`;
const listenAllLabel = () => (stories.length ? `Listen to ${countStories(stories.length)}` : 'Listen to all stories');

function showReading(state: ReadingState): void {
	if (reading?.story != null && reading.story !== state.story) paintStory(reading.story, false, 'idle');
	if (state.story !== null) {
		// A failed story offers Listen again, which retries it.
		paintStory(state.story, true, state.status === 'error' ? 'idle' : state.wantsPlay ? 'playing' : 'paused');
	}
	reading = state;
	listenAll.textContent = state.story === null ? listenAllLabel() : state.wantsPlay ? 'Pause' : 'Resume';
	if (state.status === 'playing') void refreshCacheStatus();
}

async function refreshCacheStatus(): Promise<void> {
	if (config === null) return;
	clearButton.hidden = !('caches' in window && (await caches.has(config.cache_name)));
}

function reportDigestError(error: unknown): void {
	const message = error instanceof Error ? error.message : String(error);
	sourceStatus.textContent = message;
	sourceStatus.dataset.state = 'error';
}

function renderDigest(digest: SpeechDigest, label: string): void {
	reader?.stop();
	stories = digest.items;
	buttons = [];
	const rows: HTMLElement[] = [];
	for (const [index, item] of digest.items.entries()) {
		const node = template.content.firstElementChild?.cloneNode(true);
		if (!(node instanceof HTMLElement)) throw new Error('The story template is empty.');
		const title = node.querySelector<HTMLElement>('[data-story-title]');
		const summary = node.querySelector<HTMLElement>('[data-story-summary]');
		const source = node.querySelector<HTMLElement>('[data-story-source]');
		const sourceLink = node.querySelector<HTMLAnchorElement>('[data-story-link]');
		const button = node.querySelector<HTMLButtonElement>('[data-story-listen]');
		if (title === null || summary === null || source === null || sourceLink === null || button === null) {
			throw new Error('The story template is incomplete.');
		}
		node.dataset.storyRow = item.item_id;
		node.dataset.storyIndex = String(index);
		node.dataset.search = `${item.title} ${item.summary} ${item.source_name ?? ''}`.toLocaleLowerCase();
		title.textContent = item.title;
		summary.textContent = item.summary;
		source.textContent = item.source_name ?? 'Source unavailable';
		if (item.source_url === null) {
			sourceLink.hidden = true;
		} else {
			sourceLink.href = item.source_url;
		}
		button.addEventListener('click', () => {
			follower?.back();
			if (reading?.story === index) reader?.toggle();
			else reader?.play(index);
		});
		buttons.push(button);
		rows.push(node);
	}
	list.replaceChildren(...rows);
	reader?.load(
		digest.items.map((item, index) => ({
			id: item.item_id,
			title: item.title,
			byline: item.source_name ?? undefined,
			texts: [item.title, item.summary],
			available: () => !rows[index]!.hidden
		}))
	);
	listenAll.disabled = reader === null || digest.items.length === 0;
	listenAll.textContent = listenAllLabel();
	emptyState.textContent = digest.items.length === 0
		? 'The selected digest has no readable stories.'
		: '';
	emptyState.hidden = digest.items.length !== 0;
	search.disabled = digest.items.length === 0;
	storyCount.textContent = countStories(digest.items.length);
	sourceStatus.textContent = digest.date === null ? label : `${label} - ${digest.date} UTC`;
	sourceStatus.dataset.state = 'ready';
	search.value = '';
}

function applySearch(): void {
	const needle = search.value.trim().toLocaleLowerCase();
	let shown = 0;
	for (const row of list.querySelectorAll<HTMLElement>('[data-story-row]')) {
		const matches = needle === '' || (row.dataset.search ?? '').includes(needle);
		row.hidden = !matches;
		if (matches) shown += 1;
	}
	storyCount.textContent = needle === ''
		? `${shown} ${shown === 1 ? 'story' : 'stories'}`
		: `${shown} of ${stories.length} stories`;
	emptyState.hidden = shown !== 0;
	if (shown === 0 && stories.length > 0) {
		emptyState.textContent = needle === ''
			? 'No stories are available.'
			: `No stories match "${search.value.trim()}".`;
	}
}

async function loadText(text: string, label: string, expectedDate?: string): Promise<void> {
	sourceStatus.textContent = `Reading ${label}...`;
	sourceStatus.dataset.state = 'loading';
	try {
		renderDigest(readSpeechDigest(text, expectedDate), label);
	} catch (error) {
		reportDigestError(error);
	}
}

fileInput.addEventListener('change', () => {
	const file = fileInput.files?.[0];
	if (file === undefined) return;
	void file.text().then(
		(text) => loadText(text, file.name),
		(error) => reportDigestError(error)
	);
});

dateForm.addEventListener('submit', (event) => {
	event.preventDefault();
	const date = dateInput.value;
	const url = config === null ? null : digestUrl(config.digest_base_url, date);
	if (url === null) {
		reportDigestError(new Error('Choose a valid UTC date.'));
		return;
	}
	sourceStatus.textContent = `Reading ${date}...`;
	sourceStatus.dataset.state = 'loading';
	void fetch(url, { cache: 'no-store' })
		.then(async (response) => {
			if (!response.ok) {
				throw new Error(
					response.status === 404 || response.status === 410
						? `No local digest exists for ${date} UTC.`
						: `The local digest request failed with HTTP ${response.status}.`
				);
			}
			await loadText(await response.text(), 'Local digest', date);
		})
		.catch(reportDigestError);
});

search.addEventListener('input', applySearch);

listenAll.addEventListener('click', () => {
	if (reader === null) return;
	follower?.back();
	if (reading?.story != null) reader.toggle();
	else {
		const first = reader.stories().findIndex((story) => story.available?.() !== false);
		if (first >= 0) reader.play(first);
	}
});

clearButton.addEventListener('click', () => {
	if (reader === null || config === null) return;
	reader.stop();
	void caches.delete(config.cache_name).then(() => {
		clearButton.hidden = true;
		listenNote.textContent = 'Cached voices cleared. Reload the page to download them again.';
	});
});

dateInput.value = new Date().toISOString().slice(0, 10);

if (config === null || !config.enabled) {
	listenNote.textContent = 'Enable the browser speech config to use this page.';
} else {
	let remembered: string | null = null;
	try {
		remembered = localStorage.getItem(CHOICE_KEY);
	} catch {
		// Private windows may refuse storage; the default voice still works.
	}
	reader = createStoryReader({
		config,
		connect: connectVoiceWorker(config),
		audio: new Audio(),
		choice: remembered ?? undefined,
		saveData: () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true
	});
	let saved: string | null = null;
	reader.subscribe((state) => {
		if (saved !== null && state.choice !== saved) {
			try {
				localStorage.setItem(CHOICE_KEY, state.choice);
			} catch {
				// Not remembered; the choice still applies to this visit.
			}
		}
		saved = state.choice;
	});
	bindMediaControls(reader, document.title);
	void refreshCacheStatus();
	reader.subscribe(showReading);
	follower = readAlong(reader, pageText, config.follow_band);
	mount(ListenDock, { target: document.body, props: { reader, config, readAlong: follower } });
	window.addEventListener('pagehide', () => {
		follower?.destroy();
		reader?.destroy();
	});
}
