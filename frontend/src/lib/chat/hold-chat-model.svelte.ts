/** Which model does the reader's choice give this visit, and is it loaded? */
import type { BrowserChatSettings, LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
import type { createChatRecorder } from '../../../../packages/curious-chat/src/declare-chat-events';
import type { DeviceReport, ExportedModel, LoadAttempt } from '../../../../packages/curious-chat/src/declare-chat-export';
import { readModelChoice, writeModelChoice } from '../../../../packages/curious-chat/src/keep-model-choice';
import { listModelChoices } from '../../../../packages/curious-chat/src/list-model-choices';
import {
	listLoadAttempts,
	planModelLadder,
	targetStep,
	type PlannedStep
} from '../../../../packages/curious-chat/src/plan-model-ladder';
import { readDeviceReport } from '../../../../packages/curious-chat/src/read-device-report';
import { holdsModel } from './find-kept-model';
import { browserStorage, crashedSteps, forgetCrashedSteps } from './mark-model-loads';
import type { ChatModelWorker } from './start-chat-model';

export type ChatRecorder = ReturnType<typeof createChatRecorder>;

export const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export interface HeldModel {
	step: LadderStep;
	model: ExportedModel;
	worker: ChatModelWorker;
}

/** `mb` is everything a first answer downloads; `percent` is null once only the model's start is left. */
export type ModelStatus =
	| { kind: 'reading' }
	| { kind: 'ready' }
	| { kind: 'offer'; kept: boolean }
	| { kind: 'loading'; name: string; percent: number | null; mb: number }
	| { kind: 'none' };

/** Why the next answer will not come from the model the reader expects. */
export type ModelNotice =
	| { kind: 'stepped_down'; failed: string; next: string }
	| { kind: 'to_processor'; name: string }
	| { kind: 'retry'; name: string; automatic: boolean }
	| { kind: 'crashed'; name: string };

export class HeldChatModel {
	device = $state.raw<DeviceReport | null>(null);
	plan = $state.raw<PlannedStep[]>([]);
	tried = $state.raw<LoadAttempt[]>([]);
	loading = $state.raw<LadderStep | null>(null);
	bytes = $state(0);
	/** Steps whose weights this browser already holds. */
	keptSteps = $state.raw<ReadonlySet<string>>(new Set());
	ready = $state.raw<HeldModel | null>(null);
	/** The reader's stored choice: a model repository, or null for Automatic. */
	private chosen = $state<string | null>(null);
	private failed = $state.raw<ReadonlySet<string>>(new Set());
	/** The load that failed since the reader last chose, which the next answer steps past. */
	private lastFailure = $state.raw<LadderStep | null>(null);

	/** The choice in force: a chosen model this device cannot try gives way to Automatic. */
	choice = $derived(
		this.plan.some((planned) => planned.step.repo === this.chosen && planned.passedOver === null) ? this.chosen : null
	);
	choices = $derived(listModelChoices(this.plan));
	/** What Automatic would load next. */
	automatic = $derived(targetStep(this.plan, this.failed));
	private retryNeeded = $derived(this.choice !== null && targetStep(this.chosenPlan(), this.failed) === null);
	/** The step the next answer uses; a chosen model with no build left starts its builds again. */
	target = $derived(
		this.choice === null
			? this.automatic
			: (targetStep(this.chosenPlan(), this.failed) ?? targetStep(this.chosenPlan(), new Set()))
	);
	attempts = $derived(listLoadAttempts(this.plan, this.tried));
	status = $derived.by((): ModelStatus => {
		if (this.loading) {
			const mb = this.sizeMb(this.loading);
			const fetching = !this.keptSteps.has(this.loading.id) && this.bytes < this.loading.download_mb * 1e6;
			const percent = fetching ? Math.floor(this.bytes / (mb * 1e4)) : null;
			return { kind: 'loading', name: this.loading.name, percent, mb };
		}
		if (!this.device) return { kind: 'reading' };
		if (!this.target) return { kind: 'none' };
		if (this.ready?.step.id === this.target.id) return { kind: 'ready' };
		return { kind: 'offer', kept: this.keptSteps.has(this.target.id) };
	});
	notice = $derived.by((): ModelNotice | null => {
		if (!this.device || this.loading) return null;
		if (this.chosen !== null && this.choice === null) {
			const crashed = this.plan.find(
				({ step, passedOver }) => step.repo === this.chosen && passedOver?.outcome === 'tab_died'
			);
			if (crashed) return { kind: 'crashed', name: crashed.step.name };
		}
		const failed = this.lastFailure;
		const next = this.target;
		if (!failed || !next) return null;
		if (this.retryNeeded) return { kind: 'retry', name: next.name, automatic: this.automatic !== null };
		if (next.repo === failed.repo && next.device === 'wasm') return { kind: 'to_processor', name: next.name };
		return { kind: 'stepped_down', failed: failed.name, next: next.name };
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

	sizeMb(step: LadderStep): number {
		return step.download_mb + this.besideModelMb[step.device];
	}

	async read(): Promise<void> {
		const device = await readDeviceReport(navigator);
		this.chosen = readModelChoice(browserStorage());
		await this.replan(device);
		for (const attempt of listLoadAttempts(this.plan, [])) this.record('curious-chat.model.rejected', attempt);
		this.device = device;
	}

	/** Nothing downloads until the next answer. */
	choose(repo: string | null): void {
		writeModelChoice(browserStorage(), repo);
		this.chosen = repo;
		this.lastFailure = null;
	}

	/** The target's model, loaded if it is not already held; null when it failed to load. */
	async prepare(): Promise<HeldModel | null> {
		const step = this.target;
		if (!step) return null;
		if (this.ready?.step.id !== step.id && !(await this.load(step))) return null;
		return this.ready;
	}

	/** Stops a download in progress; the same step is offered again. */
	cancel(): void {
		if (this.loading) this.cancelling?.abort();
	}

	/** Forgets which loads closed the tab, so their models are offered again. The conversation stays. */
	async retryCrashed(): Promise<void> {
		forgetCrashedSteps();
		if (this.device) await this.replan(this.device);
	}

	close(): void {
		this.leaving.abort();
		this.ready?.worker.close();
	}

	private chosenPlan(): PlannedStep[] {
		return this.plan.filter((planned) => planned.step.repo === this.choice);
	}

	private async replan(device: DeviceReport): Promise<void> {
		this.plan = planModelLadder(this.settings, device, await crashedSteps(this.settings.ladder));
		await this.findKept();
	}

	/** Never two models at once: the held one is closed before the next loads. */
	private async load(step: LadderStep): Promise<boolean> {
		this.ready?.worker.close();
		this.ready = null;
		// A step that already failed is being retried, so every build of its model is open again.
		if (this.failed.has(step.id)) {
			const builds = this.plan.filter((planned) => planned.step.repo === step.repo).map((planned) => planned.step.id);
			this.failed = new Set([...this.failed].filter((id) => !builds.includes(id)));
		}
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
			this.lastFailure = null;
			this.record('curious-chat.model.loaded', model);
			return true;
		} catch (error) {
			if (!abort.signal.aborted) {
				const attempt = { step_id: step.id, outcome: 'failed' as const, reason: reasonOf(error), ms: elapsed() };
				this.tried = [...this.tried, attempt];
				this.failed = new Set([...this.failed, step.id]);
				this.lastFailure = step;
				this.record('curious-chat.model.rejected', attempt);
			}
			return false;
		} finally {
			await this.findKept();
			this.loading = null;
		}
	}

	private async findKept(): Promise<void> {
		const kept = await Promise.all(
			this.plan.map(async ({ step }) => ((await holdsModel(step, this.settings.model_host)) ? step.id : null))
		);
		this.keptSteps = new Set(kept.filter((id) => id !== null));
	}
}
