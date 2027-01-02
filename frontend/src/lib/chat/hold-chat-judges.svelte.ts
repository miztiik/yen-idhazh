/** Are the reranker and verifier loaded for this visit, and how far along is their download? */
import type { ChatPageSettings } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { Judges } from '../../../../packages/curious-chat/src/load-helper-models';
import { holdsModel } from './find-kept-model';
import { reasonOf, type ChatRecorder } from './hold-chat-model.svelte';
import type { ChatJudges } from './start-chat-judges';

export class HeldChatJudges {
	/** The share of the download that has arrived; null until bytes arrive, as when the browser kept the files. */
	percent = $state<number | null>(null);
	private judges: ChatJudges | null = null;
	private readonly settings: ChatPageSettings;
	private readonly record: ChatRecorder;
	private readonly leaving = new AbortController();

	constructor(settings: ChatPageSettings, record: ChatRecorder) {
		this.settings = settings;
		this.record = record;
	}

	downloadMb(): number {
		const { reranker, verifier } = this.settings.helpers;
		return reranker.download_mb + verifier.download_mb;
	}

	async isKept(): Promise<boolean> {
		const held = await Promise.all(Object.values(this.settings.helpers).map((helper) =>
			holdsModel({ ...helper, external_data: false }, this.settings.model_host)));
		return held.every(Boolean);
	}

	/** Loaded once a visit, and again after a failure; null when they cannot load, or `stopped` ends it. */
	async prepare(stopped: AbortSignal): Promise<Judges | null> {
		if (this.judges && !this.judges.closed) return this.judges;
		const signals = [this.leaving.signal, stopped];
		// A listener never hears an abort that already happened.
		if (signals.some((signal) => signal.aborted)) return null;
		// Stop ends the download, as leaving the page does.
		const abort = new AbortController();
		const end = () => abort.abort();
		for (const signal of signals) signal.addEventListener('abort', end, { once: true });
		const total = this.downloadMb() * 1e6;
		try {
			const { startChatJudges } = await import('./start-chat-judges');
			this.judges = await startChatJudges(this.settings.helpers, this.settings.model_host, this.settings.threads,
				(bytes) => (this.percent = Math.min(100, Math.floor((bytes / total) * 100))), abort.signal);
			this.record('curious-chat.helpers.loaded', { ...this.judges.models, threads: this.judges.threads });
			return this.judges;
		} catch (error) {
			if (!abort.signal.aborted) this.record('curious-chat.helpers.failed', { reason: reasonOf(error) });
			return null;
		} finally {
			for (const signal of signals) signal.removeEventListener('abort', end);
			this.percent = null;
		}
	}

	close(): void {
		this.leaving.abort();
		this.judges?.close();
	}
}
