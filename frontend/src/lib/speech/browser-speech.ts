/** How the local page loads, schedules and stops one in-browser voice at a time. */
import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';
import {
	BrowserSpeechWorkerReplySchema,
	type BrowserSpeechWorkerReply
} from './declare-browser-speech-worker';
import {
	browserSpeechModelIsCached,
	clearBrowserSpeechModel,
	loadBrowserSpeechModel,
	type BrowserSpeechDownload
} from './load-browser-speech-model';

export type BrowserSpeechEvent =
	| { kind: 'download'; progress: BrowserSpeechDownload }
	| { kind: 'loading'; cached: boolean }
	| { kind: 'ready'; cached: boolean }
	| { kind: 'queued'; key: string }
	| { kind: 'speaking'; key: string }
	| { kind: 'finished'; key: string; audio_s: number; compute_ms: number }
	| { kind: 'stopped'; key: string | null }
	| { kind: 'error'; message: string; key: string | null };

type BrowserSpeechListener = (event: BrowserSpeechEvent) => void;

type LoadWaiter = {
	resolve: () => void;
	reject: (error: Error) => void;
};

/** A lazy worker and one Web Audio schedule; no text or generated audio is sent off the device. */
export class BrowserSpeech {
	readonly config: BrowserSpeechConfig;
	private readonly listener: BrowserSpeechListener;
	private worker: Worker | null = null;
	private workerReady = false;
	private preparePromise: Promise<void> | null = null;
	private loadWaiter: LoadWaiter | null = null;
	private context: AudioContext | null = null;
	private sources = new Set<AudioBufferSourceNode>();
	private nextStart = 0;
	private sequence = 0;
	private utterance = 0;
	private activeKey: string | null = null;
	private workerDone = false;
	private startAnnounced = false;
	private completion: { audio_s: number; compute_ms: number } | null = null;

	constructor(config: BrowserSpeechConfig, listener: BrowserSpeechListener) {
		this.config = config;
		this.listener = listener;
	}

	get active(): string | null {
		return this.activeKey;
	}

	get supported(): boolean {
		return typeof AudioContext !== 'undefined';
	}

	async isCached(): Promise<boolean> {
		return browserSpeechModelIsCached(this.config);
	}

	async prepare(): Promise<void> {
		if (!this.config.enabled) throw new Error('The browser voice is disabled in config.');
		if (this.workerReady) {
			this.listener({ kind: 'ready', cached: await this.isCached() });
			return;
		}
		if (this.preparePromise !== null) return this.preparePromise;
		this.preparePromise = this.open()
			.catch((error) => {
				this.preparePromise = null;
				throw error;
			});
		return this.preparePromise;
	}

	async speak(key: string, text: string): Promise<void> {
		const trimmed = text.trim();
		if (trimmed.length === 0) throw new Error('The selected story has no text to read.');
		if (trimmed.length > this.config.max_text_chars) {
			throw new Error(
				`The selected story is ${trimmed.length} characters; the browser voice limit is ${this.config.max_text_chars}.`
			);
		}
		await this.resumeAudio();
		this.stop();
		const current = ++this.sequence;
		this.activeKey = key;
		this.completion = null;
		this.listener({ kind: 'queued', key });
		try {
			await this.prepare();
		} catch (error) {
			if (current === this.sequence && this.activeKey === key) this.activeKey = null;
			throw error;
		}
		if (current !== this.sequence || this.worker === null) return;
		this.workerDone = false;
		this.startAnnounced = false;
		this.completion = null;
		this.utterance += 1;
		this.nextStart = this.audio().currentTime + this.config.playback_lead_ms / 1000;
		this.worker.postMessage({ op: 'speak', id: this.utterance, text: trimmed });
	}

	stop(): void {
		const previous = this.activeKey;
		this.sequence += 1;
		this.activeKey = null;
		this.workerDone = false;
		this.startAnnounced = false;
		this.completion = null;
		for (const source of this.sources) {
			try {
				source.stop();
			} catch (error) {
				console.warn('[browser-speech] A queued audio source could not be stopped.', error);
			}
			source.disconnect();
		}
		this.sources.clear();
		if (this.workerReady) this.worker?.postMessage({ op: 'stop' });
		if (previous !== null) this.listener({ kind: 'stopped', key: previous });
	}

	async clearCache(): Promise<boolean> {
		this.stop();
		this.releaseWorker();
		this.preparePromise = null;
		return clearBrowserSpeechModel(this.config);
	}

	async destroy(): Promise<void> {
		this.stop();
		this.releaseWorker();
		if (this.context !== null) {
			const held = this.context;
			this.context = null;
			await held.close();
		}
	}

	private async open(): Promise<void> {
		const loaded = await loadBrowserSpeechModel(this.config, (progress) =>
			this.listener({ kind: 'download', progress })
		);
		this.listener({ kind: 'loading', cached: loaded.cached });
		const worker = this.createWorker();
		await new Promise<void>((resolve, reject) => {
			this.loadWaiter = { resolve, reject };
			worker.postMessage(
				{ op: 'load', config: this.config, model: loaded.bytes },
				[loaded.bytes.buffer as ArrayBuffer]
			);
		});
		this.workerReady = true;
		this.listener({ kind: 'ready', cached: loaded.cached });
	}

	private createWorker(): Worker {
		this.releaseWorker();
		const worker = new Worker(new URL('./browser-speech.worker.ts', import.meta.url), {
			type: 'module'
		});
		worker.onmessage = (event) => this.onWorkerReply(event.data);
		worker.onerror = (event) => {
			const error = new Error(event.message || 'The speech worker failed to start.');
			this.releaseLoad(error);
			this.releaseWorker();
			this.preparePromise = null;
			this.fail(error.message);
			event.preventDefault();
		};
		this.worker = worker;
		return worker;
	}

	private onWorkerReply(value: unknown): void {
		const parsed = BrowserSpeechWorkerReplySchema.safeParse(value);
		if (!parsed.success) {
			this.releaseLoad(new Error('The speech worker returned an invalid reply.'));
			this.fail('The speech worker returned an invalid reply.');
			return;
		}
		const reply = parsed.data;
		if (reply.op === 'loaded') {
			this.loadWaiter?.resolve();
			this.loadWaiter = null;
			return;
		}
		if (reply.op === 'error') {
			const error = new Error(reply.message);
			this.releaseLoad(error);
			if (reply.id === null || reply.id === this.utterance) this.fail(reply.message);
			return;
		}
		if (reply.id !== this.utterance || this.activeKey === null) return;
		if (reply.op === 'chunk') {
			this.schedule(reply.samples);
			return;
		}
		this.workerDone = true;
		this.completion = { audio_s: reply.audio_s, compute_ms: reply.compute_ms };
		this.finishWhenSilent(reply);
	}

	private schedule(samples: Float32Array): void {
		const context = this.audio();
		const buffer = context.createBuffer(1, samples.length, this.config.sample_rate);
		const playable = new Float32Array(samples.length);
		playable.set(samples);
		buffer.copyToChannel(playable, 0);
		const source = context.createBufferSource();
		source.buffer = buffer;
		source.connect(context.destination);
		const startsAt = Math.max(
			context.currentTime + 0.01,
			this.nextStart
		);
		source.start(startsAt);
		this.nextStart = startsAt + buffer.duration;
		this.sources.add(source);
		source.onended = () => {
			this.sources.delete(source);
			source.disconnect();
			if (this.workerDone) this.finishWhenSilent();
		};
		if (!this.startAnnounced && this.activeKey !== null) {
			this.startAnnounced = true;
			this.listener({ kind: 'speaking', key: this.activeKey });
		}
	}

	private finishWhenSilent(done?: Extract<BrowserSpeechWorkerReply, { op: 'done' }>): void {
		if (!this.workerDone || this.sources.size !== 0 || this.activeKey === null) return;
		const key = this.activeKey;
		const completion = done === undefined ? this.completion : done;
		this.activeKey = null;
		this.listener({
			kind: 'finished',
			key,
			audio_s: completion?.audio_s ?? 0,
			compute_ms: completion?.compute_ms ?? 0
		});
		this.completion = null;
	}

	private releaseLoad(error: Error): void {
		this.loadWaiter?.reject(error);
		this.loadWaiter = null;
	}

	private fail(message: string): void {
		const key = this.activeKey;
		this.activeKey = null;
		this.workerDone = false;
		this.completion = null;
		for (const source of this.sources) {
			try {
				source.stop();
			} catch {
				// It may have ended between the error and this cleanup.
			}
			source.disconnect();
		}
		this.sources.clear();
		this.listener({ kind: 'error', key, message });
	}

	private releaseWorker(): void {
		this.loadWaiter?.reject(new Error('The voice load was cancelled.'));
		if (this.worker !== null) {
			this.worker.onmessage = null;
			this.worker.onerror = null;
			this.worker.terminate();
		}
		this.worker = null;
		this.workerReady = false;
		this.loadWaiter = null;
	}

	private audio(): AudioContext {
		if (this.context === null) {
			try {
				this.context = new AudioContext({ sampleRate: this.config.sample_rate });
			} catch (error) {
				console.warn('[browser-speech] The requested sample rate is unavailable; using the browser rate.', error);
				this.context = new AudioContext();
			}
		}
		return this.context;
	}

	private async resumeAudio(): Promise<void> {
		const context = this.audio();
		if (context.state === 'suspended') await context.resume();
		if (context.state !== 'running') throw new Error('The browser did not allow audio playback.');
	}
}
