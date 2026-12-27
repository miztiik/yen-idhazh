/** How does the reading page ask its voice worker for sentences and voices? */
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
import {
	VoiceReplySchema,
	type SentenceRequest,
	type VoiceReply,
	type VoiceRequest,
	type VoiceStatus
} from './declare-voice-messages';
import type { WeightedWord } from './time-words';

export type SentenceAudio = { samples: Float32Array; words: WeightedWord[] };

export type VoiceEvents = {
	downloading(voice: string, received: number, total: number): void;
	catalogue(voices: VoiceStatus[]): void;
};

export type VoiceEngine = {
	synthesize(request: SentenceRequest): Promise<SentenceAudio>;
	/** Downloads a voice without switching to it. */
	fetch(voice: string): Promise<void>;
	close(): void;
};

export type ConnectVoices = (events: VoiceEvents) => VoiceEngine;

export class VoiceError extends Error {
	constructor(message: string, readonly stage: 'download' | 'speech') {
		super(message);
	}
}

type Deferred<T> = { promise: Promise<T>; resolve(value: T): void; reject(error: Error): void };

function deferred<T>(): Deferred<T> {
	let resolve!: (value: T) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<T>((yes, no) => {
		resolve = yes;
		reject = no;
	});
	return { promise, resolve, reject };
}

export function connectVoiceWorker(config: BrowserSpeechConfig): ConnectVoices {
	return (events) => {
		const worker = new Worker(new URL('./synthesize-sentences.worker.ts', import.meta.url), { type: 'module' });
		const sentences = new Map<number, Deferred<SentenceAudio>>();
		const fetches = new Map<string, Deferred<void>>();
		let nextId = 0;

		function send(request: VoiceRequest): void {
			worker.postMessage(request);
		}

		function failAll(error: Error): void {
			for (const waiting of [...sentences.values(), ...fetches.values()]) waiting.reject(error);
			sentences.clear();
			fetches.clear();
		}

		function receive(reply: VoiceReply): void {
			if (reply.type === 'downloading') events.downloading(reply.voice, reply.received, reply.total);
			else if (reply.type === 'catalogue') events.catalogue(reply.voices);
			else if (reply.type === 'fetched') {
				const waiting = fetches.get(reply.voice);
				fetches.delete(reply.voice);
				if (reply.failed === null) waiting?.resolve();
				else waiting?.reject(new VoiceError(reply.failed, 'download'));
			} else {
				const waiting = sentences.get(reply.id);
				sentences.delete(reply.id);
				if (reply.type === 'sentence') waiting?.resolve({ samples: reply.samples, words: reply.words });
				else waiting?.reject(new VoiceError(reply.message, reply.stage));
			}
		}

		worker.onmessage = ({ data }: MessageEvent<unknown>) => receive(VoiceReplySchema.parse(data));
		worker.onerror = () => failAll(new VoiceError('The voice runtime did not start.', 'download'));
		send({
			type: 'configure',
			config: {
				voice_base_url: config.voice_base_url,
				cache_name: config.cache_name,
				voices: config.voices.map((voice) => voice.id),
				max_phonemes: config.max_phonemes,
				pause_weight: config.pause_weight
			}
		});

		return {
			synthesize(request) {
				const id = ++nextId;
				const waiting = deferred<SentenceAudio>();
				sentences.set(id, waiting);
				send({ type: 'synthesize', id, ...request });
				return waiting.promise;
			},
			fetch(voice) {
				let waiting = fetches.get(voice);
				if (!waiting) {
					waiting = deferred<void>();
					fetches.set(voice, waiting);
					send({ type: 'fetch', voice });
				}
				return waiting.promise;
			},
			close() {
				worker.terminate();
				failAll(new DOMException('The voice was closed.', 'AbortError'));
			}
		};
	};
}
