/// <reference lib="webworker" />

/** The speech synthesis worker; it keeps model compute away from the reader's thread. */
import {
	BrowserSpeechWorkerRequestSchema,
	type BrowserSpeechWorkerReply
} from './declare-browser-speech-worker';
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';

type BrowserSpeechRuntime = {
	sampleRate: number;
	stream: (
		text: string,
		options: {
			speed: number;
			first: number;
			chunk: number;
		}
	) => AsyncIterable<Float32Array>;
};

type BrowserSpeechModule = {
	loadParadee: (options: {
		model: Uint8Array;
		base: string;
	}) => Promise<BrowserSpeechRuntime>;
};

const scope = self as unknown as DedicatedWorkerGlobalScope;
let runtime: BrowserSpeechRuntime | null = null;
let config: BrowserSpeechConfig | null = null;
let current = 0;

function reply(message: BrowserSpeechWorkerReply): void {
	scope.postMessage(message);
}

function replyChunk(message: Extract<BrowserSpeechWorkerReply, { op: 'chunk' }>): void {
	scope.postMessage(message, [message.samples.buffer as ArrayBuffer]);
}

function textOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

scope.onmessage = async (event) => {
	const parsed = BrowserSpeechWorkerRequestSchema.safeParse(event.data);
	if (!parsed.success) {
		reply({ op: 'error', id: null, message: 'The speech worker received an invalid request.' });
		return;
	}
	const request = parsed.data;
	try {
		if (request.op === 'load') {
			config = request.config;
			const imported = await import(/* @vite-ignore */ request.config.runtime_module_url);
			const module = imported as BrowserSpeechModule;
			if (typeof module.loadParadee !== 'function') {
				throw new TypeError('The configured speech runtime has no loadParadee entry point.');
			}
			runtime = await module.loadParadee({
				model: request.model,
				base: request.config.runtime_base_url
			});
			if (runtime.sampleRate !== request.config.sample_rate) {
				throw new Error(
					`The voice returned ${runtime.sampleRate} Hz, but the page expects ${request.config.sample_rate} Hz.`
				);
			}
			reply({ op: 'loaded', info: { sample_rate: runtime.sampleRate } });
			return;
		}
		if (request.op === 'stop') {
			current = 0;
			return;
		}
		if (runtime === null || config === null) throw new Error('The voice is not ready.');
		current = request.id;
		const started = performance.now();
		let samples = 0;
		for await (const chunk of runtime.stream(request.text, {
			speed: config.speed,
			first: config.first_chunk_ms,
			chunk: config.chunk_ms
		})) {
			if (current !== request.id) return;
			samples += chunk.length;
			const held = new Float32Array(chunk.length);
			held.set(chunk);
			replyChunk({ op: 'chunk', id: request.id, samples: held });
			await new Promise<void>((resolve) => setTimeout(resolve, 0));
		}
		if (current !== request.id) return;
		reply({
			op: 'done',
			id: request.id,
			audio_s: samples / runtime.sampleRate,
			compute_ms: performance.now() - started
		});
	} catch (error) {
		reply({
			op: 'error',
			id: request.op === 'speak' ? request.id : null,
			message: textOf(error)
		});
	}
};
