<script lang="ts">
	/** Compare mean phase time per article by CPU and reported L3 cache. */
	import type { Row } from '$lib/data/ledger';
	import { formatNumber, type NumberFormatConfig } from '$lib/number-format';
	import RankedList from '$lib/components/RankedList.svelte';
	import { rankedList } from '$lib/charts/d3/rankedList';
	import { SERIES_TOKENS } from '$lib/console/series-tokens';
	import { machinePhases } from '$lib/console/machine/machine-phases';

	let { rows, hosts, numberFormat, hostUnavailable = false }: {
		rows: readonly Row[]; hosts: readonly Row[]; numberFormat: NumberFormatConfig; hostUnavailable?: boolean;
	} = $props();
	/** A MiB is a binary unit, independent of display preferences. */
	const BYTES_PER_MIB = 1024 * 1024;
	const work = $derived(machinePhases(rows, hosts));
	const print = (value: number) => formatNumber(value, numberFormat, { si: false });
	const count = (value: number) => formatNumber(value, numberFormat, { exact: true });
	const reading = SERIES_TOKENS['hardware-read'];
	const writing = SERIES_TOKENS['hardware-written'];
	const byKey = $derived(new Map(work.machines.map((machine) => [machine.key, machine])));
	const label = (machine: (typeof work.machines)[number]) => {
		const cpu = machine.cpuModels.length === 0 ? 'CPU not recorded'
			: `${machine.cpuModels.length > 1 ? 'CPU readings disagree: ' : ''}${machine.cpuModels.join(', ')}`;
		const cache = machine.l3CacheBytes.length === 0 ? (hostUnavailable ? 'L3 record unavailable' : 'L3 not recorded')
			: `${machine.l3CacheBytes.length > 1 ? 'L3 readings disagree: ' : 'L3 '}${machine.l3CacheBytes.map((bytes) => `${print(bytes / BYTES_PER_MIB)} MiB`).join(', ')}`;
		return `${cpu}; ${cache}`;
	};
	const comparison = $derived(rankedList(work.machines.map((machine) => ({
		label: machine.key, value: machine.total,
		context: `${count(machine.articles)} ${machine.articles === 1 ? 'article' : 'articles'}; ${count(machine.shards)} ${machine.shards === 1 ? 'shard' : 'shards'}`,
		segments: [
			{ label: 'Prefill', value: machine.prefill, token: reading },
			{ label: 'Decode', value: machine.decode, token: writing }
		]
	})), { order: 'smallest-first', formatValue: (value) => `${print(value)} s/article` }));
	const geometry = $derived(comparison === null ? null : {
		...comparison,
		rows: comparison.rows.map((row) => ({
			...row, row: { ...row.row, label: label(byKey.get(row.key)!) }
		}))
	});
</script>

<section class="machine-phases" data-machine-phases>
	<h4>Measured time by CPU and L3 cache</h4>
	<p>Observed mean model seconds per article, fastest first. Article length is not controlled, so this is not a comparison of CPU speed for the same work.</p>
	{#if hostUnavailable}<p>Host metadata did not arrive. The available article timings are still shown.</p>{/if}
	<RankedList {geometry} caption="Mean prefill and decode by CPU and L3"
		maxText={`${print(comparison?.max ?? 0)} seconds per article`}
		emptyNote="No article has a recorded shard identity and complete positive phase timings."
		unmeasuredNote="Phase timings were not recorded.">
		{#snippet trend(row)}
			{@const machine = byKey.get(row.key)}
			{#if machine}
				<span class="phase-reading" style:color="var({reading})">
					<strong>Prefill {print(machine.prefillShare)}%</strong> - {print(machine.prefill)} s/article - {print(machine.prefillTps)} tokens/s
				</span>
				<span class="phase-reading" style:color="var({writing})">
					<strong>Decode {print(100 - machine.prefillShare)}%</strong> - {print(machine.decode)} s/article - {print(machine.decodeTps)} tokens/s
				</span>
			{/if}
		{/snippet}
	</RankedList>
	{#if work.excluded > 0}
		<p>{count(work.excluded)} rows lack a shard identity or complete positive phase timings; excluded, not counted as zero.</p>
	{/if}
</section>

<style>
	.machine-phases { margin-block-start: var(--console-group-gap); border-block-start: 1px solid var(--color-rule-strong); padding-block-start: var(--console-panel-gap); }
	h4 { margin: 0 0 var(--space-2); font-size: var(--console-body-size); line-height: var(--console-body-leading); }
	.phase-reading { display: block; overflow-wrap: anywhere; }
</style>
