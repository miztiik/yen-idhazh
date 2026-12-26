/** Which ladder step's model does this visit hold, and what does a reader see about it? */
import type { BrowserChatSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { createChatRecorder } from '../../../../packages/curious-chat/src/declare-chat-events';
import type { DeviceReport, ExportedModel, LoadAttempt } from '../../../../packages/curious-chat/src/declare-chat-export';
import {
	listLoadAttempts,
	nextLadderStep,
	planModelLadder,
	type PlannedStep
} from '../../../../packages/curious-chat/src/plan-model-ladder';
import { readDeviceReport } from '../../../../packages/curious-chat/src/read-device-report';
import { holdsModel } from './find-kept-model';
import { crashedSteps, forgetCrashedSteps } from './mark-model-loads';
import type { ChatModelWorker } from './start-chat-model';

export type ChatRecorder = ReturnType<typeof createChatRecorder>;

export const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** `mb` is everything a first answer downloads; `percent` is null once only the model's start is left. */
export type ModelStatus =
	| { kind: 'reading' }
	| { kind: 'ready' }
	| { kind: 'offer'; id: string; mb: number; licence: string; kept: boolean; failed: string | null; crashed: boolean }
	| { kind: 'loading'; percent: number | null }
	| { kind: 'none'; crashed: boolean };

export class HeldChatModel {
	device = $state.raw<DeviceReport | null>(null);
	plan = $state.raw<PlannedStep[]>([]);
	tried = $state.raw<LoadAttempt[]>([]);
	loading = $state.raw<LadderStep | null>(null);
	bytes = $state(0);
	/** Whether the next step's weights are already in this browser. */
	kept = $state(false);
	ready = $state.raw<{ step: LadderStep; model: ExportedModel; worker: ChatModelWorker } | null>(null);
	next = $derived(this.ready ? null : nextLadderStep(this.plan, this.tried));
	attempts = $derived(listLoadAttempts(this.plan, this.tried));
	status = $derived.by((): ModelStatus => {
		if (this.ready) return { kind: 'ready' };
		if (this.loading) {
			const total = this.loading.download_mb * 1e6;
			const fetching = !this.kept && this.bytes < total;
			return { kind: 'loading', percent: fetching ? Math.floor((100 * this.bytes) / total) : null };
		}
		if (!this.device) return { kind: 'reading' };
		const crashed = this.plan.some((planned) => planned.passedOver?.outcome === 'tab_died');
		const step = this.next;
		if (!step) return { kind: 'none', crashed };
		const failed = this.tried.findLast((attempt) => attempt.outcome === 'failed')?.step_id ?? null;
		const mb = step.download_mb + this.besideModelMb[step.device];
		return { kind: 'offer', id: step.id, mb, licence: step.licence_url, kept: this.kept, failed, crashed };
	});

	private readonly settings: BrowserChatSettings;
	private readonly record: ChatRecorder;
	private readonly besideModelMb: Record<LadderStep['device'], number>;
	private readonly leaving = new AbortController();
	private cancelling: AbortController | null = null;

	/** `besideModelMb` is what a first answer downloads besides the model: its runtime and search's encoder. */
	constructor(settings: BrowserChatSettings, record: ChatRecorder, besideModelMb: Record<LadderStep['device'], number>) {
		this.settings = settings;
		this.record = record;
		this.besideModelMb = besideModelMb;
	}

	get storiesPerAnswer(): number {
		const per = this.settings.stories_per_answer;
		if (this.ready?.step.device === 'wasm') return per.cpu;
		return this.device?.mobile ? per.phone : per.desktop;
	}

	async read(): Promise<void> {
		const device = await readDeviceReport(navigator);
		this.plan = planModelLadder(this.settings, device, await crashedSteps(this.settings.ladder));
		for (const attempt of listLoadAttempts(this.plan, [])) this.record('curious-chat.model.rejected', attempt);
		await this.findKept();
		this.device = device;
	}

	/** True once the step's model answers. A failed step is kept as tried, so the next one is offered. */
	async load(step: LadderStep): Promise<boolean> {
		// Aborting ends the worker: the reader's Stop during a download, or their leaving the page.
		const abort = new AbortController();
		const leave = () => abort.abort();
		this.leaving.signal.addEventListener('abort', leave, { once: true });
		this.cancelling = abort;
		this.loading = step;
		this.bytes = 0;
		const started = performance.now();
		const elapsed = () => Math.round(performance.now() - started);
		try {
			const { startChatModel } = await import('./start-chat-model');
			const onBytes = (count: number) => (this.bytes = count);
			const worker = await startChatModel(step, this.settings.model_host, onBytes, abort.signal);
			const model = { id: step.id, repo: step.repo, revision: worker.revision, dtype: step.dtype, device: step.device };
			this.tried = [...this.tried, { step_id: step.id, outcome: 'ready', reason: null, ms: elapsed() }];
			this.ready = { step, model, worker };
			this.record('curious-chat.model.loaded', model);
			return true;
		} catch (error) {
			if (!abort.signal.aborted) {
				const attempt = { step_id: step.id, outcome: 'failed' as const, reason: reasonOf(error), ms: elapsed() };
				this.tried = [...this.tried, attempt];
				this.record('curious-chat.model.rejected', attempt);
			}
			await this.findKept();
			return false;
		} finally {
			this.loading = null;
		}
	}

	/** Stops a download in progress; the same step is offered again. */
	cancel(): void {
		if (this.loading) this.cancelling?.abort();
	}

	retryCrashed(): void {
		forgetCrashedSteps();
		location.reload();
	}

	close(): void {
		this.leaving.abort();
		this.ready?.worker.close();
	}

	private async findKept(): Promise<void> {
		this.kept = this.next ? await holdsModel(this.next, this.settings.model_host) : false;
	}
}
