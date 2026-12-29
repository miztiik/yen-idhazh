/** Does the reading player speak the right sentence, in the right voice, at the right time? */
import { expect, test } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';
import ts from 'typescript';
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
import { readVoiceTunings, tuneSentence } from '../src/lib/speech/apply-voice-tuning';
import { VoiceError, type ConnectVoices, type VoiceEvents } from '../src/lib/speech/declare-voice-engine';
import type { SentenceRequest, VoiceStatus } from '../src/lib/speech/declare-voice-messages';
import type { Listening } from '../src/lib/speech/listening-context';
import { createStoryReader, type ReadingState, type ReadingStory } from '../src/lib/speech/read-stories-aloud';
import type { BrowserVoice, SpokenEvents } from '../src/lib/speech/speak-with-browser-voice';
import { createVoiceMix } from '../src/lib/speech/rotate-voices';
import { readingKey } from '../src/lib/speech/name-reading-key';
import { sentenceAtOffset } from '../src/lib/speech/find-pointed-sentence';
import { barHeights, loudnessAt, measureLoudness } from '../src/lib/speech/measure-loudness';
import { scrollFor } from '../src/lib/speech/follow-reading';
import { shapeSoundBars } from '../src/lib/speech/shape-sound-bars';
import { shareOfSentence } from '../src/lib/speech/share-of-sentence';
import { splitSentences } from '../src/lib/speech/split-sentences';

const VOICES = ['maeve', 'edwin', 'bryony', 'hugh'];

const CONFIG: BrowserSpeechConfig = {
	version: '2026-12-28',
	changelog: [{ version: '2026-12-28', change: 'test' }],
	enabled: true,
	license: 'Apache-2.0',
	voice_base_url: 'https://voice.test/',
	voice_cdn_origins: [],
	espeak_module_url: 'https://speech.test/espeak.js',
	voices: VOICES.map((id) => ({ id, label: id, hint: id })),
	default_voice: 'maeve',
	mix: { on_by_default: true, min_stories: 2, max_stories: 2 },
	cache_name: 'test-voices',
	digest_base_url: '/digest',
	sample_rate: 24_000,
	max_phonemes: 500,
	rates: [1, 1.25],
	default_rate: 1,
	sentences_ahead: 0,
	story_gap_ms: 0,
	auto_advance: true,
	highlight_words: false,
	pause_weight: 3,
	restart_after_seconds: 1.5,
	follow_band: { top: 0.15, bottom: 0.65, aim: 0.3 }
};

/** The audio element's part the player uses; `finish` stands in for a clip playing to its end. */
class FakeAudio {
	src = '';
	currentTime = 0;
	playbackRate = 1;
	paused = true;
	ended = false;
	private listeners = new Map<string, () => void>();
	addEventListener(name: string, listener: () => void): void {
		this.listeners.set(name, listener);
	}
	async play(): Promise<void> {
		this.paused = false;
		this.ended = false;
	}
	pause(): void {
		this.paused = true;
	}
	finish(): void {
		this.paused = true;
		this.ended = true;
		this.listeners.get('ended')!();
	}
}

/** The voice worker's part: records requests, answers sentences at once and fetches on demand. */
function fakeVoices(failDownload = false) {
	const sentences: SentenceRequest[] = [];
	const fetches: { voice: string; resolve(): void; reject(error: Error): void }[] = [];
	const ready = new Set<string>();
	let events: VoiceEvents;
	let connections = 0;
	let closed = 0;

	const catalogue = (): VoiceStatus[] => VOICES.map((id) => ({ id, bytes: null, ready: ready.has(id) }));
	const connect: ConnectVoices = (given) => {
		events = given;
		connections += 1;
		const broken = failDownload && connections === 1;
		return {
			async synthesize(request) {
				sentences.push(request);
				if (broken) throw new VoiceError('no network', 'download');
				ready.add(request.voice);
				events.catalogue(catalogue());
				return { samples: new Float32Array(240).fill(0.5), words: [] };
			},
			fetch: (voice) => new Promise<void>((resolve, reject) => {
				fetches.push({
					voice,
					resolve: () => {
						ready.add(voice);
						events.catalogue(catalogue());
						resolve();
					},
					reject
				});
			}),
			close: () => {
				closed += 1;
			}
		};
	};
	return { connect, sentences, fetches, closed: () => closed };
}

function story(id: string, ...texts: string[]): ReadingStory {
	return { id, title: texts[0] ?? id, texts };
}

function open(stories: readonly ReadingStory[], voices = fakeVoices(), browserVoice?: BrowserVoice) {
	const audio = new FakeAudio();
	const reader = createStoryReader({
		config: CONFIG,
		connect: voices.connect,
		browserVoice,
		audio: audio as unknown as HTMLAudioElement,
		random: () => 0
	});
	let state!: ReadingState;
	reader.subscribe((next) => {
		state = next;
	});
	reader.load(stories);
	const playing = (storyIndex: number, sentence: number) =>
		expect.poll(() => [state.status, state.story, state.sentence]).toEqual(['playing', storyIndex, sentence]);
	return { reader, audio, voices, state: () => state, playing };
}

test('it reads each sentence, then moves to the next story it may read', async () => {
	const { reader, audio, playing, state } = open([
		story('a', 'One.', 'Two. Three.'),
		{ ...story('b', 'Hidden.'), available: () => false },
		story('c', 'Four.')
	]);
	reader.play(0);
	for (const sentence of [0, 1, 2]) {
		await playing(0, sentence);
		audio.finish();
	}
	await playing(2, 0);
	audio.finish();
	expect(state().status).toBe('ended');
});

test('Mix fetches its next voice after one story and changes to it after the run', async () => {
	const stories = [story('a', 'One.'), story('b', 'Two.'), story('c', 'Three.')];
	const { reader, audio, voices, playing, state } = open(stories);
	reader.play(0);
	await playing(0, 0);
	expect(voices.fetches).toEqual([]);
	audio.finish();
	await playing(1, 0);
	expect(voices.fetches.map((fetch) => fetch.voice)).toEqual(['edwin']);
	voices.fetches[0]!.resolve();
	audio.finish();
	await playing(2, 0);
	expect(state().voice).toBe('edwin');
	expect(voices.sentences.at(-1)!.voice).toBe('edwin');
});

test('a picked voice takes over once fetched, and a failed one leaves reading as it was', async () => {
	const { reader, voices, playing, state } = open([story('a', 'One. Two.')]);
	reader.play(0, 1);
	await playing(0, 1);
	reader.chooseVoice('hugh');
	expect(state().voice).toBe('maeve');
	voices.fetches[0]!.resolve();
	await playing(0, 1);
	expect(state().voice).toBe('hugh');
	await expect.poll(() => voices.sentences.at(-1)).toMatchObject({ voice: 'hugh', text: 'Two.' });

	reader.chooseVoice('bryony');
	voices.fetches[1]!.reject(new Error('404'));
	await expect.poll(() => state().unavailable).toBe('bryony');
	expect([state().choice, state().voice]).toEqual(['hugh', 'hugh']);
});

/** The site's listening state, compiled as the site compiles it, over this reader. */
async function siteListening(directory: string, reader: ReturnType<typeof open>['reader']): Promise<Listening> {
	mkdirSync(directory, { recursive: true });
	const source = readFileSync(resolve('src', 'lib', 'speech', 'site-listening.svelte.ts'), 'utf8');
	const script = ts.transpileModule(source, {
		compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, verbatimModuleSyntax: true }
	}).outputText;
	const code = compileModule(script, { generate: 'server' })
		.js.code.replaceAll("'./start-listening-session'", "'./session.mjs'")
		.replaceAll("'./unlock-sound'", "'./unlock.mjs'")
		.replaceAll("'./share-of-sentence'", JSON.stringify(pathToFileURL(resolve('src', 'lib', 'speech', 'share-of-sentence.ts')).href));
	writeFileSync(join(directory, 'listening.mjs'), code);
	writeFileSync(join(directory, 'session.mjs'), 'export const startListeningSession = () => globalThis.listeningSession;\n');
	writeFileSync(join(directory, 'unlock.mjs'), 'export const unlockSound = (audio) => audio;\n');
	Object.assign(globalThis, { Audio: FakeAudio, listeningSession: { reader, follower: { back: () => {} } } });
	const module = await import(pathToFileURL(join(directory, 'listening.mjs')).href);
	return module.createSiteListening(CONFIG) as Listening;
}

test('a named list keeps its name while the player loads for its first story', async ({}, info) => {
	const { reader, playing } = open([]);
	const listening = await siteListening(info.outputPath('listening'), reader);
	listening.pressList('top-stories', [story('a', 'One.')]);
	await playing(0, 0);
	expect([listening.list, listening.story, listening.playing]).toEqual(['top-stories', 'a', true]);
	expect([listening.sentence, listening.sentences]).toEqual([0, 1]);
});

test('"say that again" restarts a sentence heard for a while, else steps back one', async () => {
	const { reader, audio, playing, state } = open([story('a', 'One. Two.')]);
	reader.play(0, 1);
	await playing(0, 1);
	audio.currentTime = 2;
	reader.previousSentence();
	await playing(0, 1);
	audio.currentTime = 0.5;
	reader.previousSentence();
	await playing(0, 0);
	reader.play(0, 1);
	await playing(0, 1);
	audio.finish();
	expect(state().status).toBe('ended');
	reader.previousSentence();
	await playing(0, 1);
});

test('sentences keep titles, initials and quoted questions whole', () => {
	expect(splitSentences('Dr. A. Rao spoke. "Why now?" she asked. Markets fell.').map((s) => s.text)).toEqual([
		'Dr. A. Rao spoke.',
		'"Why now?" she asked.',
		'Markets fell.'
	]);
});

test('the browser voice carries on when the downloaded one cannot, until a voice is picked', async () => {
	const said: { text: string; events: SpokenEvents }[] = [];
	const browserVoice: BrowserVoice = { speak: (text, _rate, events) => said.push({ text, events }), stop: () => {} };
	const { reader, voices, playing, state } = open([story('a', 'One. Two.')], fakeVoices(true), browserVoice);
	reader.play(0);
	await playing(0, 0);
	expect([state().fallback, said.at(-1)!.text]).toEqual(['download', 'One.']);
	said.at(-1)!.events.end();
	await playing(0, 1);
	expect(said.at(-1)!.text).toBe('Two.');
	reader.chooseVoice('edwin');
	await expect.poll(() => [state().fallback, voices.sentences.at(-1)?.voice]).toEqual([null, 'edwin']);
});

test('a changed list keeps the story being read and carries on into the new list', async () => {
	const stories = [story('a', 'One.'), story('b', 'Two.'), story('c', 'Three.')];
	const { reader, audio, playing, state } = open(stories);
	reader.play(1);
	await playing(1, 0);
	reader.follow([stories[2]!]);
	expect([state().story, reader.stories()[0]!.id]).toEqual([0, 'b']);
	audio.finish();
	await playing(1, 0);
	expect(reader.stories()[state().story!]!.id).toBe('c');
});

test('audio made for a story the listener has skipped is never played', async () => {
	const { reader, playing } = open([story('a', 'One.'), story('b', 'Two.')]);
	reader.play(0);
	reader.nextStory();
	await playing(1, 0);
});

test('a failed download says so and retrying opens a fresh voice', async () => {
	const { reader, voices, playing, state } = open([story('a', 'One.')], fakeVoices(true));
	reader.play(0);
	await expect.poll(() => state().error).toBe('download');
	expect(voices.closed()).toBe(1);
	reader.retry();
	await playing(0, 0);
});

test('keys never take over typing, a menu choice or a focused button', () => {
	const press = (key: string, inside: string | null = null, extra: Partial<KeyboardEvent> = {}) => {
		const target = { closest: (selector: string) => (inside && selector.includes(inside) ? {} : null) };
		return readingKey({ key, target, ...extra } as unknown as KeyboardEvent);
	};
	expect([press(' '), press('K'), press('ArrowRight'), press('=')]).toEqual(['toggle', 'toggle', 'next-sentence', 'faster']);
	expect(press(' ', 'button')).toBeNull();
	expect(press('n', 'input')).toBeNull();
	expect(press('ArrowRight', '[popover]')).toBeNull();
	expect(press('p', null, { ctrlKey: true })).toBeNull();
});

test('pointing picks the sentence under the pointer, and following scrolls only outside the band', () => {
	const sentences = [
		{ part: 0, start: 0, end: 4, text: 'One.' },
		{ part: 1, start: 0, end: 4, text: 'Two.' },
		{ part: 1, start: 5, end: 11, text: 'Three.' }
	];
	expect([sentenceAtOffset(sentences, 1, 6), sentenceAtOffset(sentences, 1, 4)]).toEqual([2, -1]);
	const band = { top: 0.15, bottom: 0.65, aim: 0.3 };
	expect([scrollFor(300, 800, band), scrollFor(700, 800, band), scrollFor(40, 800, band)]).toEqual([null, 460, -200]);
});

test('the five bars keep the middle below both crests and the edges lowest, at any loudness', () => {
	for (const [now, earlier] of [[0, 0], [1, 0], [0, 1], [0.5, 0.2], [1, 1]] as const) {
		const [edge, left, middle, right, otherEdge] = shapeSoundBars((ago) => (ago > 0.07 ? earlier : now));
		expect(otherEdge).toBe(edge);
		expect(edge).toBeLessThan(middle!);
		expect(middle).toBeLessThan(Math.min(left!, right!));
	}
});

test('a ring fills with the sound where it can be measured, else with the words said', () => {
	const reading = { status: 'playing', sentence: 0, sentences: [{ part: 0, start: 0, end: 8, text: 'One two.' }], word: { from: 0, to: 3 } } as const;
	expect(shareOfSentence({ loudness: new Float32Array(200), seconds: 0.5 }, reading)).toBeCloseTo(0.25);
	expect(shareOfSentence(null, reading)).toBeCloseTo(3 / 8);
	expect(shareOfSentence(null, { ...reading, status: 'between' })).toBe(1);
});

test('the meters read how loud the sentence is at each moment', () => {
	// 0.1 s of quiet then loud speech at 24 kHz: ten 10 ms steps.
	const levels = measureLoudness(new Float32Array(2400).fill(0.1, 0, 1200).fill(0.5, 1200), 24_000);
	expect(loudnessAt(levels, 0.02)).toBeCloseTo(0.2);
	expect(loudnessAt(levels, 0.07)).toBeCloseTo(1);
	expect(loudnessAt(levels, 9)).toBe(0);
	expect(barHeights(levels, 2).map((height) => height.toFixed(2))).toEqual(['0.32', '1.00']);
});

test('the meters can measure only the downloaded voice while it has audio', async () => {
	const { reader, audio, playing } = open([story('a', 'One.')], fakeVoices(true), {
		speak: () => {},
		stop: () => {}
	});
	expect(reader.heard()).toBeNull();
	reader.play(0);
	await playing(0, 0);
	expect(reader.heard()).toBeNull();
	reader.chooseVoice('maeve');
	await expect.poll(() => reader.heard()?.loudness.length).toBe(1);
	audio.currentTime = 0.005;
	expect(reader.heard()?.seconds).toBe(0.005);
});

test('Mix gives every other voice a turn before repeating one', () => {
	const mix = createVoiceMix('maeve', { min: 1, max: 1, voices: () => VOICES, random: () => 0 });
	const turns = Array.from({ length: 3 }, () => mix.finishStory(() => true));
	expect(new Set(turns)).toEqual(new Set(['edwin', 'bryony', 'hugh']));
});

test('a voice plays with its publisher tuning, or untuned when the list is unreadable', async () => {
	const list = JSON.stringify({
		voices: {
			maeve: { gain_db: 6, join: null, files: [{ path: 'web/voices/maeve.pdn', bytes: 100 }] },
			other: 'not a voice'
		}
	});
	const tuning = readVoiceTunings(list, ['maeve']).get('maeve')!;
	expect(tuning.bytes).toBe(100);
	const [loud] = await tuneSentence([Float32Array.of(0.8)], tuning, true, true);
	expect(loud).toBeGreaterThan(0.9);
	expect(loud).toBeLessThan(1);
	expect(readVoiceTunings('<html>', ['maeve']).size).toBe(0);
});
