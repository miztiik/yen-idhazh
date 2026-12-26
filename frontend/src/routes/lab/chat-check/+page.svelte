<script lang="ts">
	import { onMount } from 'svelte';
	import { version } from '$app/environment';
	import { crashedSteps, forgetCrashedSteps } from '$lib/chat/mark-model-loads';
	import type { ChatModelWorker } from '$lib/chat/start-chat-model';
	import type { LadderStep } from '../../../../../packages/digest-chat/src/declare-chat-config';
	import { createChatRecorder } from '../../../../../packages/digest-chat/src/declare-chat-events';
	import {
		CHAT_EXPORT_VERSION,
		ChatExportSchema,
		type DeviceReport,
		type ExportedModel,
		type ExportedTurn,
		type LoadAttempt
	} from '../../../../../packages/digest-chat/src/declare-chat-export';
	import {
		listLoadAttempts,
		nextLadderStep,
		planModelLadder,
		type PlannedStep
	} from '../../../../../packages/digest-chat/src/plan-model-ladder';
	import { readDeviceReport } from '../../../../../packages/digest-chat/src/read-device-report';

	// Fixed, so exports from different devices compare. The stories are invented.
	const STORIES = `Answer only from the numbered stories below, and cite a story as [n]. If they do not answer, say so.

[1] City library opens later on Saturdays
The central library will stay open until 9 pm on Saturdays from March, after visits rose by a fifth last year. Sunday hours stay the same.

[2] River bridge loses a lane for six weeks
Repairs to the river bridge start on 3 April. One lane stays open each way at rush hour, and buses keep their normal routes.

[3] Farm tries a wheat that needs less water
A farm outside town grew a new wheat variety on a trial plot. It used about a third less water and gave a slightly smaller harvest.`;
	const QUESTIONS = [
		'When will the library stay open later, and why?',
		'What did the farm find about the new wheat?',
		'Who won the 1998 football World Cup?'
	];
	const ANSWER_TOKENS = 128;

	let { data } = $props();

	let device = $state.raw<DeviceReport | null>(null);
	let plan = $state.raw<PlannedStep[]>([]);
	let tried = $state<LoadAttempt[]>([]);
	let model = $state.raw<ExportedModel | null>(null);
	let turns = $state<ExportedTurn[]>([]);
	let phase = $state<'reading' | 'offer' | 'loading' | 'asking' | 'finished'>('reading');
	let bytes = $state(0);

	const next = $derived(model ? null : nextLadderStep(plan, tried));
	let chat: ChatModelWorker | null = null;
	let record: ReturnType<typeof createChatRecorder>;
	const leaving = new AbortController();

	onMount(() => {
		// Events stay in this tab; the console is the only place they are written.
		record = createChatRecorder((event) => console.info(JSON.stringify(event)));
		void readDevice();
		return () => {
			leaving.abort();
			chat?.close();
		};
	});

	async function readDevice() {
		device = await readDeviceReport(navigator);
		plan = planModelLadder(data.settings, device, await crashedSteps(data.settings.ladder));
		for (const attempt of listLoadAttempts(plan, [])) record('digest-chat.model.rejected', attempt);
		phase = 'offer';
	}

	async function check(step: LadderStep) {
		phase = 'loading';
		bytes = 0;
		const started = performance.now();
		const elapsed = () => Math.round(performance.now() - started);
		try {
			const { startChatModel } = await import('$lib/chat/start-chat-model');
			chat = await startChatModel($state.snapshot(step), data.modelHost, (count) => (bytes = count), leaving.signal);
		} catch (error) {
			if (leaving.signal.aborted) return;
			const attempt = { step_id: step.id, outcome: 'failed' as const, reason: reasonOf(error), ms: elapsed() };
			tried.push(attempt);
			record('digest-chat.model.rejected', attempt);
			phase = 'offer';
			return;
		}
		tried.push({ step_id: step.id, outcome: 'ready', reason: null, ms: elapsed() });
		model = { id: step.id, repo: step.repo, revision: chat.revision, dtype: step.dtype, device: step.device };
		record('digest-chat.model.loaded', model);
		await askAll(chat);
	}

	async function askAll(worker: ChatModelWorker) {
		phase = 'asking';
		for (const question of QUESTIONS) {
			if (leaving.signal.aborted) return;
			const content = `${STORIES}\n\nQuestion: ${question}`;
			turns.push({
				question,
				kind: 'question',
				window: null,
				stories: [],
				prompt: content,
				answer: '',
				memory_answer: null,
				flags: [],
				timings: { first_word_ms: null, prefill_tokens: null, prefill_tps: null, decode_tokens: null, decode_tps: null },
				feedback: null,
				error: null
			});
			const turn = turns[turns.length - 1];
			try {
				const reply = await worker.reply([{ role: 'user', content }], {
					maxNewTokens: ANSWER_TOKENS,
					onText: (text) => (turn.answer += text)
				});
				Object.assign(turn, { prompt: reply.prompt, answer: reply.answer, timings: reply.timings });
				record('digest-chat.answer.completed', $state.snapshot(turn));
			} catch (error) {
				turn.error = reasonOf(error);
				record('digest-chat.answer.failed', $state.snapshot(turn));
			}
		}
		phase = 'finished';
	}

	function save() {
		const exported = ChatExportSchema.parse({
			version: CHAT_EXPORT_VERSION,
			app_build: version,
			model,
			device,
			load_attempts: listLoadAttempts(plan, $state.snapshot(tried)),
			turns: $state.snapshot(turns)
		});
		const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }));
		const link = document.createElement('a');
		link.href = url;
		link.download = `chat-check-${new Date().toISOString().replaceAll(':', '-')}.json`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 60_000);
	}

	function retryCrashed() {
		forgetCrashedSteps();
		location.reload();
	}

	const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
	const megabytes = (count: number) => Math.round(count / 1e6);

	function stateOf({ step, passedOver }: PlannedStep): string {
		if (passedOver) return `Skipped: ${passedOver.reason}.`;
		const attempt = tried.find((one) => one.step_id === step.id);
		if (attempt?.outcome === 'ready') return `Loaded in ${((attempt.ms ?? 0) / 1000).toFixed(1)} s.`;
		if (attempt) return `Failed: ${attempt.reason}`;
		if (step.id !== next?.id) return 'Not needed so far.';
		return phase === 'loading' ? 'Loading now.' : 'Next to try.';
	}
</script>

<svelte:head>
	<title>Chat model check - {data.ui.site_title}</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<section data-surface="reading" class="mt-6 flex flex-col gap-4">
	<h1 class="text-3xl font-semibold text-text">Chat model check</h1>
	<p class="measure text-text-secondary">
		Finds out whether this device can run a model that answers questions about the digest, and how fast. Nothing
		leaves the device unless you save the results and send them yourself.
	</p>

	{#if device}
		<p class="measure text-sm text-text-tertiary">
			This device: {device.mobile ? 'phone or tablet' : 'computer'}; {device.webgpu
				? `WebGPU, ${device.shader_f16 ? 'with' : 'without'} 16-bit floats, ${megabytes(device.max_binding_bytes)} MB per block`
				: 'no WebGPU'}.
		</p>
		<ol class="panel flex flex-col divide-y divide-rule px-4">
			{#each plan as planned (planned.step.id)}
				<li class="py-3">
					<p class="font-semibold text-text">{planned.step.repo}</p>
					<p class="text-sm text-text-secondary">
						On the {planned.step.device === 'webgpu' ? 'GPU' : 'CPU'}, {planned.step.dtype} weights, {planned.step
							.download_mb} MB.
						<a class="text-accent underline" href={planned.step.licence_url} rel="noreferrer">Licence</a>
					</p>
					<p class="text-sm text-text-tertiary">{stateOf(planned)}</p>
				</li>
			{/each}
		</ol>
	{:else}
		<p class="text-text-secondary">Reading this device&hellip;</p>
	{/if}

	{#if phase === 'offer' && next}
		<div>
			<button type="button" class="check-button" onclick={() => void check(next)}>
				Download {next.download_mb} MB and check {next.id}
			</button>
			<p class="mt-2 text-sm text-text-tertiary">
				Plus about {data.runtimeMb[next.device]} MB of model runtime from this site. What this browser has already kept
				is not downloaded again.
			</p>
		</div>
	{:else if phase === 'loading' && next}
		<p role="status" class="text-text-secondary">
			{bytes < next.download_mb * 1e6
				? `Loading. Downloaded ${megabytes(bytes)} of up to ${next.download_mb} MB.`
				: 'Downloaded. Starting the model.'}
		</p>
	{:else if phase === 'offer'}
		<p role="status" class="text-text">No model can run on this device.</p>
	{/if}

	{#if plan.some((planned) => planned.passedOver?.outcome === 'tab_died')}
		<div>
			<button type="button" class="check-button" onclick={retryCrashed}>Forget the crash and try again</button>
		</div>
	{/if}

	{#each turns as turn (turn.question)}
		<article class="panel p-4">
			<h2 class="font-semibold text-text">{turn.question}</h2>
			<p class="measure mt-2 whitespace-pre-wrap text-text">{turn.answer || '\u2026'}</p>
			{#if turn.error}<p class="mt-2 text-sm text-text-secondary">Failed: {turn.error}</p>{/if}
			{#if turn.timings.first_word_ms !== null}
				<p class="mt-2 text-sm text-text-tertiary">
					First word after {(turn.timings.first_word_ms / 1000).toFixed(1)} s; {turn.timings.decode_tps ?? '-'} tokens a
					second.
				</p>
			{/if}
		</article>
	{/each}

	{#if device && (phase === 'offer' || phase === 'finished')}
		<div>
			<button type="button" class="check-button" onclick={save}>Save the results</button>
		</div>
	{/if}
</section>

<style>
	.check-button {
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-lg);
		background: var(--color-surface);
		padding: var(--space-2) var(--space-4);
		font-weight: 600;
		color: var(--color-accent-strong);
		cursor: pointer;
	}
	.check-button:hover {
		border-color: var(--color-accent);
	}
</style>
