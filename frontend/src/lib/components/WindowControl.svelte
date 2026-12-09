<script lang="ts">
	/** Choose the shared console window from a recessed Span-Depth sliding capsule groove.
	 * Null leaves every preset unchecked for a custom span. The visible D suffix
	 * is expanded in each accessible name.
	 */
	import { plural } from '$lib/format';

	let {
		days,
		presets,
		busy = false,
		ready = false,
		statusId = null,
		compact = false,
		onChange
	}: {
		days: number | null;
		presets: readonly number[];
		busy?: boolean;
		/** False until a browser has run. The control does nothing before that,
		 * so it says so instead of accepting a click it cannot honour. */
		ready?: boolean;
		statusId?: string | null;
		/** Fill the mobile top-bar second row cleanly when rendered in the console header. */
		compact?: boolean;
		onChange: (days: number) => void;
	} = $props();

	const activeIdx = $derived(days === null ? -1 : presets.indexOf(days));
</script>

<fieldset
	class="window-control"
	data-window-control
	data-window-compact={compact ? 'true' : undefined}
	data-window-days={days ?? undefined}
	data-window-busy={busy ? 'true' : 'false'}
	aria-busy={busy}
	aria-describedby={statusId ?? undefined}
>
	<legend class="sr-only">Days shown</legend>
	<div
		class="sliding-groove"
		data-sliding-groove
		style:--count={Math.max(1, presets.length)}
		style:--active-idx={Math.max(0, activeIdx)}
	>
		{#if activeIdx >= 0}
			<span class="sliding-thumb" data-sliding-thumb aria-hidden="true"></span>
		{/if}
		{#each presets as preset, index (preset)}
			<label
				class="sliding-option"
				data-window-preset={preset}
				data-sliding-option
				data-selected={preset === days}
			>
				<input
					class="sliding-input"
					type="radio"
					name="console-window"
					value={preset}
					checked={preset === days}
					tabindex={days === null && index > 0 ? -1 : undefined}
					disabled={!ready}
					onchange={() => onChange(preset)}
				/>
				<span class="sliding-shown" aria-hidden="true">{preset}D</span>
				<span class="sr-only">{plural(preset, 'day', 'days')}</span>
			</label>
		{/each}
	</div>
</fieldset>

<style>
	.window-control {
		min-inline-size: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.sliding-groove {
		--pad: 3px;
		position: relative;
		display: grid;
		grid-template-columns: repeat(var(--count), minmax(0, 1fr));
		align-items: stretch;
		padding: var(--pad);
		border-radius: var(--radius-full);
		background: var(--console-groove-bg, linear-gradient(90deg, #171a1f 0%, #1c2433 50%, #24334d 100%));
		box-shadow: var(--console-groove-shadow, inset 0 2px 5px rgba(0, 0, 0, 0.78), inset 0 1px 2px rgba(0, 0, 0, 0.65));
		border: 1px solid color-mix(in srgb, var(--color-rule-strong) 45%, transparent);
	}

	:global([data-theme='light']) .sliding-groove {
		background: var(--console-groove-bg, linear-gradient(90deg, #e5eaf3 0%, #d4dff0 50%, #becfe8 100%));
		box-shadow: var(--console-groove-shadow, inset 0 2px 5px rgba(37, 37, 31, 0.22), inset 0 1px 2px rgba(37, 37, 31, 0.14));
	}

	.sliding-thumb {
		position: absolute;
		inset-block: var(--pad);
		inset-inline-start: var(--pad);
		width: calc((100% - 2 * var(--pad)) / var(--count));
		border-radius: var(--radius-full);
		background: var(--console-knob-bg, linear-gradient(180deg, #f3f1ec 0%, #dedbd3 100%));
		box-shadow: var(--console-knob-shadow, 0 1px 3px rgba(0, 0, 0, 0.55), 0 1px 1px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.75));
		transform: translateX(calc(var(--active-idx) * 100%));
		transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
		pointer-events: none;
		z-index: 0;
	}

	:global([data-theme='light']) .sliding-thumb {
		background: var(--console-knob-bg, linear-gradient(180deg, #ffffff 0%, #f3f1eb 100%));
		box-shadow: var(--console-knob-shadow, 0 1px 3px rgba(37, 37, 31, 0.24), 0 1px 1px rgba(37, 37, 31, 0.14), inset 0 1px 0 rgba(255, 255, 255, 0.95));
	}

	.sliding-option {
		position: relative;
		z-index: 1;
		display: flex;
		align-items: center;
		justify-content: center;
		min-block-size: 1.85rem;
		min-inline-size: 2.35rem;
		padding: 0.2rem 0.5rem;
		border-radius: var(--radius-full);
		color: var(--console-groove-ink, #d0d8e6);
		font-family: var(--font-data);
		font-size: var(--console-small-size, var(--text-xs));
		line-height: 1;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		cursor: pointer;
		user-select: none;
		transition: color 180ms var(--ease-standard, ease);
	}

	:global([data-theme='light']) .sliding-option {
		color: var(--console-groove-ink, #2a3342);
	}

	.sliding-option[data-selected='true'] {
		color: var(--console-knob-ink, #181815);
		font-weight: 600;
	}

	.sliding-option:has(.sliding-input:disabled) {
		cursor: default;
		opacity: 0.55;
	}

	.sliding-option:has(.sliding-input:focus-visible) {
		outline: 2px solid var(--color-focus);
		outline-offset: 1px;
	}

	.sliding-input {
		position: absolute;
		width: 1px;
		height: 1px;
		margin: -1px;
		overflow: hidden;
		clip-path: inset(50%);
	}

	@media (max-width: 639px) {
		.window-control[data-window-compact='true'] {
			inline-size: 100%;
		}

		.window-control[data-window-compact='true'] .sliding-groove {
			inline-size: 100%;
		}

		.window-control[data-window-compact='true'] .sliding-option {
			min-block-size: 2.2rem;
			min-inline-size: 0;
			padding: 0.3rem 0.25rem;
			font-size: 0.8125rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sliding-thumb,
		.sliding-option {
			transition: none;
		}
	}
</style>