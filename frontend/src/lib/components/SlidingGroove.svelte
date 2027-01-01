<script module lang="ts">
	/** Render a neutral recessed StoneGroove radio track with a single GPU-composited sliding thumb. */
	export interface SlidingGrooveOption<V extends string | number = string | number> {
		readonly value: V;
		readonly label: string;
		readonly accessibleLabel?: string;
		readonly windowPreset?: number;
	}
</script>

<script lang="ts" generics="T extends string | number">
	let {
		options,
		value,
		name,
		ariaLabel = null,
		title = null,
		disabled = false,
		fullWidth = false,
		mono = false,
		size = 'compact',
		onChange
	}: {
		options: readonly SlidingGrooveOption<T>[];
		value: T | null;
		name: string;
		ariaLabel?: string | null;
		title?: string | null;
		disabled?: boolean;
		fullWidth?: boolean;
		mono?: boolean;
		size?: 'compact' | 'comfortable';
		onChange: (value: T) => void;
	} = $props();

	const activeIdx = $derived(
		value === null ? -1 : options.findIndex((option) => option.value === value)
	);
</script>

<div
	class="sliding-groove"
	class:disabled
	class:full-width={fullWidth}
	class:mono
	data-sliding-groove
	data-groove-size={size}
	role={ariaLabel ? 'radiogroup' : undefined}
	aria-label={ariaLabel ?? undefined}
	title={title ?? undefined}
	style:--count={Math.max(1, options.length)}
	style:--active-idx={Math.max(0, activeIdx)}
>
	{#if activeIdx >= 0}
		<span class="sliding-thumb" data-sliding-thumb aria-hidden="true"></span>
	{/if}
	{#each options as option, index (option.value)}
		{@const selected = option.value === value}
		<label
			class="sliding-option"
			data-sliding-option
			data-window-preset={option.windowPreset}
			data-selected={selected}
		>
			<input
				class="sliding-input"
				type="radio"
				{name}
				value={option.value}
				checked={selected}
				tabindex={value === null && index > 0 ? -1 : undefined}
				{disabled}
				onchange={() => onChange(option.value)}
			/>
			<span class="sliding-shown" aria-hidden={option.accessibleLabel ? 'true' : undefined}>{option.label}</span>
			{#if option.accessibleLabel}
				<span class="sr-only">{option.accessibleLabel}</span>
			{/if}
		</label>
	{/each}
</div>

<style>
	.sliding-groove {
		--pad: 3px;
		position: relative;
		display: inline-grid;
		grid-template-columns: repeat(var(--count), minmax(0, 1fr));
		align-items: stretch;
		padding: var(--pad);
		border-radius: var(--radius-full);
		background: var(--console-groove-bg, #11110f);
		border: 1px solid var(--console-groove-border, #2c2c27);
		box-shadow: var(
			--console-groove-shadow,
			inset 0 2px 4px rgba(0, 0, 0, 0.65),
			inset 0 1px 1px rgba(0, 0, 0, 0.45)
		);
	}

	:global([data-theme='light']) .sliding-groove {
		background: var(--console-groove-bg, #e2dfd6);
		border-color: var(--console-groove-border, #d0cabe);
		box-shadow: var(
			--console-groove-shadow,
			inset 0 1.5px 3px rgba(37, 37, 31, 0.14),
			inset 0 1px 1px rgba(37, 37, 31, 0.08)
		);
	}

	.sliding-groove.full-width {
		display: grid;
		inline-size: 100%;
	}

	.sliding-groove.disabled {
		opacity: 0.65;
	}

	.sliding-thumb {
		position: absolute;
		inset-block: var(--pad);
		inset-inline-start: var(--pad);
		width: calc((100% - 2 * var(--pad)) / var(--count));
		border-radius: var(--radius-full);
		background: var(--console-knob-bg, linear-gradient(180deg, #32322d 0%, #282824 100%));
		box-shadow: var(
			--console-knob-shadow,
			0 1px 3px rgba(0, 0, 0, 0.55),
			0 0 0 1px rgba(240, 237, 229, 0.12),
			inset 0 1px 0 rgba(240, 237, 229, 0.14)
		);
		transform: translate3d(calc(var(--active-idx) * 100%), 0, 0);
		transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
		pointer-events: none;
		z-index: 0;
	}

	:global([data-theme='light']) .sliding-thumb {
		background: var(--console-knob-bg, linear-gradient(180deg, #ffffff 0%, #f9f7f2 100%));
		box-shadow: var(
			--console-knob-shadow,
			0 1px 2px rgba(37, 37, 31, 0.14),
			0 0 0 1px rgba(37, 37, 31, 0.06),
			inset 0 1px 0 rgba(255, 255, 255, 0.9)
		);
	}

	.sliding-option {
		position: relative;
		z-index: 1;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-block-size: 1.85rem;
		padding: 0.22rem 0.65rem;
		border-radius: var(--radius-full);
		color: var(--console-groove-ink, #a8a296);
		font-size: var(--console-small-size, var(--text-xs));
		line-height: 1;
		font-weight: 500;
		white-space: nowrap;
		cursor: pointer;
		user-select: none;
		transition: color 180ms var(--ease-standard, ease);
	}

	.sliding-groove.mono .sliding-option {
		min-inline-size: 2.35rem;
		padding-inline: 0.5rem;
		font-family: var(--font-data);
		font-variant-numeric: tabular-nums;
	}

	.sliding-groove[data-groove-size='comfortable'] .sliding-option {
		min-block-size: 2.25rem;
		min-inline-size: 0;
		padding: 0.3rem 0.35rem;
		font-size: 0.8125rem;
	}

	:global([data-theme='light']) .sliding-option {
		color: var(--console-groove-ink, #434038);
	}

	.sliding-option[data-selected='true'] {
		color: var(--console-knob-ink, #f5f2ea);
		font-weight: 600;
	}

	:global([data-theme='light']) .sliding-option[data-selected='true'] {
		color: var(--console-knob-ink, #1c1c17);
	}

	.sliding-option:has(.sliding-input:disabled) {
		cursor: default;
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
		.sliding-groove:not([data-groove-size='comfortable']) .sliding-option {
			min-block-size: var(--console-control-min-height, 2.75rem);
			padding: 0.22rem 0.52rem;
			font-size: 0.75rem;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.sliding-thumb,
		.sliding-option {
			transition: none;
		}
	}
</style>
