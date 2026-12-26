/** Which ladder step's model does this visit hold, and what did loading it take? */
import type { BrowserChatSettings, LadderStep } from '../../../../packages/digest-chat/src/declare-chat-config';
import type { createChatRecorder } from '../../../../packages/digest-chat/src/declare-chat-events';
import type { DeviceReport, ExportedModel, LoadAttempt } from '../../../../packages/digest-chat/src/declare-chat-export';
import {
	listLoadAttempts,
	nextLadderStep,
	planModelLadder,
	type PlannedStep
} from '../../../../packages/digest-chat/src/plan-model-ladder';
import { readDeviceReport } from '../../../../packages/digest-chat/src/read-device-report';
import { crashedSteps, forgetCrashedSteps } from './mark-model-loads';
import type { ChatModelWorker } from './start-chat-model';

export type ChatRecorder = ReturnType<typeof createChatRecorder>;

export const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class HeldChatModel {
	device = $state.raw<DeviceReport | null>(null);
	plan = $state.raw<PlannedStep[]>([]);
	tried = $state.raw<LoadAttempt[]>([]);
	loading = $state.raw<LadderStep | null>(null);
	bytes = $state(0);
	ready = $state.raw<{ step: LadderStep; model: ExportedModel; worker: ChatModelWorker } | null>(null);
	next = $derived(this.ready ? null : nextLadderStep(this.plan, this.tried));
	attempts = $derived(listLoadAttempts(this.plan, this.tried));

	private readonly settings: BrowserChatSettings;
	private readonly record: ChatRecorder;
	private readonly leaving = new AbortController();

	constructor(settings: BrowserChatSettings, record: ChatRecorder) {
		this.settings = settings;
		this.record = record;
	}

	get storiesPerAnswer(): number {
		const per = this.settings.stories_per_answer;
		if (this.ready?.step.device === 'wasm') return per.cpu;
		return this.device?.mobile ? per.phone : per.desktop;
	}

	async read(): Promise<void> {
		this.device = await readDeviceReport(navigator);
		this.plan = planModelLadder(this.settings, this.device, await crashedSteps(this.settings.ladder));
		for (const attempt of listLoadAttempts(this.plan, [])) this.record('digest-chat.model.rejected', attempt);
	}

	/** True once the step's model answers. A failed step is kept as tried, so the next one is offered. */
	async load(step: LadderStep): Promise<boolean> {
		this.loading = step;
		this.bytes = 0;
		const started = performance.now();
		const elapsed = () => Math.round(performance.now() - started);
		try {
			const { startChatModel } = await import('./start-chat-model');
			const onBytes = (count: number) => (this.bytes = count);
			const worker = await startChatModel(step, this.settings.model_host, onBytes, this.leaving.signal);
			const model = { id: step.id, repo: step.repo, revision: worker.revision, dtype: step.dtype, device: step.device };
			this.tried = [...this.tried, { step_id: step.id, outcome: 'ready', reason: null, ms: elapsed() }];
			this.ready = { step, model, worker };
			this.record('digest-chat.model.loaded', model);
			return true;
		} catch (error) {
			if (this.leaving.signal.aborted) return false;
			const attempt = { step_id: step.id, outcome: 'failed' as const, reason: reasonOf(error), ms: elapsed() };
			this.tried = [...this.tried, attempt];
			this.record('digest-chat.model.rejected', attempt);
			return false;
		} finally {
			this.loading = null;
		}
	}

	retryCrashed(): void {
		forgetCrashedSteps();
		location.reload();
	}

	close(): void {
		this.leaving.abort();
		this.ready?.worker.close();
	}
}
