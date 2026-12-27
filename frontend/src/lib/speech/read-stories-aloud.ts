/** Which sentence of which story is being read aloud, in which voice, and what happens next? */
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
import { VoiceError, type ConnectVoices, type VoiceEngine } from './connect-voice-worker';
import type { VoiceStatus } from './declare-voice-messages';
import { encodeWav } from './encode-sentence-audio';
import { createClipStore, type Clip } from './keep-sentence-clips';
import { createVoiceMix } from './rotate-voices';
import { splitSentences, type Sentence } from './split-sentences';
import { wordAt } from './time-words';

// Past this many seconds into a sentence, "say that again" restarts it instead of stepping back.
const RESTART_AFTER_S = 1.5;

export type ReadingStory = {
	id: string;
	title: string;
	byline?: string;
	/** Picks the publisher mark's colour. */
	sourceId?: string;
	texts: readonly string[];
	/** False skips the story, for example while the page filters it out. */
	available?: () => boolean;
};

export type StorySentence = Sentence & { part: number };

export type ReadingState = {
	status: 'idle' | 'loading' | 'playing' | 'paused' | 'between' | 'ended' | 'error';
	wantsPlay: boolean;
	story: number | null;
	sentence: number;
	sentences: readonly StorySentence[];
	word: { from: number; to: number } | null;
	/** The story waiting to start, while between stories. */
	upNext: number | null;
	/** 'mix', or the voice the listener picked. */
	choice: string;
	voice: string;
	voices: readonly VoiceStatus[];
	download: { voice: string; received: number; total: number } | null;
	/** A picked voice that could not be fetched; reading carried on in the old one. */
	unavailable: string | null;
	rate: number;
	autoAdvance: boolean;
	error: 'download' | 'offline' | 'speech' | null;
};

export type ReaderOptions = {
	config: BrowserSpeechConfig;
	connect: ConnectVoices;
	audio: HTMLAudioElement;
	/** 'mix' or a voice, as the listener last left it. */
	choice?: string;
	saveData?: () => boolean;
	random?: () => number;
};

export type StoryReader = ReturnType<typeof createStoryReader>;

export function createStoryReader(options: ReaderOptions) {
	const { config, audio } = options;
	const known = config.voices.map((voice) => voice.id);
	const saveData = options.saveData ?? (() => false);
	const listeners = new Set<(state: ReadingState) => void>();
	const clips = createClipStore(config.sample_rate);
	const splits = new WeakMap<ReadingStory, StorySentence[]>();
	let stories: readonly ReadingStory[] = [];
	let engine: VoiceEngine | null = null;
	let clip: Clip | null = null;
	let stale = false;
	let unlocked = false;
	let run = 0;
	let frame = 0;
	let gap: ReturnType<typeof setTimeout> | undefined;

	const remembered = options.choice === 'mix' || known.includes(options.choice ?? '') ? options.choice! : null;
	const choice = remembered ?? (config.mix.on_by_default ? 'mix' : config.default_voice);
	let state: ReadingState = {
		status: 'idle',
		wantsPlay: false,
		story: null,
		sentence: 0,
		sentences: [],
		word: null,
		upNext: null,
		choice,
		voice: choice === 'mix' ? config.default_voice : choice,
		voices: [],
		download: null,
		unavailable: null,
		rate: config.default_rate,
		autoAdvance: config.auto_advance,
		error: null
	};
	const isReady = (voice: string) => state.voices.some((status) => status.id === voice && status.ready);
	const mix = createVoiceMix(state.voice, {
		min: config.mix.min_stories,
		max: config.mix.max_stories,
		voices: () => (saveData() ? known.filter(isReady) : known),
		random: options.random
	});

	function update(change: Partial<ReadingState>): void {
		state = { ...state, ...change };
		for (const listener of listeners) listener(state);
	}

	function clearDownload(voice: string): void {
		if (state.download?.voice === voice) update({ download: null });
	}

	function voiceEngine(): VoiceEngine {
		engine ??= options.connect({
			downloading: (voice, received, total) => update({ download: { voice, received, total } }),
			catalogue: (voices) => update({ voices })
		});
		return engine;
	}

	function closeEngine(): void {
		engine?.close();
		engine = null;
	}

	function sentencesOf(story: ReadingStory): StorySentence[] {
		let found = splits.get(story);
		if (!found) {
			found = story.texts.flatMap((text, part) => splitSentences(text).map((sentence) => ({ part, ...sentence })));
			splits.set(story, found);
		}
		return found;
	}

	function clipFor(story: number, sentence: number, voice: string): Promise<Clip> {
		const subject = stories[story]!;
		const sentences = sentencesOf(subject);
		return clips.get(`${subject.id}\n${voice}\n${sentence}`, () =>
			voiceEngine().synthesize({
				voice,
				text: sentences[sentence]!.text,
				first: sentence === 0,
				last: sentence === sentences.length - 1
			})
		);
	}

	function following(from: number, step: 1 | -1): number | null {
		for (let index = from + step; index >= 0 && index < stories.length; index += step) {
			const story = stories[index]!;
			if (story.available?.() !== false && sentencesOf(story).length > 0) return index;
		}
		return null;
	}

	function stopFrames(): void {
		if (frame) cancelAnimationFrame(frame);
		frame = 0;
	}

	function followWords(): void {
		stopFrames();
		if (!config.highlight_words || typeof requestAnimationFrame !== 'function') return;
		const tick = () => {
			if (state.status !== 'playing' || !clip) return;
			const found = wordAt(clip.words, audio.currentTime);
			if (found && found.from !== state.word?.from) update({ word: { from: found.from, to: found.to } });
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
	}

	function silence(): void {
		clearTimeout(gap);
		stopFrames();
		if (clip) audio.pause();
	}

	// iOS lets sound start only inside a tap, so the first tap plays one silent sample.
	function unlock(): void {
		if (unlocked) return;
		unlocked = true;
		audio.src = URL.createObjectURL(encodeWav(new Float32Array(1), config.sample_rate));
		void audio.play()?.catch(() => {});
	}

	async function start(token: number): Promise<void> {
		try {
			await audio.play();
		} catch (error) {
			if (token !== run || !state.wantsPlay) return;
			if (error instanceof DOMException && error.name === 'NotAllowedError') {
				update({ status: 'paused', wantsPlay: false });
				return;
			}
			throw error;
		}
		if (token !== run || !state.wantsPlay) return;
		update({ status: 'playing' });
		followWords();
		const story = state.story!;
		for (let ahead = 1; ahead <= config.sentences_ahead && state.sentence + ahead < state.sentences.length; ahead += 1) {
			void clipFor(story, state.sentence + ahead, state.voice).catch(() => {});
		}
	}

	async function speak(story: number, sentence: number): Promise<void> {
		const token = ++run;
		silence();
		clip = null;
		stale = false;
		const subject = stories[story]!;
		if (state.story === null || stories[state.story]?.id !== subject.id) clips.keepOnly(`${subject.id}\n`);
		update({
			status: 'loading',
			wantsPlay: true,
			story,
			sentence,
			sentences: sentencesOf(subject),
			word: null,
			upNext: null,
			error: null
		});
		const voice = state.voice;
		try {
			const made = await clipFor(story, sentence, voice);
			if (token !== run) return;
			clearDownload(voice);
			clip = made;
			audio.src = made.url;
			audio.playbackRate = state.rate;
			if (state.wantsPlay) await start(token);
			else update({ status: 'paused' });
		} catch (error) {
			if (token === run) fail(error);
		}
	}

	function fail(error: unknown): void {
		silence();
		const downloading = error instanceof VoiceError && error.stage === 'download';
		if (downloading) {
			closeEngine();
			clips.keepOnly(null);
		}
		console.warn('Reading stopped.', error);
		const offline = globalThis.navigator?.onLine === false;
		update({
			status: 'error',
			wantsPlay: false,
			word: null,
			download: null,
			error: downloading ? (offline ? 'offline' : 'download') : 'speech'
		});
	}

	// Mix fetches its next voice only once a listener has heard a whole story in this one.
	function fetchNextVoice(): void {
		const next = mix.next;
		if (!engine || mix.heard === 0 || next === state.voice || isReady(next) || saveData()) return;
		void engine.fetch(next).then(() => clearDownload(next), () => clearDownload(next));
	}

	function finishStory(story: number): void {
		silence();
		clip = null;
		if (state.choice === 'mix') {
			update({ voice: mix.finishStory(isReady) });
			fetchNextVoice();
		}
		const next = following(story, 1);
		if (next === null) {
			update({ status: 'ended', wantsPlay: false, word: null });
			return;
		}
		update({ status: 'between', wantsPlay: state.autoAdvance, upNext: next, word: null });
		if (!state.autoAdvance) return;
		void clipFor(next, 0, state.voice).catch(() => {});
		gap = setTimeout(() => void speak(next, 0), config.story_gap_ms);
	}

	function switchTo(voice: string): void {
		update({ voice });
		if (state.story === null || !['loading', 'playing', 'paused'].includes(state.status)) return;
		if (state.wantsPlay) void speak(state.story, state.sentence);
		else stale = true;
	}

	audio.addEventListener('ended', () => {
		if (!clip || audio.src !== clip.url) return;
		if (state.sentence + 1 < state.sentences.length) void speak(state.story!, state.sentence + 1);
		else finishStory(state.story!);
	});
	audio.addEventListener('pause', () => {
		// The system paused it (a phone call, unplugged headphones), so the buttons must say so.
		if (state.status === 'playing' && audio.paused && !audio.ended && clip && audio.src === clip.url) {
			update({ status: 'paused', wantsPlay: false });
		}
	});

	const reader = {
		stories: () => stories,
		subscribe(listener: (state: ReadingState) => void): () => void {
			listeners.add(listener);
			listener(state);
			return () => listeners.delete(listener);
		},
		load(next: readonly ReadingStory[]): void {
			reader.stop();
			stories = next;
		},
		play(story: number, sentence = 0): void {
			if (!stories[story]) return;
			unlock();
			void speak(story, sentence);
		},
		pause(): void {
			if (state.story === null || !state.wantsPlay) return;
			clearTimeout(gap);
			update({ wantsPlay: false, status: state.status === 'playing' ? 'paused' : state.status });
			stopFrames();
			if (clip) audio.pause();
		},
		resume(): void {
			if (state.story === null || state.wantsPlay) return;
			unlock();
			if (state.status === 'between') void speak(state.upNext!, 0);
			else if (state.status === 'ended') {
				const first = following(-1, 1);
				if (first !== null) void speak(first, 0);
			} else if (state.status === 'loading') update({ wantsPlay: true });
			else if (state.status === 'paused' && clip && !stale) {
				const token = run;
				update({ wantsPlay: true });
				void start(token).catch((error) => {
					if (token === run) fail(error);
				});
			} else void speak(state.story, state.sentence);
		},
		toggle(): void {
			if (state.wantsPlay) reader.pause();
			else reader.resume();
		},
		stop(): void {
			run += 1;
			silence();
			clip = null;
			stale = false;
			clips.keepOnly(null);
			// Closing during a download cancels it.
			if (state.download) closeEngine();
			update({
				status: 'idle',
				wantsPlay: false,
				story: null,
				sentence: 0,
				sentences: [],
				word: null,
				upNext: null,
				download: null,
				unavailable: null,
				error: null
			});
		},
		nextStory(): void {
			if (state.story === null) return;
			const next = state.status === 'between' ? state.upNext : following(state.story, 1);
			if (next !== null) void speak(next, 0);
		},
		previousStory(): void {
			if (state.story !== null) void speak(following(state.story, -1) ?? state.story, 0);
		},
		nextSentence(): void {
			if (state.story === null) return;
			if (state.status !== 'between' && state.sentence + 1 < state.sentences.length) {
				void speak(state.story, state.sentence + 1);
			} else reader.nextStory();
		},
		previousSentence(): void {
			if (state.story === null) return;
			// After a story has finished, its last sentence is the one to repeat.
			const finished = state.status === 'between' || state.status === 'ended';
			const restart = finished || state.sentence === 0 || (clip !== null && audio.currentTime > RESTART_AFTER_S);
			void speak(state.story, restart ? state.sentence : state.sentence - 1);
		},
		retry(): void {
			if (state.status === 'error' && state.story !== null) reader.play(state.story, state.sentence);
		},
		setRate(rate: number): void {
			if (!config.rates.includes(rate)) return;
			audio.playbackRate = rate;
			update({ rate });
		},
		stepRate(step: 1 | -1): void {
			const next = config.rates[config.rates.indexOf(state.rate) + step];
			if (next !== undefined) reader.setRate(next);
		},
		setAutoAdvance(autoAdvance: boolean): void {
			update({ autoAdvance });
			if (!autoAdvance && state.status === 'between') {
				clearTimeout(gap);
				update({ wantsPlay: false });
			}
		},
		chooseVoice(next: string): void {
			if (next !== 'mix' && !known.includes(next)) return;
			const previous = state.choice;
			update({ choice: next, unavailable: null });
			if (next === 'mix') mix.start(state.voice);
			else if (next !== state.voice) {
				if (!engine || isReady(next)) switchTo(next);
				else {
					void engine.fetch(next).then(
						() => {
							clearDownload(next);
							if (state.choice === next) switchTo(next);
						},
						() => {
							clearDownload(next);
							if (state.choice === next) {
								update({ choice: previous === 'mix' ? 'mix' : state.voice, unavailable: next });
							}
						}
					);
				}
			}
		},
		destroy(): void {
			reader.stop();
			closeEngine();
			listeners.clear();
		}
	};
	return reader;
}
