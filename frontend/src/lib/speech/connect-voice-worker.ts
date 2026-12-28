/** How does the reading page ask its voice worker for sentences and voices? */
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
import { makePolicedWorkerUrl } from '../make-policed-worker-url';
import { VoiceError, type ConnectVoices, type SentenceAudio } from './declare-voice-engine';
import { VoiceReplySchema, type VoiceReply, type VoiceRequest } from './declare-voice-messages';
import workerUrl from './synthesize-sentences.worker?worker&url';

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
		// The page's policy bounds where the voice worker can reach.
		const bootstrap = makePolicedWorkerUrl(workerUrl);
		const worker = new Worker(bootstrap, { type: 'module' });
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
				espeak_module_url: config.espeak_module_url,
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
				URL.revokeObjectURL(bootstrap);
				failAll(new DOMException('The voice was closed.', 'AbortError'));
			}
		};
	};
}
