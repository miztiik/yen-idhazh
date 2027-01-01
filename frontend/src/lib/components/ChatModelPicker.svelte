<script lang="ts">
	/** Which model will answer, and what does it still need? */
	import { base } from '$app/paths';
	import type { HeldChatModel } from '$lib/chat/hold-chat-model.svelte';
	import { downloadSize } from '$lib/format';
	import Icon from '$lib/icons/Icon.svelte';
	import type { LadderStep } from '../../../../packages/curious-chat/src/declare-chat-config';
	import type { ModelChoice } from '../../../../packages/curious-chat/src/list-model-choices';

	let { held }: { held: HeldChatModel } = $props();

	let sheet: HTMLDivElement | undefined = $state();

	const status = $derived(held.status);
	const choices = $derived(held.choices);
	const single = $derived(choices.length === 1);
	const onProcessor = $derived(choices.length > 0 && choices.every((choice) => choice.step.device === 'wasm'));
	const notice = $derived(held.notice);
	// A model that closed the tab has no build left to try, so only forgetting that brings it back.
	const stuck = $derived(status.kind === 'none' ? choices.find((choice) => choice.crashed) : undefined);

	const download = (step: LadderStep) =>
		held.isKept(step) ? 'Downloaded' : `${downloadSize(held.sizeMb(step))} download`;
	const describe = (choice: ModelChoice) =>
		!choice.usable
			? 'Closed this tab last time'
			: download(choice.step) + (choice.slower && !held.isKept(choice.step) ? ' \u00b7 slower' : '');

	function focusChoice(event: ToggleEvent) {
		if (event.newState === 'open') sheet?.querySelector<HTMLInputElement>('input:checked')?.focus();
	}
	// A tap chooses and closes; arrow keys, whose clicks carry no count, only choose.
	function closeOnTap(event: MouseEvent) {
		if (event.detail > 0) queueMicrotask(() => sheet?.hidePopover());
	}
	// Kept off the form around the picker, which Enter on a choice would otherwise send.
	function closeOnEnter(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		sheet?.hidePopover();
	}
</script>

{#if notice}
	<p class="note" role="status">
		{#if notice.kind === 'fell_back'}
			{#if notice.toProcessor}
				{notice.failed} couldn't run on the graphics chip, so it runs on the processor, which is slower.
			{:else}
				{notice.failed} couldn't run here, so this page now uses {notice.used}.
			{/if}
		{:else if notice.kind === 'stepped_down'}
			{notice.failed} couldn't run here. Send again to try {notice.next}.
		{:else if notice.kind === 'to_processor'}
			{notice.name} couldn't run on the graphics chip. Send again to try it on the processor, which is slower.
		{:else if notice.kind === 'retry'}
			{notice.name} couldn't run here. Send again to retry.
			{#if notice.automatic}
				<button type="button" class="pill" onclick={() => held.choose(null)}>Use Automatic</button>
			{/if}
		{:else}
			{notice.name} closed this tab last time, so Automatic is on.
			<button type="button" class="pill" onclick={() => held.retryCrashed()}>Try it again</button>
		{/if}
	</p>
{/if}

{#if status.kind === 'loading'}
	<p
		class="pill progress"
		style:--progress="{status.percent ?? 100}%"
		role="progressbar"
		aria-label="Downloading {status.name}"
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={status.percent ?? undefined}
	>
		{status.percent === null
			? `Starting ${status.name}`
			: `Downloading ${status.name} \u00b7 ${status.percent}% of ${downloadSize(status.mb)}`}
	</p>
	<p class="sr-only" role="status">
		{status.percent === null ? `Starting ${status.name}` : `Downloading ${status.name}`}
	</p>
{:else if status.kind === 'none'}
	<p class="note" role="status">This device can't run a model. <a href="{base}/archive/">Search the archive</a></p>
	{#if stuck}
		<button type="button" class="pill" onclick={() => held.retryCrashed()}>Try {stuck.name} again</button>
	{/if}
{:else if status.kind !== 'reading' && held.target}
	{@const target = held.target}
	{@const kept = status.kind === 'ready' || held.isKept(target)}
	{#if !(single && kept && !choices[0].crashed)}
		<button type="button" class="chip" popovertarget="chat-model-picker">
			{#if !kept}<Icon id="download" size={14} />{/if}
			<span>
				Model: {single || held.choice ? '' : 'Automatic \u00b7 '}{target.name}{#if !kept}{` \u00b7 ${downloadSize(held.sizeMb(target))}`}<span
						class="sr-only"
					>
						download</span
					>{/if}
			</span>
			{#if !single}<Icon id="choice-list-up" size={14} />{/if}
		</button>
	{/if}
{/if}

<div
	id="chat-model-picker"
	class="sheet"
	popover="auto"
	role="dialog"
	bind:this={sheet}
	ontoggle={focusChoice}
	aria-labelledby="chat-model-title"
>
	<div class="head">
		<h2 id="chat-model-title">{single ? choices[0].name : 'Model'}</h2>
		<button type="button" class="done" popovertarget="chat-model-picker" popovertargetaction="hide">Done</button>
	</div>
	{#if single}
		<p class="sub">The only model this device can run. It downloads once.</p>
		{#if choices[0].crashed}
			<button type="button" class="pill" onclick={() => held.retryCrashed()}>Try again</button>
		{/if}
		<a class="licence" href={choices[0].step.licence_url} target="_blank" rel="noopener noreferrer">Model licence</a>
	{:else}
		<p class="sub">Nothing downloads until you send a question. Each model downloads once.</p>
		<div class="rows" role="radiogroup" aria-labelledby="chat-model-title">
			<div class={['row', { checked: held.choice === null }]}>
				<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
				<label onclick={closeOnTap}>
					<input
						type="radio"
						name="chat-model"
						checked={held.choice === null}
						onchange={() => held.choose(null)}
						onkeydown={closeOnEnter}
					/>
					<span class="text">
						<span class="name">Automatic</span>
						<span class="meta">
							{#if held.automatic}
								Uses {held.automatic.name} &middot; {download(held.automatic)}
							{:else}
								No model left to try
							{/if}
						</span>
					</span>
				</label>
			</div>
			{#each choices as choice (choice.repo)}
				<div class={['row', { checked: held.choice === choice.repo }]}>
					<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
					<label onclick={closeOnTap}>
						<input
							type="radio"
							name="chat-model"
							checked={held.choice === choice.repo}
							disabled={!choice.usable}
							onchange={() => held.choose(choice.repo)}
							onkeydown={closeOnEnter}
						/>
						<span class="text">
							<span class="name">{choice.name}</span>
							<span class="meta">{describe(choice)}</span>
							{#if choice.step.note}<span class="meta">{choice.step.note}</span>{/if}
						</span>
					</label>
					{#if choice.crashed}
						<button type="button" class="pill" onclick={() => held.retryCrashed()}>Try again</button>
					{/if}
					<a
						class="licence"
						href={choice.step.licence_url}
						target="_blank"
						rel="noopener noreferrer"
						aria-label="Licence for {choice.name}">Licence</a
					>
				</div>
			{/each}
		</div>
	{/if}
	{#if onProcessor}<p class="sub">Answers are slow on this device.</p>{/if}
</div>

<style>
	.note,
	.pill,
	.chip {
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		color: var(--color-text-secondary);
	}
	.note a {
		color: var(--color-accent);
		text-decoration: underline;
	}
	.pill,
	.chip {
		display: inline-flex;
		align-items: center;
		gap: var(--space-2);
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: var(--color-surface);
		padding: var(--space-1) var(--space-3);
		font-variant-numeric: tabular-nums;
	}
	button.pill,
	.chip {
		cursor: pointer;
	}
	.chip {
		position: relative;
		min-block-size: 2rem;
	}
	/* A taller tap area than the chip draws. */
	.chip::after {
		content: '';
		position: absolute;
		inset: -6px 0;
	}
	.chip:hover {
		border-color: var(--color-accent);
	}
	.progress {
		min-inline-size: 12rem;
		background: linear-gradient(90deg, var(--color-tint-accent) var(--progress), var(--color-surface) var(--progress));
	}
	.sheet {
		position: fixed;
		inset: auto 0 0;
		margin: 0;
		inline-size: 100%;
		max-inline-size: 100%;
		max-block-size: 72dvh;
		overflow-y: auto;
		overscroll-behavior: contain;
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--radius-xl) var(--radius-xl) 0 0;
		background: var(--color-surface-raised);
		padding: var(--space-3) var(--space-4) calc(var(--space-4) + env(safe-area-inset-bottom));
		box-shadow: var(--shadow-lg);
		color: var(--color-text);
		font-size: var(--text-sm);
	}
	.sheet::backdrop {
		background: rgba(0, 0, 0, 0.45);
	}
	:global([data-theme='dark']) .sheet {
		color-scheme: dark;
	}
	:global([data-theme='light']) .sheet {
		color-scheme: light;
	}
	.head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-2);
	}
	h2 {
		margin: 0;
		font-size: var(--text-base);
		font-weight: 600;
	}
	.done {
		min-block-size: 2.25rem;
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: transparent;
		padding-inline: var(--space-3);
		color: var(--color-text);
		cursor: pointer;
	}
	.sub {
		margin-block: var(--space-2);
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
	}
	.rows {
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
	}
	.row {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.75rem;
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		padding-inline: var(--space-2);
	}
	.row.checked {
		border-color: var(--color-accent);
		background: var(--color-tint-accent);
	}
	.row:has(input:focus-visible) {
		box-shadow: var(--shadow-focus);
	}
	label {
		display: flex;
		flex: 1;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2.75rem;
		cursor: pointer;
	}
	label:has(input:disabled) {
		cursor: default;
	}
	input {
		accent-color: var(--color-accent);
		outline: none;
	}
	.text {
		display: flex;
		flex-direction: column;
	}
	.name {
		font-weight: 600;
	}
	.meta {
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-variant-numeric: tabular-nums;
	}
	.licence {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		text-decoration: underline;
	}
	@media (min-width: 640px) {
		/* Just above its chip, which sits in the box at the left edge of the centred column. */
		.sheet {
			inset: auto auto calc(3.75rem + env(safe-area-inset-bottom))
				max(var(--gutter), (100vw - var(--frame-reading)) / 2 + var(--gutter));
			inline-size: 22rem;
			border-radius: var(--radius-xl);
		}
		.sheet::backdrop {
			background: transparent;
		}
		.done {
			display: none;
		}
	}
</style>
