<script lang="ts">
	/** What is holding the machine's memory, one day at a time.
	 *
	 * The arithmetic and the reasons are in `memory-held.ts`. Everything this
	 * file adds is the drawing: segments a reader may add, two brackets drawn
	 * overlapping so that they cannot be, and the swap ruled underneath on a
	 * scale of its own.
	 *
	 * **The brackets are not inside the held segment, and that is measured.** The
	 * model server's resident set is larger than everything the kernel calls held
	 * on **375 of 378 committed rows, measured 2026-09-21** - a median of 75.5
	 * percent of the machine against 52.3 percent held. So a bracket is drawn
	 * against the whole bar from its origin, which is what makes *at most* a true
	 * word: most of the difference is the mapped weight file, resident in the
	 * server and reclaimable by the kernel at the same time.
	 */
	import Panel from '$lib/components/Panel.svelte';
	import { memoryHeld, memoryHeldWithin } from '$lib/console/machine/memory-held';
	import { useNumberFormat } from '$lib/number-format-context';
	import { formatNumber } from '$lib/number-format';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { factsOf } from '$lib/charts/readout';
	import { hoverReadout } from '$lib/charts/readout-hover';
	import type { ChartConfig } from '$lib/server/config';
	import type { Row } from '$lib/data/ledger';
	import type { Range } from '../queries/window';
	import { daysInWindow } from '$lib/charts/viewport';
	import { textRows } from './records';
	import { dailyMemoryHeld } from './memory-history';
	import MemoryHistory from './MemoryHistory.svelte';

	let { rows, range, chart }: { rows: readonly Row[]; range: Range; chart: ChartConfig } = $props();
	const numberFormat = useNumberFormat();
	let opened = $state(false);
	let picked = $state<string | null>(null);
	const history = $derived(dailyMemoryHeld(rows, daysInWindow({ start: range.from, end: range.to })));
	const sample = $derived(history.find(({ date }) => date === picked)?.max ?? null);
	const end = $derived(sample === null ? range.to : String(sample.row.date));
	const record = $derived(memoryHeld(textRows(sample === null ? rows.filter(({ date }) => date === end) : [sample.row]), numberFormat));
	function inspect(date: string) {
		if (!history.some((day) => day.date === date && day.max !== null)) return;
		picked = date;
		opened = true;
	}
	const paint = {
		free: SERIES_TOKENS['free-memory'], held: SERIES_TOKENS['held-memory'],
		server: SERIES_TOKENS['model-server-memory'], worker: SERIES_TOKENS['worker-memory'],
		rest: SERIES_TOKENS['other-memory']
	};

	const view = $derived(memoryHeldWithin(record, end, end));
	const latest = $derived(view.days.at(-1));
	const readings = $derived(view.days.map((day) => factsOf(`${day.date} UTC`, [
		{ label: 'Article', value: day.itemId },
		{ label: 'Machine memory', value: day.totalFigure },
		...day.segments.map((segment) => ({ label: segment.label, value: segment.figure })),
		...day.brackets.map((bracket) => ({ label: bracket.label, value: bracket.figure })),
		...(day.overBytes > 0 ? [{ label: 'Past the machine', value: day.overFigure }] : []),
		...(day.overlapBytes > 0 ? [{ label: 'Both brackets claim', value: day.overlapFigure }] : []),
		...(day.swap === null ? [] : [
			{ label: 'Pushed out to disk', value: day.swap.usedFigure },
			{ label: 'Swap available', value: day.swap.totalFigure }
		])
	], 'Memory was not recorded.')));
	const server = $derived(latest?.brackets.find((bracket) => bracket.key === 'server'));
	const serverShare = $derived(latest && latest.totalBytes > 0 && server
		? 100 * server.bytes / latest.totalBytes : null);
</script>

<Panel
	heading="h3"
	id="memory-held"
	title="What is holding the machine's memory"
	wide
>
	<MemoryHistory days={history} {chart} picked={sample === null ? null : picked} onPick={inspect} />
	<details bind:open={opened} data-memory-snapshot
		data-window-exempt={sample === null ? 'newest-run' : undefined}>
	<summary>{sample === null ? 'Tightest recorded snapshot on the newest day' : `Maximum held on ${picked} UTC`}</summary>
	{#if sample !== null}
		<p>Run {sample.row.run_id ?? 'not recorded'}, attempt {sample.row.attempt ?? 'not recorded'}, shard {sample.row.machine_shard ?? 'not recorded'}.
			<button type="button" onclick={() => { picked = null; }}>Show newest-day snapshot</button>
		</p>
	{/if}
	<p>The bar partitions memory; the resident-set brackets underneath overlap and cannot be added.</p>
	<p class="lede" data-lede
		data-model-rule-name="machine-memory-held"
		data-model-rule="no" data-model-rule-none="This is one day's memory partition, not a comparison between days.">
		{serverShare === null ? 'The model server did not record its memory bound.'
			: `At most ${formatNumber(serverShare, numberFormat, { si: false })} percent of the machine's memory was resident in the model server at this recorded moment.`}
	</p>
	<p data-comparison="The model server's memory against everything else">The model server's memory against everything else.</p>
	{#if view.empty}
		<p class="empty" data-machine-panel-empty="memory-held">No machine memory breakdown was recorded for this snapshot.</p>
	{:else}
		<ul
			class="days"
			data-chart-type="memoryHeld"
			data-panel-question="is it working"
			data-memory-days={view.days.length}
			data-readout-none="one bar a day, and every part, bracket and swap it draws is printed in words under it; agreed with Susan"
			use:hoverReadout={{ name: 'memory-held', readout: readings }}
		>
			{#each view.days as day, index (day.date)}
				<li class="day" data-memory-day={day.date} data-memory-shape={day.shape} data-readout-at={index}>
					<p class="when">
						<time datetime={day.date}>{day.date}</time>
						<span class="inline-quiet">
							{sample === null ? 'at its tightest moment, in' : 'at the selected article end, in'}
							<span data-memory-item={day.itemId}>{day.itemId}</span>, on a
							{day.totalFigure} machine
						</span>
					</p>

					<div
						class="bar"
						role="img"
						data-memory-bar={day.date}
						data-memory-total={day.totalBytes}
						data-memory-scale={day.scaleBytes}
						aria-label={day.segments
							.map((segment) => `${segment.label}, ${segment.figure}`)
							.join('; ')}
					>
						<span class="memory-segments chart-bar-stack">
						{#each day.segments.filter((segment) => segment.bytes > 0) as segment (segment.key)}
							<span
								class="segment"
								style="width: {segment.width}"
								style:background="var({paint[segment.key]})"
								data-memory-segment={segment.key}
								data-memory-bytes={segment.bytes}
							></span>
						{/each}
						</span>
						{#if day.overBytes > 0}
							<span
								class="edge"
								style="inset-inline-start: {day.machineWidth}"
								data-memory-machine-edge={day.machineWidth}
							></span>
						{/if}
					</div>

					<ul class="keys">
						{#each day.segments as segment (segment.key)}
							<li>
								<span class="swatch" style:background="var({paint[segment.key]})"></span>
								{segment.label} <strong>{segment.figure}</strong>
							</li>
						{/each}
					</ul>

					{#if day.overBytes > 0}
						<p class="disagree" data-memory-over-bytes={day.overBytes}>
							These parts run <strong>{day.overFigure}</strong> past the machine. The two own-memory
							readings were taken as the article finished and what the kernel reported was taken a
							moment later, so the two disagree by that much. The bar is drawn past its edge rather
							than trimmed, because trimming it would delete the finding.
						</p>
					{/if}

					{#if day.brackets.length > 0}
						<div class="brackets" data-memory-brackets={day.brackets.length}>
							<div class="reaches">
								{#if day.overlapBytes > 0}
									<span
										class="shared"
										style="width: {day.overlapWidth}"
										data-memory-overlap={day.overlapBytes}
									></span>
								{/if}
								{#each day.brackets as bracket (bracket.key)}
									<span
										class="reach chart-bar {bracket.key}"
										style="width: {bracket.width}"
										data-memory-bracket-bar={bracket.key}
									></span>
								{/each}
							</div>
							<ul class="keys">
								{#each day.brackets as bracket (bracket.key)}
									<li data-memory-bracket={bracket.key}>
										<span class="tag">{bracket.label} <strong>{bracket.figure}</strong></span>
									</li>
								{/each}
							</ul>
						</div>
						{#if day.overlapBytes > 0}
							<p class="overlap">
								The tinted stretch is the {day.overlapFigure} both brackets claim at once. Adding them
								would count it twice.
							</p>
						{/if}
					{/if}

					{#if day.swap !== null}
						<p class="swap" data-memory-swap-used={day.swap.usedBytes}>
							<span class="swap-track">
								<span class="swap-fill chart-bar" style="width: {day.swap.width}"></span>
							</span>
							{#if day.swap.none}
								Nothing had been pushed out to disk, out of {day.swap.totalFigure} the machine keeps
								for it.
							{:else}
								<strong>{day.swap.usedFigure}</strong> had been pushed out to disk, out of
								{day.swap.totalFigure} the machine keeps for it.
							{/if}
						</p>
					{/if}
				</li>
			{/each}
		</ul>

		<p class="reads" data-memory-shapes="{view.fourShape}/{view.twoShape}">
			{view.fourShape > 0
				? 'This snapshot records what each process holds on its own.'
				: 'This snapshot records total held memory, not what each process holds on its own.'}
		</p>

		<p class="reads">
			The weight file is read off disk rather than loaded into memory, so its pages sit inside the
			model server's bracket and inside the part the kernel can take back, at the same moment. That
			is the one thing this panel cannot separate: the two brackets may not be added to each other,
			and neither may be added to a part of the bar.
		</p>

	{/if}
	</details>
</Panel>

<style>
	details { margin-block: var(--space-3); }
	summary { cursor: pointer; }
	.lede { font-size: var(--text-xl); font-weight: 600; line-height: var(--leading-tight); }
	.empty,
	.reads,
	.overlap,
	.inline-quiet {
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		color: var(--color-text-secondary);
	}

	.empty,
	.reads {
		margin: var(--space-3) 0 0;
	}

	.overlap {
		margin: var(--space-2) 0 0;
	}

	.days {
		margin: var(--space-3) 0 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: var(--space-5);
	}

	.when {
		margin: 0 0 var(--space-2);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		color: var(--color-text);
	}

	.bar {
		position: relative;
		display: flex;
		height: var(--space-5);
		border-radius: var(--radius-sm);
		overflow: hidden;
		background: var(--color-surface-sunken);
	}

	.segment {
		display: block;
		height: 100%;
	}

	.memory-segments { display: flex; width: 100%; height: 100%; }

	/* Where the parts ran past the machine, this is where the machine ended. */
	.edge {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		background: var(--color-text);
	}

	.keys {
		margin: var(--space-2) 0 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-2) var(--space-4);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		color: var(--color-text-secondary);
	}

	.swatch {
		display: inline-block;
		width: 0.75rem;
		height: 0.75rem;
		margin-inline-end: var(--space-2);
		border-radius: 2px;
		vertical-align: -0.1rem;
	}

	.brackets {
		margin: var(--space-3) 0 0;
	}

	/* The two bars sit one directly under the other and both start at the bar's
	   origin, so the stretch they both claim is a block a reader sees rather
	   than an arithmetic they are asked to take on trust. */
	.reaches {
		position: relative;
		display: grid;
		gap: 3px;
		padding: 2px 0;
	}

	.shared {
		position: absolute;
		inset-block: 0;
		inset-inline-start: 0;
		background: var(--tint-warn);
		border-inline-end: 1px dashed var(--color-rule-strong);
	}

	.reach {
		position: relative;
		display: block;
		height: 4px;
		border-radius: var(--radius-sm);
		border-inline-start: 2px solid var(--color-text);
		border-inline-end: 2px solid var(--color-text);
		background: var(--color-rule-strong);
	}

	.tag {
		display: block;
	}

	.disagree {
		margin: var(--space-2) 0 0;
		padding: var(--space-2) var(--space-3);
		border-radius: var(--radius-sm);
		background: var(--tint-warn);
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		color: var(--color-text);
	}

	.swap {
		margin: var(--space-2) 0 0;
		font-size: var(--text-sm);
		line-height: var(--leading-sm);
		color: var(--color-text-secondary);
	}

	.swap-track {
		display: block;
		height: 4px;
		margin-bottom: 2px;
		border-radius: 2px;
		background: var(--color-surface-sunken);
		box-shadow: inset 0 0 0 1px var(--color-rule);
	}

	.swap-fill {
		display: block;
		height: 100%;
		border-radius: var(--radius-sm);
		background: var(--color-text-tertiary);
	}
</style>
