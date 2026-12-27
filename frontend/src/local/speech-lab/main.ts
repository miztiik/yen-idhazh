/** The local digest listening page, wired to the browser-only speech worker. */
import '../../styles/app.css';
import './style.css';
import { BrowserSpeech, type BrowserSpeechEvent } from '$lib/speech/browser-speech';
import {
	digestUrl,
	readSpeechDigest,
	speechText,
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
const voiceStatus = element<HTMLElement>('voice-status');
const prepareButton = element<HTMLButtonElement>('prepare-voice');
const stopButton = element<HTMLButtonElement>('stop-voice');
const clearButton = element<HTMLButtonElement>('clear-voice');

let speech: BrowserSpeech | null = null;
let stories: SpeechDigestItem[] = [];

function setVoiceStatus(message: string, state: string): void {
	voiceStatus.textContent = message;
	voiceStatus.dataset.state = state;
}

function updateVoiceActions(working: boolean): void {
	prepareButton.disabled = working;
	clearButton.disabled = working;
	prepareButton.textContent = working ? 'Preparing...' : 'Prepare voice';
}

function updateListenButtons(): void {
	for (const button of list.querySelectorAll<HTMLButtonElement>('[data-story-listen]')) {
		const key = button.dataset.storyListen ?? '';
		const active = speech?.active === key;
		button.textContent = active ? 'Stop' : 'Listen';
		button.setAttribute('aria-pressed', String(active));
		const row = button.closest<HTMLElement>('[data-story-row]');
		if (row !== null) row.dataset.playing = String(active);
	}
	stopButton.hidden = speech?.active === null || speech?.active === undefined;
}

function titleFor(key: string): string {
	const title = stories.find((item) => item.item_id === key)?.title ?? 'the selected story';
	return title.replace(/[.!?]+$/, '');
}

function onSpeech(event: BrowserSpeechEvent): void {
	switch (event.kind) {
		case 'download': {
			const { received, total } = event.progress;
			const message = total === null
				? `Downloading voice (${Math.ceil(received / 1024)} KiB)`
				: `Downloading voice (${Math.round(received / total * 100)}%)`;
			setVoiceStatus(message, 'loading');
			updateVoiceActions(true);
			break;
		}
		case 'loading':
			setVoiceStatus(event.cached ? 'Starting the cached voice...' : 'Starting the downloaded voice...', 'loading');
			updateVoiceActions(true);
			break;
		case 'ready':
			setVoiceStatus('Voice ready in this tab.', 'ready');
			updateVoiceActions(false);
			void refreshCacheStatus();
			break;
		case 'queued':
			setVoiceStatus(`Preparing to read ${titleFor(event.key)}.`, 'loading');
			updateListenButtons();
			break;
		case 'speaking':
			setVoiceStatus(`Reading ${titleFor(event.key)}.`, 'speaking');
			updateListenButtons();
			break;
		case 'finished':
			setVoiceStatus(`Finished ${titleFor(event.key)}.`, 'ready');
			updateListenButtons();
			break;
		case 'stopped':
			setVoiceStatus('Stopped.', 'ready');
			updateListenButtons();
			break;
		case 'error':
			setVoiceStatus(event.message, 'error');
			updateVoiceActions(false);
			updateListenButtons();
			break;
	}
}

async function refreshCacheStatus(): Promise<void> {
	if (speech === null) return;
	const cached = await speech.isCached();
	clearButton.hidden = !cached;
}

function reportDigestError(error: unknown): void {
	const message = error instanceof Error ? error.message : String(error);
	sourceStatus.textContent = message;
	sourceStatus.dataset.state = 'error';
}

function renderDigest(digest: SpeechDigest, label: string): void {
	if (speech !== null && speech.active !== null) speech.stop();
	stories = digest.items;
	const fragment = document.createDocumentFragment();
	for (const item of digest.items) {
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
		button.dataset.storyListen = item.item_id;
		button.addEventListener('click', () => {
			if (speech === null) {
				setVoiceStatus('The browser voice is unavailable.', 'error');
				return;
			}
			if (speech.active === item.item_id) {
				speech.stop();
				return;
			}
			void speech.speak(item.item_id, speechText(item)).catch((error) => {
				onSpeech({
					kind: 'error',
					key: item.item_id,
					message: error instanceof Error ? error.message : String(error)
				});
			});
		});
		fragment.append(node);
	}
	list.replaceChildren(fragment);
	emptyState.textContent = digest.items.length === 0
		? 'The selected digest has no readable stories.'
		: '';
	emptyState.hidden = digest.items.length !== 0;
	search.disabled = digest.items.length === 0;
	storyCount.textContent = `${digest.items.length} ${digest.items.length === 1 ? 'story' : 'stories'}`;
	sourceStatus.textContent = digest.date === null ? label : `${label} - ${digest.date} UTC`;
	sourceStatus.dataset.state = 'ready';
	search.value = '';
	updateListenButtons();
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

prepareButton.addEventListener('click', () => {
	if (speech === null) return;
	updateVoiceActions(true);
	void speech.prepare().catch((error) => {
		onSpeech({
			kind: 'error',
			key: null,
			message: error instanceof Error ? error.message : String(error)
		});
	});
});

stopButton.addEventListener('click', () => speech?.stop());

clearButton.addEventListener('click', () => {
	if (speech === null) return;
	updateVoiceActions(true);
	void speech.clearCache().then(
		(cleared) => {
			updateVoiceActions(false);
			clearButton.hidden = true;
			stopButton.hidden = true;
			setVoiceStatus(cleared ? 'Cached voice cleared.' : 'No local voice cache was available.', 'ready');
		},
		(error) => {
			onSpeech({
				kind: 'error',
				key: null,
				message: error instanceof Error ? error.message : String(error)
			});
		}
	);
});

dateInput.value = new Date().toISOString().slice(0, 10);

if (config === null || !config.enabled) {
	voiceLabel.textContent = 'Browser voice disabled';
	voiceLicense.textContent = '';
	setVoiceStatus('Enable the browser speech config to use this page.', 'error');
	prepareButton.disabled = true;
	clearButton.hidden = true;
} else {
	voiceLabel.textContent = config.model_label;
	voiceLicense.textContent = config.license;
	speech = new BrowserSpeech(config, onSpeech);
	prepareButton.disabled = !speech.supported;
	if (!speech.supported) {
		setVoiceStatus('This browser does not expose the Web Audio API.', 'error');
	} else {
		setVoiceStatus('Voice not prepared. The first use downloads one static model.', 'idle');
		void refreshCacheStatus().then(async () => {
			if (await speech?.isCached()) setVoiceStatus('Voice cached on this device.', 'ready');
		});
	}
}

window.addEventListener('pagehide', () => {
	void speech?.destroy();
});
