<script lang="ts">
	/** How is one step of an answer shown: what it does or did, how long, and what it holds? */
	import type { Snippet } from 'svelte';
	import ChatDots from '$lib/components/ChatDots.svelte';
	import ChatRotatingWord from '$lib/components/ChatRotatingWord.svelte';
	import Icon from '$lib/icons/Icon.svelte';
	import type { IconId } from '$lib/icons/generated';
	import type { TraceMode } from '../../../../packages/curious-chat/src/declare-chat-config';

	let {
		label = '',
		words = null,
		seconds = 5,
		icon = 'check',
		tone = null,
		time = null,
		live = false,
		mode,
		warning = null,
		lines = null,
		version = 0,
		children
	}: {
		label?: string;
		/** While live, the names it takes in turn instead of `label`, each for `seconds`. */
		words?: string[] | null;
		seconds?: number;
		/** What marks it once done, in the colour `--glyph-tone-{tone}`; a green tick when unset. */
		icon?: IconId;
		tone?: number | null;
		/** How long it has run, or took. */
		time?: string | null;
		live?: boolean;
		mode: TraceMode;
		/** Colours the whole line as a warning, so a problem shows while folded. */
		warning?: 'unconfirmed' | 'contradicted' | null;
		/** The lines its content shows before it scrolls; all of it when unset. */
		lines?: number | null;
		/** Changes when the content does, so a live step keeps its newest line in view. */
		version?: string | number;
		children?: Snippet;
	} = $props();

	// What the reader opened or closed stays as they left it.
	let chosen = $state<boolean | null>(null);
	const open = $derived(chosen ?? (mode === 'open' || live));
	// A step that only previews while it runs shows its newest lines, without a scrollbar.
	const preview = $derived(live && mode === 'folded' && chosen === null);
	let box: HTMLDivElement | undefined = $state();
	let clipped = $state(false);
	let pinned = true;
	$effect(() => {
		void version;
		if (!box || !open) return;
		// A live step keeps its newest line in view; a finished one reads from its start.
		if (!live) box.scrollTop = 0;
		else if (pinned) box.scrollTop = box.scrollHeight;
		clipped = box.scrollHeight > box.clientHeight;
	});
</script>

{#snippet head()}
	<span class="mark" aria-hidden="true" style:--tone={tone === null ? null : `var(--glyph-tone-${tone})`}>
		{#if live}<ChatDots />{:else}<Icon id={icon} size={12} />{/if}
	</span>
	<span class="label">{#if live && words}<ChatRotatingWord {words} {seconds} />{:else}{label}{/if}</span>
	{#if time}<span class="time">{time}</span>{/if}
{/snippet}

{#if mode !== 'hidden' && children}
	<details class="chat-disclosure step" class:live class:unconfirmed={warning === 'unconfirmed'}
		class:contradicted={warning === 'contradicted'} {open}>
		<summary
			onclick={(event) => {
				event.preventDefault();
				chosen = !open;
			}}
		>
			{@render head()}
			<span class="chevron" aria-hidden="true"><Icon id="choice-list" size={12} /></span>
		</summary>
		<div
			class="held"
			class:capped={lines !== null}
			class:preview
			class:fade={preview && clipped}
			style:--lines={lines}
			bind:this={box}
			onscroll={() => (pinned = !!box && box.scrollHeight - box.scrollTop - box.clientHeight < 8)}
		>
			{@render children()}
		</div>
	</details>
{:else if live || mode !== 'hidden'}
	<p class="line" class:live>{@render head()}</p>
{/if}

<style>
	.step,
	.line {
		color: var(--color-text-tertiary);
		font-size: var(--text-xs);
		line-height: var(--leading-xs);
		font-variant-numeric: tabular-nums;
	}
	.live {
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--space-2);
		min-block-size: 2rem;
	}
	/* A step is a quiet line in a column; the rule beside its content is the only frame. */
	.step[open] {
		border-color: transparent;
	}
	summary:hover {
		color: var(--color-text);
	}
	/* A folded step is one line: its name is cut short, its time never wraps. */
	summary {
		max-inline-size: 100%;
	}
	.label {
		min-inline-size: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.step[open] .label {
		white-space: normal;
	}
	.mark {
		display: inline-flex;
		flex: none;
		justify-content: center;
		inline-size: 0.75rem;
		color: var(--tone, var(--color-done));
	}
	.time,
	.chevron {
		flex: none;
		white-space: nowrap;
	}
	.time {
		color: var(--color-text-tertiary);
	}
	.unconfirmed summary,
	.unconfirmed .mark {
		color: var(--band-medium);
	}
	.contradicted summary {
		border-radius: var(--radius-md);
		background: var(--tint-bad);
	}
	.contradicted summary,
	.contradicted .mark {
		color: var(--band-low);
	}
	.held {
		margin-inline-start: var(--space-3);
		padding-inline: var(--space-3);
		border-inline-start: 1px solid var(--color-rule-strong);
		color: var(--color-text-secondary);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		overflow-wrap: anywhere;
	}
	.capped {
		max-block-size: calc(var(--lines) * var(--leading-sm));
		overflow: auto;
		scrollbar-width: thin;
		scrollbar-color: var(--color-rule-strong) transparent;
	}
	.preview {
		overflow: hidden;
	}
	.fade {
		mask-image: linear-gradient(transparent, black 1.5rem);
	}
</style>
