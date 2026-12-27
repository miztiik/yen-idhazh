/** The local digest listening page, wired to the browser-only reading player. */
import '../../styles/app.css';
import './style.css';
import { bindMediaControls } from '$lib/speech/bind-media-controls';
import { connectVoiceWorker } from '$lib/speech/connect-voice-worker';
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
const voiceLabel = element<HTMLElement>('voice-label');
const voiceLicense = element<HTMLElement>('voice-license');
const voiceChoice = element<HTMLSelectElement>('voice-choice');
const voiceStatus = element<HTMLElement>('voice-status');
const stopButton = element<HTMLButtonElement>('stop-voice');
const clearButton = element<HTMLButtonElement>('clear-voice');

const CHOICE_KEY = 'idhazh-voice';

let reader: StoryReader | null = null;
let stories: SpeechDigestItem[] = [];

function setVoiceStatus(message: string, state: string): void {
	voiceStatus.textContent = message;
	voiceStatus.dataset.state = state;
}

function voiceName(id: string): string {
	return config?.voices.find((voice) => voice.id === id)?.label ?? id;
}

function downloadMessage(state: ReadingState): string | null {
	const { download } = state;
	if (!download || (download.voice !== state.voice && download.voice !== state.choice)) return null;
	const size = download.total > 0 ? ` (${Math.round(download.total / 1e6)} MB, first time only)` : '';
	const percent = download.total > 0 ? ` ${Math.round((download.received / download.total) * 100)}%` : '';
	return `Getting ${voiceName(download.voice)}${size}${percent}`;
}

const ERRORS = {
	download: "The voice didn't download. Press Listen to try again.",
	offline: "You're offline. Connect once to get the voice.",
	speech: 'Reading stopped. Press Listen to try again.'
} as const;

function showReading(state: ReadingState): void {
	for (const [index, button] of list.querySelectorAll<HTMLButtonElement>('[data-story-listen]').entries()) {
		const active = state.story === index && state.wantsPlay;
		button.textContent = active ? 'Stop' : 'Listen';
		button.setAttribute('aria-pressed', String(active));
		const row = button.closest<HTMLElement>('[data-story-row]');
		if (row !== null) row.dataset.playing = String(active);
	}
	stopButton.hidden = state.story === null;
	voiceLabel.textContent = voiceName(state.voice);
	const downloading = downloadMessage(state);
	if (state.error !== null) setVoiceStatus(ERRORS[state.error], 'error');
	else if (state.unavailable !== null) {
		setVoiceStatus(`Couldn't get ${voiceName(state.unavailable)}. Still reading with ${voiceName(state.voice)}.`, 'error');
	} else if (downloading !== null) setVoiceStatus(downloading, 'loading');
	else if (state.status === 'ended') setVoiceStatus("That's every story on this page.", 'idle');
	else if (state.story !== null) {
		const title = stories[state.story]?.title ?? '';
		const where = `sentence ${state.sentence + 1} of ${state.sentences.length}`;
		const verb = state.status === 'playing' ? 'Reading' : state.status === 'paused' ? 'Paused' : 'Preparing';
		setVoiceStatus(`${verb}: ${title} (${where})`, state.status === 'playing' ? 'speaking' : 'loading');
		if (state.status === 'playing') void refreshCacheStatus();
	}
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
	stories = digest.items;
	const fragment = document.createDocumentFragment();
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
			if (reader === null) return;
			if (button.getAttribute('aria-pressed') === 'true') reader.stop();
			else void reader.play(index);
		});
		fragment.append(node);
	}
	list.replaceChildren(fragment);
	reader?.load(
		digest.items.map((item) => ({
			id: item.item_id,
			title: item.title,
			byline: item.source_name ?? undefined,
			texts: [item.title, item.summary]
		}))
	);
	emptyState.textContent = digest.items.length === 0
		? 'The selected digest has no readable stories.'
		: '';
	emptyState.hidden = digest.items.length !== 0;
	search.disabled = digest.items.length === 0;
	storyCount.textContent = `${digest.items.length} ${digest.items.length === 1 ? 'story' : 'stories'}`;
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

stopButton.addEventListener('click', () => reader?.stop());

clearButton.addEventListener('click', () => {
	if (reader === null || config === null) return;
	reader.stop();
	void caches.delete(config.cache_name).then(() => {
		clearButton.hidden = true;
		setVoiceStatus('Cached voice cleared. Reload the page to download it again.', 'ready');
	});
});

dateInput.value = new Date().toISOString().slice(0, 10);

if (config === null || !config.enabled) {
	voiceLabel.textContent = 'Browser voice disabled';
	voiceLicense.textContent = '';
	voiceChoice.disabled = true;
	setVoiceStatus('Enable the browser speech config to use this page.', 'error');
	clearButton.hidden = true;
} else {
	voiceLicense.textContent = config.license;
	voiceChoice.append(
		new Option(`Mix - a new voice every ${config.mix.min_stories}-${config.mix.max_stories} stories`, 'mix'),
		...config.voices.map((voice) => new Option(`${voice.label} - ${voice.hint}`, voice.id))
	);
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
	let picked = false;
	reader.subscribe((state) => {
		voiceChoice.value = state.choice;
		if (!picked) return;
		try {
			localStorage.setItem(CHOICE_KEY, state.choice);
		} catch {
			// Not remembered; the choice still applies to this visit.
		}
	});
	voiceChoice.addEventListener('change', () => {
		picked = true;
		reader?.chooseVoice(voiceChoice.value);
	});
	bindMediaControls(reader, document.title);
	setVoiceStatus('Press Listen on any story. The first time downloads the voice.', 'idle');
	void refreshCacheStatus();
	reader.subscribe(showReading);
	window.addEventListener('pagehide', () => reader?.destroy());
}
