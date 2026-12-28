<script lang="ts">
	/** How does a reader send a question, or stop the answer to it? */
	import type { Snippet } from 'svelte';
	import ChatGlyph from '$lib/components/ChatGlyph.svelte';
	import Icon from '$lib/icons/Icon.svelte';

	let {
		value = $bindable(),
		input = $bindable(),
		unavailable,
		blocked,
		working,
		placeholder,
		onsend,
		onstop,
		children
	}: {
		value: string;
		input?: HTMLTextAreaElement;
		/** No model can run here, so there is nothing to ask. */
		unavailable: boolean;
		blocked: boolean;
		working: boolean;
		placeholder: string;
		onsend: () => void;
		onstop: () => void;
		/** What sits in the box beside the send button: the model that will answer. */
		children?: Snippet;
	} = $props();

	// The box grows with its words, so a long question stays in view.
	$effect(() => {
		void value;
		if (!input) return;
		input.style.height = 'auto';
		input.style.height = `${input.scrollHeight}px`;
	});

	function send() {
		if (!working && !blocked && value.trim()) onsend();
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		send();
	}

	// Enter sends and Shift+Enter starts a line; an input method still composing keeps its Enter.
	function pressed(event: KeyboardEvent) {
		if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
		event.preventDefault();
		send();
	}
</script>

<div class="dock">
	<form onsubmit={submit}>
		<!-- A shooting star round the outline while the reader is in the box. -->
		<svg class="beam" aria-hidden="true" focusable="false">
			{#each ['tail', 'glow', 'star'] as part (part)}
				<rect class={part} width="100%" height="100%" rx="21" pathLength="100" />
			{/each}
		</svg>
		<label class="sr-only" for="chat-question">Your question</label>
		<textarea
			id="chat-question"
			rows="1"
			bind:this={input}
			bind:value
			{placeholder}
			autocomplete="off"
			enterkeyhint="send"
			disabled={unavailable}
			onkeydown={pressed}
		></textarea>
		<div class="tools">
			{@render children?.()}
			{#if working}
				<button type="button" class="send stop" aria-label="Stop" onclick={onstop}>
					<Icon id="stop" size={14} />
				</button>
			{:else}
				<button type="submit" class="send" aria-label="Send" disabled={blocked || !value.trim()}>
					<ChatGlyph size={26} />
				</button>
			{/if}
		</div>
	</form>
</div>

<style>
	.dock {
		position: sticky;
		inset-block-end: 0;
		padding-block: var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom));
		background: linear-gradient(transparent, var(--color-bg) var(--space-4));
	}
	form {
		position: relative;
		display: flex;
		flex-direction: column;
		gap: var(--space-1);
		border: 1.5px solid var(--color-rule-strong);
		border-radius: 1.375rem;
		background: var(--color-surface-raised);
		padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
		box-shadow: var(--shadow-md);
	}
	/* While the reader is in the box its outline takes the logo's gradient. */
	form:focus-within {
		border-color: transparent;
		background:
			linear-gradient(var(--color-surface-raised), var(--color-surface-raised)) padding-box,
			var(--gradient-wordmark) border-box;
	}
	textarea {
		box-sizing: border-box;
		inline-size: 100%;
		max-block-size: 10rem;
		resize: none;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font-family: inherit;
		font-size: var(--text-base);
		line-height: var(--leading-base);
		outline: none;
		padding: var(--space-1);
	}
	.tools {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-2);
	}
	.send {
		display: inline-flex;
		flex: none;
		align-items: center;
		justify-content: center;
		inline-size: 2.25rem;
		block-size: 2.25rem;
		margin-inline-start: auto;
		border: 0;
		border-radius: var(--radius-full);
		background: transparent;
		cursor: pointer;
	}
	.send:hover:not(:disabled) {
		background: var(--color-tint-accent);
	}
	.send:disabled {
		filter: grayscale(1);
		opacity: 0.45;
		cursor: default;
	}
	.stop,
	.stop:hover:not(:disabled) {
		background: var(--gradient-wordmark);
		color: var(--color-bg);
	}
	/* The beam's box lies on the outline's centre line, so its stroke runs along the outline. */
	.beam {
		position: absolute;
		inset: -0.75px;
		inline-size: calc(100% + 1.5px);
		block-size: calc(100% + 1.5px);
		overflow: visible;
		opacity: 0;
		pointer-events: none;
	}
	form:focus-within .beam {
		opacity: 1;
	}
	.beam rect {
		--orbit: 4s;
		fill: none;
		stroke: var(--chat-star);
		animation: orbit var(--orbit) linear infinite;
	}
	/* A faint long tail, a brighter short one and the head, each starting further round the path. */
	.beam .tail {
		stroke-width: 1.5;
		stroke-dasharray: 18 82;
		opacity: 0.25;
	}
	.beam .glow {
		stroke-width: 1.5;
		stroke-dasharray: 7 93;
		opacity: 0.65;
		animation-delay: calc(-0.11 * var(--orbit));
	}
	.beam .star {
		stroke-width: 2.5;
		stroke-linecap: round;
		stroke-dasharray: 0.8 99.2;
		filter: drop-shadow(0 0 4px var(--chat-glyph-to)) drop-shadow(0 0 2px var(--chat-glyph-from));
		animation-delay: calc(-0.18 * var(--orbit));
	}
	@keyframes orbit {
		to {
			stroke-dashoffset: -100;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.beam {
			display: none;
		}
	}
	/* A phone docks the box to the bottom edge, so it reads as a bar rather than a floating pill. */
	@media (max-width: 639px) {
		.dock {
			margin-inline: calc(-1 * var(--gutter));
			border-block-start: 1px solid var(--color-rule);
			background: var(--color-bg);
			padding: var(--space-2) var(--gutter) max(var(--space-2), env(safe-area-inset-bottom));
		}
	}
</style>
