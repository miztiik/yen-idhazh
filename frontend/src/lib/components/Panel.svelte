<script lang="ts">
	/** Group one console question and its evidence on a neutral surface with shared panel states. */
	import { setContext, type Snippet } from 'svelte';
	import EmptyState from '$lib/charts/d3/EmptyState.svelte';
	import { recordEmptyState } from '$lib/charts/d3/empty';
	import HorizonBeam from '$lib/components/HorizonBeam.svelte';
	import Reserved from '$lib/components/Reserved.svelte';
	import PanelActions from '$lib/components/PanelActions.svelte';
	import ChartMethod from '$lib/components/ChartMethod.svelte';
	import { providePanelControlSource, usePanelControls, type PanelControls } from '$lib/console/panel-controls';
	import { panelHorizonActive } from '$lib/console/waiting';

	export type PanelRecordState =
		| 'ready'
		| 'ok'
		| 'loading'
		| 'quiet'
		| 'missing'
		| 'unreachable'
		| 'refused';

	export interface PanelReserved {
		readonly width: number;
		readonly height: number;
		readonly phoneHeight?: number;
		readonly name?: string;
		readonly label?: string;
		readonly kind?: string;
		readonly record?: boolean;
		readonly emptyStyle?: 'reserved' | 'empty';
		readonly missingNote?: string;
	}

	let {
		title,
		glyph = null,
		id = null,
		anchor = null,
		note = null,
		tone = 'neutral',
		wide = false,
		heading = 'h2',
		verdict = false,
		question = null,
		comparison = null,
		modelRule = null,
		windowed = null,
		state: recordState = 'ready',
		loading = false,
		retry = null,
		coverage = null,
		partialNotes = [],
		reserved = null,
		intro = null,
		scriptless = null,
		actions = null,
		actionsOnTitle = false,
		filters = null,
		headline = null,
		controls,
		chartHeading = false,
		titleHelp = null,
		help = [],
		children
	}: {
		title: string;
		glyph?: Snippet | null;
		/** The id `console.panel_groups` places this panel under. It is what a
		 * check holds the page to: the title is prose, and a row that rewrites
		 * prose would otherwise move every address with it. */
		id?: string | null;
		anchor?: string | null;
		note?: string | null;
		/** The hue of what the panel means, never of how important it looks. */
		tone?: 'neutral' | 'info' | 'good' | 'warn' | 'bad';
		/** Set where the content is a table or a chart that needs the full frame. */
		wide?: boolean;
		/** Which level the title takes. A panel under a group heading is an `h3`
		 * below that heading's `h2`, so the outline says what contains what
		 * instead of drawing every title at one weight. */
		heading?: 'h2' | 'h3';
		/** Set on the one panel that verdicts the rest of its route. It sits
		 * first, so an operator reads whether to trust the readings before he
		 * reads ten of them. */
		verdict?: boolean;
		question?: string | null;
		comparison?: string | null;
		modelRule?: { readonly name: string; readonly reason: string } | null;
		windowed?: { readonly name: string; readonly days: number } | null;
		state?: PanelRecordState;
		/** Keep the panel's top-edge HorizonBeam sweeping while initial or partial reads are active. */
		loading?: boolean;
		retry?: (() => void) | null;
		coverage?: Snippet | null;
		partialNotes?: readonly string[];
		reserved?: PanelReserved | null;
		intro?: Snippet | null;
		scriptless?: Snippet | null;
		/** Optional controls that act on the panel as a whole. */
		actions?: Snippet | null;
		/** Keep actions beside the title when there is no separate headline or filter. */
		actionsOnTitle?: boolean;
		/** Choices that narrow what the panel draws; they open its control line. */
		filters?: Snippet | null;
		/** The headline figure of a panel without filters; it shares the control line. */
		headline?: Snippet | null;
		controls?: PanelControls;
		/** The shared chart title and description typography. */
		chartHeading?: boolean;
		titleHelp?: Snippet | null;
		/** How to read the panel, one paragraph each, behind the title's information button. */
		help?: readonly string[];
		children?: Snippet;
	} = $props();

	const normalizedState = $derived(recordState === 'ok' ? 'ready' : recordState);
	const controlsFor = usePanelControls();
	let controlSource = $state.raw<(() => PanelControls | undefined) | undefined>(undefined);
	providePanelControlSource((read) => {
		controlSource = read;
		return () => { if (controlSource === read) controlSource = undefined; };
	});
	const panelControls = $derived(controls ?? (id === null ? undefined : controlsFor?.(id)) ?? controlSource?.());
	const showPanelControls = $derived(panelControls?.refresh !== undefined || !!panelControls?.queries?.length);
	const panelLoading = $derived(loading || normalizedState === 'loading');
	setContext(panelHorizonActive, () => panelLoading);
	// A panel with help says its loading state inside the reserved box, so no line comes and goes.
	const resolvedNote = $derived(
		note ??
			(help.length === 0 && reserved !== null && reserved.emptyStyle !== 'empty' && normalizedState !== 'ready'
				? normalizedState === 'loading'
					? 'Loading the published record for this comparison.'
					: 'The published record has no usable answer for this comparison.'
				: null)
	);
	const resolvedQuestion = $derived(question ?? (verdict ? 'is it working' : undefined));
	const reservedName = $derived(reserved?.name ?? id ?? '');
	const reservedLabel = $derived(reserved?.label ?? title);
	const contentReady = $derived(normalizedState === 'ready' || reserved === null);
	const hasControlLine = $derived((actions !== null && !actionsOnTitle) || filters !== null || headline !== null);
</script>

{#snippet headingText()}
	<svelte:element this={heading} class="panel-title" class:has-glyph={glyph !== null}>
		{#if glyph}{@render glyph()}{/if}
		{title}
	</svelte:element>
{/snippet}

{#snippet actionBar()}
	{#if actions || showPanelControls}
		<div class="panel-actions" class:has-group={actions !== null}>
			{#if actions}<div class="panel-action-group">{@render actions()}</div>{/if}
			{#if panelControls !== undefined && showPanelControls}<PanelActions controls={panelControls} {title} />{/if}
		</div>
	{/if}
{/snippet}

<section
	class="panel-block"
	id={anchor ?? undefined}
	data-console-panel={title}
	data-console-panel-id={id ?? undefined}
	data-tone={tone}
	data-chart-heading={chartHeading ? '' : undefined}
	data-panel-verdict={verdict ? 'route' : undefined}
	data-panel-question={resolvedQuestion}
	data-comparison={comparison ?? undefined}
	data-model-rule={modelRule ? 'no' : undefined}
	data-model-rule-name={modelRule?.name}
	data-model-rule-none={modelRule?.reason}
	data-windowed={windowed?.name}
	data-window-days={windowed?.days}
	data-panel-record-state={normalizedState !== 'ready' ? normalizedState : undefined}
	data-panel-loading={panelLoading ? 'true' : undefined}
	class:wide
>
	<HorizonBeam active={panelLoading} placement="top" thicknessPx={3} />
	<header class="panel-head">
		<div class="panel-head-title">
			{#if titleHelp || help.length}
				<div class="panel-title-row">
					{@render headingText()}
					{@render titleHelp?.()}
					{#if help.length}
						<ChartMethod label={`About ${title}`}>
							{#snippet children()}{#each help as line (line)}<p>{line}</p>{/each}{/snippet}
						</ChartMethod>
					{/if}
				</div>
			{:else}
				{@render headingText()}
			{/if}
		</div>
		{#if !hasControlLine}{@render actionBar()}{/if}
		{#if resolvedNote}<p class="panel-note">{resolvedNote}</p>{/if}
		{#if hasControlLine}
			<div class="panel-tools" class:has-filters={filters !== null}>
				{#if filters}
					<div class="panel-filters">{#if contentReady}{@render filters()}{/if}</div>
				{:else if headline}
					<div class="panel-headline" class:pending={!contentReady && normalizedState === 'loading'}>
						{#if contentReady}{@render headline()}{/if}
					</div>
				{/if}
				{@render actionBar()}
			</div>
		{/if}
	</header>
	<div class="panel-body">
		{#if intro}{@render intro()}{/if}
		{#if normalizedState === 'ready' || reserved === null}
			{@render children?.()}
			{#each partialNotes as item}<p class="notes">{item}</p>{/each}
			{@render coverage?.()}
		{:else if reserved.emptyStyle === 'empty'}
			{#if normalizedState === 'loading'}
				<Reserved
					panelState="loading"
					width={reserved.width}
					height={reserved.height}
					phoneHeight={reserved.phoneHeight}
					name={reservedName}
					label={reservedLabel}
					record={reserved.record ?? true}
				>
					{#snippet children()}{/snippet}
				</Reserved>
			{:else}
				<div
					class="panel-record-frame"
					data-chart-type={reserved.kind}
					data-chart-name={reservedName}
					data-readout-none="No recorded mark is available to read; agreed with Susan"
					data-lede
				>
					<EmptyState
						drawing={normalizedState === 'refused'
							? recordEmptyState('refused', 'The record refused this question.')
							: normalizedState === 'missing' && reserved.missingNote
								? recordEmptyState('missing', reserved.missingNote)
								: recordEmptyState(normalizedState)}
						width={reserved.width}
						height={reserved.height}
						name={reservedName}
						label={reservedLabel}
					/>
				</div>
			{/if}
			{#each partialNotes as item}<p class="notes">{item}</p>{/each}
			{@render coverage?.()}
		{:else}
			<div
				data-readout-none="The requested record has no drawing yet; agreed with Susan"
				data-empty-state={normalizedState === 'loading' ? undefined : normalizedState}
				data-model-rule-name={`machine-${reservedName}`}
				data-model-rule="no"
				data-model-rule-none="No record is available for this comparison yet."
			>
				<Reserved
					panelState={normalizedState}
					height={reserved.height}
					phoneHeight={reserved.phoneHeight}
					width={reserved.width}
					name={reservedName}
					label={reservedLabel}
					record={reserved.record ?? true}
				>
					{#snippet children()}{/snippet}
				</Reserved>
				{#if normalizedState === 'unreachable' && retry}
					<button type="button" class="panel-retry" onclick={retry}>Try this record again</button>
				{/if}
			</div>
			{#if normalizedState === 'quiet'}{@render coverage?.()}{/if}
			{#each partialNotes as item}<p class="notes">{item}</p>{/each}
		{/if}
	</div>
	{#if scriptless}{@render scriptless()}{/if}
</section>

<style>
	.panel-block {
		position: relative;
		overflow: hidden;
		min-inline-size: 0;
		margin-top: var(--console-panel-gap);
		padding: var(--console-panel-padding);
		border: 1px solid var(--color-rule);
		border-radius: var(--console-panel-radius);
		background: var(--color-surface);
		box-shadow: var(--shadow-panel);
		transition:
			box-shadow var(--dur-fast) var(--ease-standard),
			border-color var(--dur-fast) var(--ease-standard);
	}

	.panel-block:hover {
		box-shadow: var(--console-panel-shadow-hover, var(--shadow-panel));
	}

	.panel-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: var(--console-control-gap) var(--console-panel-gap);
		margin-bottom: var(--console-panel-gap);
	}

	.panel-head-title {
		min-inline-size: 0;
		flex: 1 1 auto;
	}

	.panel-title {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--console-panel-title-size);
		line-height: var(--console-panel-title-leading);
		font-weight: var(--console-panel-title-weight);
		letter-spacing: var(--console-panel-title-tracking);
		color: var(--color-text);
	}

	.panel-title.has-glyph {
		display: flex;
		align-items: center;
		gap: var(--console-control-gap);
	}

	.panel-title.has-glyph :global(svg) { color: var(--color-accent); }

	.panel-title-row { display: flex; gap: var(--console-control-gap); align-items: center; }
	[data-chart-heading] .panel-title {
		font-family: var(--console-chart-title-face, var(--font-display));
		font-size: var(--console-chart-title-size);
		line-height: var(--console-chart-title-leading);
		font-weight: var(--console-chart-title-weight);
		letter-spacing: var(--console-chart-title-tracking);
		text-wrap: balance;
	}

	.panel-note {
		margin: 0;
		flex: 1 0 100%;
		font-size: var(--console-small-size);
		line-height: var(--console-small-leading);
		color: var(--color-text-secondary);
	}

	[data-chart-heading] .panel-note {
		font-family: var(--console-chart-description-face);
		font-size: var(--console-chart-description-size);
		line-height: var(--console-chart-description-leading);
	}

	.panel-body {
		min-inline-size: 0;
	}

	.panel-record-frame :global(.empty-sentence) {
		font-size: var(--text-xl);
		line-height: var(--leading-lg);
	}

	.panel-retry {
		margin-block-start: var(--space-2);
		padding: var(--console-control-padding-block) var(--console-control-padding-inline);
		border: 1px solid var(--color-rule-strong);
		border-radius: var(--console-control-radius);
		background: var(--color-surface);
		color: var(--color-text);
		cursor: pointer;
	}

	.panel-block[data-comparison] .panel-body :global([data-lede]) {
		margin: 0 0 var(--space-3);
		font-size: var(--text-xl);
		line-height: var(--leading-lg);
		color: var(--color-text);
	}

	.panel-block[data-comparison] .panel-body :global(.evidence) {
		padding-block: var(--space-3);
		min-inline-size: 0;
	}

	.panel-block[data-comparison] .panel-body :global(.notes),
	.panel-body > .notes {
		font-size: var(--text-sm);
		color: var(--color-text-secondary);
		margin-block: var(--space-2);
		overflow-wrap: anywhere;
	}

	.panel-block[data-comparison] .panel-body :global(table) {
		inline-size: 100%;
		font-size: var(--text-sm);
		border-collapse: collapse;
	}

	.panel-block[data-comparison] .panel-body :global(th),
	.panel-block[data-comparison] .panel-body :global(td) {
		text-align: start;
		padding: var(--space-2);
		border-block-end: 1px solid var(--color-rule);
		overflow-wrap: anywhere;
	}

	.panel-block[data-comparison] .panel-body :global(th) {
		color: var(--color-text-secondary);
		font-weight: normal;
	}

	.panel-block[data-comparison] .panel-body :global([data-ranked-list]) {
		inline-size: 100%;
	}

	.panel-tools {
		display: flex;
		flex: 1 0 100%;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--console-control-gap) var(--console-panel-gap);
		min-inline-size: 0;
	}

	.panel-filters,
	.panel-headline {
		flex: 1 1 14rem;
		min-inline-size: 0;
	}

	.panel-filters:empty,
	.panel-headline:empty:not(.pending) {
		display: none;
	}

	.panel-headline.pending {
		min-block-size: calc(var(--headline-value-row) + var(--headline-meta-row) + var(--headline-row-gap));
	}

	.panel-actions,
	.panel-action-group {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-2);
		min-inline-size: 0;
	}

	.panel-actions {
		margin-inline-start: auto;
	}

	.panel-actions :global(.record-actions) {
		margin-inline-start: auto;
	}

	/* A wrapped pill block is tall; the buttons stay level with its first row. */
	.panel-tools.has-filters .panel-actions {
		align-self: flex-start;
	}

	/* Buttons on the title row arrive with the data, so they add no height. */
	.panel-head > .panel-actions {
		margin-block: calc((var(--console-panel-title-leading) - var(--console-panel-action)) / 2);
	}

	@media (max-width: 639px) {
		.panel-head {
			column-gap: var(--console-control-gap);
		}

		.panel-head > .panel-actions {
			margin-block: calc((var(--console-panel-title-leading) - var(--console-panel-action-phone)) / 2);
		}

		/* Toggle left, Query and Refresh right, above the filters or headline. */
		.panel-tools .panel-actions.has-group {
			order: -1;
			flex: 1 0 100%;
			flex-wrap: nowrap;
			align-items: flex-start;
			justify-content: flex-start;
		}

		.panel-tools .panel-action-group {
			justify-content: flex-start;
		}

		/* A title-row toggle takes the next row and lines up like the other panels'. */
		.panel-head > .panel-actions:has(:global([role='radiogroup'])) {
			flex: 1 0 100%;
			flex-wrap: nowrap;
			align-items: flex-start;
			justify-content: flex-start;
			margin-inline-start: 0;
			margin-block: 0;
		}

		.panel-head > .panel-actions:has(:global([role='radiogroup'])) .panel-action-group {
			justify-content: flex-start;
		}
	}

	.panel-block.wide, .panel-block[data-panel-verdict='route'] { grid-column: 1 / -1; }

	/* Under workbench chrome a panel is a region of one tool: no card of its
	   own, and its body fills whatever share of the window the page gives it. */
	:global([data-console-chrome='workbench']) .panel-block {
		display: grid;
		overflow: visible;
		margin-top: 0;
		padding: 0;
		border: 0;
		border-radius: 0;
		box-shadow: none;
		background: transparent;
	}

	:global([data-console-chrome='workbench']) .panel-block:hover {
		box-shadow: none;
	}

	:global([data-console-chrome='workbench']) .panel-body {
		display: grid;
	}

	:global([data-console-chrome='workbench']) .panel-head {
		position: absolute;
		inline-size: 1px;
		block-size: 1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
	}

	:global([data-console-chrome='workbench']) .panel-body,
	:global([data-console-chrome='workbench']) .panel-block.wide .panel-body,
	:global([data-console-chrome='workbench']) .panel-block.wide .panel-body > :global(*) {
		margin-inline: 0;
		padding-inline: 0;
	}
</style>
