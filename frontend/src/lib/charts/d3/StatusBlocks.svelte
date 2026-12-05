<script lang="ts">
	/** Draw discrete daily runs as dense vertical status blocks on a shared UTC axis. */
	import ChartReadout from '$lib/components/ChartReadout.svelte';
	import { columnPick, pointerReadout, readoutMarks, type Readout } from '$lib/charts/readout';
	import { longDate } from '$lib/format';
	import EmptyState from './EmptyState.svelte';
	import type { EmptyDrawing } from './empty';
	import { absentHatch } from './ordered-colour';
	import { statusBlockStyle } from './status-block-style';
	import {
		blockAtPoint,
		type BlockPattern,
		type StatusBlockItem,
		type StatusBlocksGeometry
	} from './statusBlocks';

	let {
		geometry,
		empty,
		name,
		label,
		width,
		height,
		readout = null,
		readoutMaxShare = 1,
		chosen = 0,
		onPick,
		onHoverItem
	}: {
		geometry: StatusBlocksGeometry | null;
		empty: EmptyDrawing;
		name: string;
		label: string;
		width: number;
		height: number;
		readout?: Readout | null;
		readoutMaxShare?: number;
		chosen?: number;
		onPick?: (column: number) => void;
		onHoverItem?: (item: StatusBlockItem | null) => void;
	} = $props();

	const uid = $props.id();
	const verticalStripeId = `${uid}-stripe-vertical`;
	const diagonalStripeId = `${uid}-stripe-diagonal`;
	const absentHatchId = `${uid}-absent-hatch`;
	const hatch = absentHatch({ degrees: 135, gapPx: 2, linePx: 1 });

	let pointed = $state<number | null>(null);
	const at = $derived(pointed === null ? chosen : pointed);
	const marks = $derived(geometry === null ? [] : readoutMarks(geometry.slots.centres));

	function paintFor(pattern: BlockPattern, fill: string): string {
		if (pattern === 'outline') return 'none';
		if (pattern === 'stripe-vertical') return `url(#${verticalStripeId})`;
		if (pattern === 'stripe-diagonal') return `url(#${diagonalStripeId})`;
		return fill;
	}

	function handlePointerMove(event: PointerEvent) {
		if (geometry === null || onHoverItem === undefined) return;
		const svg = event.currentTarget as SVGSVGElement;
		const box = svg.getBoundingClientRect();
		if (box.width <= 0 || box.height <= 0) return;
		const x = ((event.clientX - box.left) / box.width) * geometry.width;
		const y = ((event.clientY - box.top) / box.height) * geometry.height;
		const colIndex = Math.min(
			geometry.columns.length - 1,
			Math.max(0, Math.floor(x / Math.max(1, geometry.slots.slot)))
		);
		onHoverItem(blockAtPoint(geometry, colIndex, x, y));
	}

	function handlePointerLeave() {
		onHoverItem?.(null);
	}

	function handleKeyDown(event: KeyboardEvent) {
		if (geometry === null || geometry.columns.length === 0) return;
		const last = geometry.columns.length - 1;
		if (event.key === 'Home') {
			event.preventDefault();
			pointed = 0;
			onPick?.(0);
		} else if (event.key === 'End') {
			event.preventDefault();
			pointed = last;
			onPick?.(last);
		} else if (event.key === 'Escape') {
			pointed = null;
			onHoverItem?.(null);
		}
	}
</script>

{#if geometry === null}
	<EmptyState drawing={empty} {height} {width} {name} {label} />
{:else}
	<div class="status-blocks" data-readout-columns={readout === null ? undefined : readout.columns.length}>
		<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (Single keyboard tab stop for day readout.) -->
		<svg
			class="plot"
			viewBox="0 0 {geometry.width} {geometry.height}"
			width={geometry.width}
			height={geometry.height}
			role="group"
			tabindex="0"
			aria-label={label}
			aria-keyshortcuts={geometry.columns.length > 1 ? 'ArrowLeft ArrowRight Home End Enter Escape' : undefined}
			data-chart-type="statusBlocks"
			data-chart-name={name}
			data-pack-mode={geometry.mode}
			onpointermove={handlePointerMove}
			onpointerleave={handlePointerLeave}
			onkeydown={handleKeyDown}
			use:pointerReadout={{
				marks,
				width: geometry.width,
				selected: at,
				onSelect: (column) => {
					pointed = column;
					if (column === null) onHoverItem?.(null);
				},
				hover: { name, readout }
			}}
			use:columnPick={{
				marks,
				width: geometry.width,
				showing: at,
				onPick: (column) => onPick?.(column)
			}}
		>
			<defs>
				<pattern id={verticalStripeId} width="3" height="3" patternUnits="userSpaceOnUse">
					<rect width="3" height="3" fill={statusBlockStyle.deferred.fill} />
					<line x1="2.5" y1="0" x2="2.5" y2="3" stroke="var(--color-surface)" stroke-width="1" />
				</pattern>
				<pattern
					id={diagonalStripeId}
					width="4"
					height="4"
					patternUnits="userSpaceOnUse"
					patternTransform="rotate(45)"
				>
					<rect width="4" height="4" fill={statusBlockStyle.failed.fill} />
					<line x1="3" y1="0" x2="3" y2="4" stroke="var(--color-surface)" stroke-width="1" />
				</pattern>
				<pattern
					id={absentHatchId}
					width={hatch.tile.size}
					height={hatch.tile.size}
					patternUnits="userSpaceOnUse"
					patternTransform={hatch.tile.transform}
				>
					<line
						x1={hatch.gapPx}
						y1="0"
						x2={hatch.gapPx}
						y2={hatch.tile.size}
						stroke={hatch.ink}
						stroke-width={hatch.linePx}
					/>
				</pattern>
			</defs>

			{#each geometry.columns as column (column.date)}
				{#if column.index === at}
					<rect
						x={column.slotLeft}
						y={geometry.plotTop}
						width={column.slotWidth}
						height={geometry.plotHeight}
						fill="var(--color-surface-sunken)"
						data-day-selected="true"
					/>
				{/if}

				{#if column.unavailable}
					<rect
						x={column.slotLeft + 1}
						y={geometry.baseline - 5}
						width={Math.max(2, column.slotWidth - 2)}
						height="4"
						fill="url(#{absentHatchId})"
						stroke="var(--chart-grid)"
						stroke-width="1"
						data-block-unavailable={column.date}
					/>
				{:else}
					{#each column.blocks as block (block.item.id)}
						{#if block.item.pattern === 'outline'}
							<rect
								x={block.x + 0.5}
								y={block.y + 0.5}
								width={Math.max(1, block.width - 1)}
								height={Math.max(1, block.height - 1)}
								fill="none"
								stroke={block.item.fill}
								stroke-width="1"
								data-block-tone={block.item.tone}
							/>
						{:else}
							<rect
								x={block.x}
								y={block.y}
								width={block.width}
								height={block.height}
								fill={paintFor(block.item.pattern, block.item.fill)}
								data-block-tone={block.item.tone}
							/>
						{/if}
					{/each}
					{#if column.cap !== null}
						<rect
							x={column.cap.x}
							y={column.cap.y}
							width={column.cap.width}
							height="2"
							fill="var(--chart-axis)"
							data-block-overflow={column.overflow}
						/>
					{/if}
				{/if}
			{/each}

			<line
				x1="0"
				y1={geometry.baseline + 0.5}
				x2={geometry.width}
				y2={geometry.baseline + 0.5}
				stroke="var(--chart-axis)"
				stroke-width="1"
			/>

			<g class="axis" aria-hidden="true">
				{#each geometry.ticks as tick (tick.column)}
					{@const col = geometry.columns[tick.column - 1]}
					{#if col !== undefined}
						<text
							x={tick.align === 'start' ? 0 : tick.align === 'end' ? geometry.width : col.centre}
							y={geometry.baseline + 16}
							text-anchor={tick.align === 'start' ? 'start' : tick.align === 'end' ? 'end' : 'middle'}
						>
							{tick.text}
						</text>
					{/if}
				{/each}
			</g>
		</svg>

		{#if geometry.compactSlider}
			<label class="compact-days">
				Inspect UTC day
				<input
					type="range"
					min="0"
					max={geometry.columns.length - 1}
					step="1"
					value={chosen}
					aria-valuetext={geometry.columns[chosen] ? longDate(geometry.columns[chosen].date) : undefined}
					oninput={(event) => {
						pointed = null;
						onHoverItem?.(null);
						onPick?.(event.currentTarget.valueAsNumber);
					}}
				/>
			</label>
		{/if}

		{#if readout !== null}
			<ChartReadout
				{readout}
				{at}
				{name}
				maxShare={readoutMaxShare}
				hint=""
				touchHint={!geometry.compactSlider}
			/>
		{/if}
	</div>
{/if}

<style>
	.status-blocks {
		display: grid;
		gap: var(--space-1);
	}
	.plot {
		display: block;
		inline-size: 100%;
		block-size: auto;
	}
	.plot:focus-visible {
		outline: 2px solid var(--color-focus);
		outline-offset: 2px;
	}
	.axis text {
		fill: var(--color-text-secondary);
		font-size: var(--text-xs);
		font-variant-numeric: tabular-nums;
	}
	.compact-days {
		display: grid;
		gap: var(--space-1);
		color: var(--color-text-secondary);
		font-size: var(--console-small-size);
	}
	.compact-days input {
		accent-color: var(--color-accent);
	}
</style>
