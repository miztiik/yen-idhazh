<script lang="ts">
	/** Which voice reads, and what does each one still need? */
	import Icon from '$lib/icons/Icon.svelte';
	import type { ReadingState } from '$lib/speech/read-stories-aloud';
	import type { BrowserSpeechConfig } from '@idhazh/common-contracts/config-files/browser-speech-config';

	let {
		reading,
		config,
		onchoose
	}: { reading: ReadingState; config: BrowserSpeechConfig; onchoose: (choice: string) => void } = $props();

	let sheet: HTMLDivElement | undefined = $state();

	const mixed = $derived(reading.choice === 'mix');
	const speaking = $derived(
		reading.fallback ? 'Browser' : (config.voices.find((voice) => voice.id === reading.voice)?.label ?? reading.voice)
	);

	function note(id: string): string {
		const { download } = reading;
		if (download?.voice === id && download.total > 0) return `${Math.round((download.received / download.total) * 100)}%`;
		if (id === reading.voice && !reading.fallback) return 'Reading now';
		const status = reading.voices.find((voice) => voice.id === id);
		return status && !status.ready && status.bytes ? `${Math.round(status.bytes / 1e6)} MB` : '';
	}

	function focusChoice(event: ToggleEvent) {
		if (event.newState === 'open') sheet?.querySelector<HTMLInputElement>('input:checked')?.focus();
	}
	// A tap chooses and closes; arrow keys, whose clicks carry no count, only choose.
	function closeOnTap(event: MouseEvent) {
		if (event.detail > 0) queueMicrotask(() => sheet?.hidePopover());
	}
	// Without preventDefault, Enter lands on the opener as focus returns and reopens the menu.
	function closeOnEnter(event: KeyboardEvent) {
		if (event.key !== 'Enter') return;
		event.preventDefault();
		sheet?.hidePopover();
	}
</script>

<button
	type="button"
	class="voice-button"
	popovertarget="listen-voice-menu"
	aria-label="Voice: {speaking}{mixed && !reading.fallback ? ', Mix on' : ''}. Change voice"
>
	<Icon id={mixed && !reading.fallback ? 'shuffle' : 'user-round'} size={16} />
	<span>{speaking}</span>
</button>

<div
	id="listen-voice-menu"
	class="sheet"
	popover="auto"
	role="dialog"
	aria-labelledby="listen-voice-title"
	bind:this={sheet}
	ontoggle={focusChoice}
>
	<h2 id="listen-voice-title">Voice</h2>
	{#if reading.fallback}
		<p class="meta">Your browser's voice is reading. Pick a voice to try downloading it again.</p>
	{/if}
	<div class="rows" role="radiogroup" aria-labelledby="listen-voice-title">
		{#each [{ id: 'mix', label: 'Mix', hint: `New voice every ${config.mix.min_stories}-${config.mix.max_stories} stories` }, ...config.voices] as voice (voice.id)}
			<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
			<label class={{ checked: reading.choice === voice.id }} onclick={closeOnTap}>
				<input
					type="radio"
					name="listen-voice"
					checked={reading.choice === voice.id}
					onchange={() => onchoose(voice.id)}
					onkeydown={closeOnEnter}
				/>
				<span class="text">
					<span class="name">{voice.label}</span>
					<span class="meta">{voice.hint}</span>
				</span>
				{#if voice.id !== 'mix'}<span class="note">{note(voice.id)}</span>{/if}
			</label>
		{/each}
	</div>
	<p class="meta">Each voice downloads once, about 6 MB, and stays on this device.</p>
</div>

<style>
	.voice-button {
		display: inline-flex;
		align-items: center;
		gap: var(--space-1);
		min-block-size: 2.75rem;
		padding: 0 var(--space-2);
		border: 1px solid var(--color-rule);
		border-radius: var(--radius-full);
		background: transparent;
		color: var(--color-text);
		font-size: var(--text-sm);
		font-weight: 600;
		cursor: pointer;
	}
	.voice-button:hover {
		border-color: var(--color-accent);
		color: var(--color-accent-strong);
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
		padding: var(--space-3) var(--space-3) calc(var(--space-3) + env(safe-area-inset-bottom));
		box-shadow: var(--shadow-lg);
		color: var(--color-text);
		font-size: var(--text-sm);
	}
	.sheet::backdrop {
		background: rgba(0, 0, 0, 0.45);
	}
	h2 {
		margin: 0 var(--space-2) var(--space-2);
		font-size: var(--text-base);
		font-weight: 600;
	}
	label {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 3rem;
		padding-inline: var(--space-2);
		border: 1px solid transparent;
		border-radius: var(--radius-md);
		cursor: pointer;
	}
	label.checked {
		border-color: var(--color-accent);
		background: var(--color-tint-accent);
	}
	label:has(input:focus-visible) {
		box-shadow: var(--shadow-focus);
	}
	input {
		accent-color: var(--color-accent);
		outline: none;
	}
	.text {
		display: flex;
		flex: 1;
		flex-direction: column;
	}
	.name {
		font-weight: 600;
	}
	.meta,
	.note {
		color: var(--color-text-secondary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-variant-numeric: tabular-nums;
	}
	p {
		margin: var(--space-2) var(--space-2) 0;
	}
	@media (min-width: 640px) {
		.sheet {
			inset: auto 0 calc(var(--listen-dock-top, 4rem) + var(--space-2));
			margin-inline: auto;
			inline-size: 22rem;
			border-radius: var(--radius-xl);
		}
		.sheet::backdrop {
			background: transparent;
		}
	}
</style>
