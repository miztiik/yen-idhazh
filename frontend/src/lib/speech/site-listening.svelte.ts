/** Which story is the site reading aloud, as its pages and buttons see it? */
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
import type { Listening, ListeningPage } from './listening-context';
import type { ReadingState, ReadingStory } from './read-stories-aloud';
import { shareOfSentence } from './share-of-sentence';
import type { ListeningSession } from './start-listening-session';
import { unlockSound } from './unlock-sound';

// Reading follows the reader between these routes while they show the same day.
const READING_ROUTES = new Set(['/', '/[date]', '/[date]/[vertical]']);

export function createSiteListening(config: BrowserSpeechConfig | null): Listening {
	let story = $state<string | null>(null);
	let list = $state<string | null>(null);
	let playing = $state(false);
	let loading = $state(false);
	let browserVoice = $state(false);
	let firstUse = $state(false);
	let latest = $state.raw<ReadingState | null>(null);
	let session: ListeningSession | null = null;
	let opening: Promise<ListeningSession> | null = null;
	/** The story asked for while the player was still loading. */
	let waiting: ReadingStory | null = null;
	let page: ListeningPage | null = null;
	let date: string | null = null;

	const voicesRun = () =>
		config?.enabled === true && typeof Worker === 'function' && typeof WebAssembly === 'object';

	if (typeof window !== 'undefined' && voicesRun() && 'caches' in window) {
		void caches.has(config!.cache_name).then((kept) => (firstUse = !kept), () => {});
	}

	function sync(state: ReadingState): void {
		// The reader reports its idle state on subscribe, before the story it loaded for is read.
		if (waiting) return;
		latest = state;
		story = state.story === null ? null : (session!.reader.stories()[state.story]?.id ?? null);
		if (story === null) list = null;
		playing = story !== null && state.wantsPlay;
		loading = playing && state.status === 'loading';
		browserVoice = state.fallback !== null;
		if (state.status === 'playing' && state.fallback === null) firstUse = false;
	}

	function open(): Promise<ListeningSession> {
		if (!opening) {
			// Inside the tap, so sound may start once the player and the voice arrive.
			const audio = unlockSound(new Audio(), config!.sample_rate);
			opening = import('./start-listening-session').then(({ startListeningSession }) => {
				session = startListeningSession(config!, audio, async (id) => page?.reveal(id));
				session.reader.subscribe(sync);
				return session;
			});
			opening.catch(() => (opening = null));
		}
		return opening;
	}

	function cancel(): void {
		waiting = null;
		story = null;
		list = null;
		playing = false;
		loading = false;
		latest = null;
		if (!session) window.speechSynthesis?.cancel();
	}

	// The player did not load, so the browser's own voice reads this one story.
	function speakPlainly(item: ReadingStory): void {
		if (!window.speechSynthesis) return cancel();
		window.speechSynthesis.cancel();
		const utterance = new SpeechSynthesisUtterance(item.texts.join('. '));
		utterance.onend = utterance.onerror = () => {
			if (waiting === item) cancel();
		};
		window.speechSynthesis.speak(utterance);
		loading = false;
		browserVoice = true;
	}

	function play(stories: readonly ReadingStory[], index: number): void {
		const first = stories[index];
		if (!first) return;
		date = page?.date ?? null;
		const read = (opened: ListeningSession) => {
			opened.reader.read(stories, index);
			// Followed after the new story starts, or the page scrolls back to the old one.
			opened.follower.back();
		};
		if (session) return read(session);
		waiting = first;
		story = first.id;
		playing = true;
		loading = true;
		browserVoice = false;
		latest = null;
		open().then(
			(opened) => {
				if (waiting !== first) return;
				waiting = null;
				read(opened);
			},
			() => {
				if (waiting === first) speakPlainly(first);
			}
		);
	}

	function toggle(): void {
		if (!session || waiting) return cancel();
		session.follower.back();
		session.reader.toggle();
	}

	return {
		get supported() {
			return config !== null && typeof window !== 'undefined' && (voicesRun() || 'speechSynthesis' in window);
		},
		get firstUse() {
			return firstUse;
		},
		get story() {
			return story;
		},
		get list() {
			return list;
		},
		get playing() {
			return playing;
		},
		get loading() {
			return loading;
		},
		get browserVoice() {
			return browserVoice;
		},
		get sentence() {
			return latest?.sentence ?? 0;
		},
		get sentences() {
			return latest?.sentences.length ?? 0;
		},
		sentenceShare: (still) => shareOfSentence(still ? null : (session?.reader.heard() ?? null), latest),
		heard: () => session?.reader.heard() ?? null,
		press(item) {
			if (story === item.id) return toggle();
			list = null;
			const stories = page?.stories ?? [];
			const index = stories.findIndex((one) => one.id === item.id);
			// A card outside the page's list, such as a search result, is read on its own.
			play(index < 0 ? [item] : stories, Math.max(index, 0));
		},
		pressList(name, stories) {
			if (list === name && story !== null) return toggle();
			list = name;
			play(stories, 0);
		},
		pressAll() {
			if (story !== null) toggle();
			else if (page) play(page.stories, 0);
		},
		show(next) {
			page = next;
			if (session && story !== null) {
				if (next.date !== date) session.reader.stop();
				// A named list keeps its own order; only the page's list follows the page.
				else if (list === null) session.reader.follow(next.stories);
			}
			return () => {
				if (page === next) page = null;
			};
		},
		moved(route, day) {
			const sameDay = day === undefined || date === null || day === date;
			if (story === null || (READING_ROUTES.has(route ?? '') && sameDay)) return;
			if (session && !waiting) session.reader.stop();
			else cancel();
		}
	};
}
