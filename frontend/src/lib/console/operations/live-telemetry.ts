/** Place Live telemetry runs onto UTC days as dense blocks coloured by ledgers packed.
 *
 * Uses a measurement ramp for ledgers packed, a hollow outline for unchanged
 * runs, amber vertical stripe for
 * partial failures (set-aside or failed ledgers), and rose diagonal stripe for
 * hard failures. Never plots file sizes or byte counts.
 */

import { stepColour } from '../../charts/d3/ordered-colour';
import type { StatusBlockDay, StatusBlockItem } from '../../charts/d3/statusBlocks';
import { readoutOf, type Readout, type ReadoutLine } from '../../charts/readout';
import { isDay, type Row } from '../../data/slice-shapes';
import { clockUtc, longDate } from '../../format';

export const LIVE_RUN_STATUSES = ['pushed', 'partial_failure', 'unchanged', 'failed', 'cancelled'] as const;
export type LiveRunStatus = typeof LIVE_RUN_STATUSES[number];
export type LiveRunBucket = 'packed' | 'unchanged' | 'partial' | 'failed';

export interface LiveRunRecord {
	readonly id: string;
	readonly date: string;
	readonly recordedAt: string;
	readonly trigger: string;
	readonly status: LiveRunStatus;
	readonly bucket: LiveRunBucket;
	readonly consentedLedgers: number;
	readonly ledgersPacked: number;
	readonly ledgersChanged: number;
	readonly setAsideCount: number;
	readonly failedLedgerCount: number;
}

export interface LiveRampKeyStop {
	readonly step: number;
	readonly colour: string;
	readonly label: string;
}

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\dZ$/;
const PACKED_COUNT_TOKEN = '--chart-measure';
const PACKED_COUNT_SWATCH = `var(${PACKED_COUNT_TOKEN})`;

function nonNegInt(value: Row[string] | undefined): number | null {
	return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function bucketOf(status: LiveRunStatus, setAside: number, failedLedgers: number, ledgersPacked: number): LiveRunBucket {
	if (status === 'failed' || status === 'cancelled') return 'failed';
	if (status === 'partial_failure' || setAside > 0 || failedLedgers > 0) return 'partial';
	if (status === 'unchanged' || ledgersPacked === 0) return 'unchanged';
	return 'packed';
}

export function liveStatusLabel(status: LiveRunStatus): string {
	if (status === 'partial_failure') return 'Partial failure';
	return status.charAt(0).toUpperCase() + status.slice(1);
}

/** Validate raw Live telemetry rows and group them chronologically by UTC day. */
export function parseLiveTelemetryRuns(rows: readonly Row[]) {
	const byDay = new Map<string, LiveRunRecord[]>();
	let ignored = 0;
	let maxLedgersInRecord = 0;

	for (const row of rows) {
		const { date, workflow_run_id: runId, workflow_run_attempt: attempt, recorded_at_utc: recordedAt } = row;
		const status = LIVE_RUN_STATUSES.find((value) => value === row.status);
		const consented = nonNegInt(row.consented_ledger_count);
		const packed = nonNegInt(row.ledgers_packed);
		const changed = nonNegInt(row.ledgers_changed);
		const setAside = nonNegInt(row.set_aside_count);
		const failedLedgers = nonNegInt(row.failed_ledger_count);
		if (
			!isDay(date) ||
			typeof runId !== 'number' || !Number.isSafeInteger(runId) || runId < 0 ||
			typeof attempt !== 'number' || !Number.isSafeInteger(attempt) || attempt < 1 ||
			typeof recordedAt !== 'string' || !UTC_INSTANT.test(recordedAt) || !isDay(recordedAt.slice(0, 10)) ||
			status === undefined ||
			consented === null || packed === null || changed === null || setAside === null || failedLedgers === null
		) {
			ignored += 1;
			continue;
		}
		const day = recordedAt.slice(0, 10);
		const trigger = typeof row.trigger_event === 'string' ? row.trigger_event : 'other';
		const bucket = bucketOf(status, setAside, failedLedgers, packed);
		if (bucket === 'packed' && packed > maxLedgersInRecord) maxLedgersInRecord = packed;
		const list = byDay.get(day) ?? [];
		list.push({
			id: `${runId}-${attempt}`,
			date: day,
			recordedAt,
			trigger,
			status,
			bucket,
			consentedLedgers: consented,
			ledgersPacked: packed,
			ledgersChanged: changed,
			setAsideCount: setAside,
			failedLedgerCount: failedLedgers
		});
		byDay.set(day, list);
	}
	for (const list of byDay.values()) {
		list.sort((a, b) => a.recordedAt.localeCompare(b.recordedAt) || a.id.localeCompare(b.id));
	}
	return { byDay, ignored, maxLedgersInRecord };
}

/** Whole-record measurement stops for integer ledgers-packed buckets. */
export function liveLedgerRamp(maxLedgers: number, maxStops: number, floorShare: number) {
	if (maxLedgers <= 0) {
		return {
			stops: [] as LiveRampKeyStop[],
			stepFor: () => 1,
			colourFor: () => PACKED_COUNT_SWATCH
		};
	}
	const activeStops = Math.min(maxStops, maxLedgers);
	const colourOf = (step: number) => stepColour(PACKED_COUNT_TOKEN, step, activeStops, floorShare);
	const stepFor = (count: number) => Math.min(activeStops, Math.max(1, Math.ceil((count / maxLedgers) * activeStops)));
	const stops: LiveRampKeyStop[] = [];
	for (let step = 1; step <= activeStops; step += 1) {
		const low = step === 1 ? 1 : Math.floor(((step - 1) * maxLedgers) / activeStops) + 1;
		const high = step === activeStops ? maxLedgers : Math.floor((step * maxLedgers) / activeStops);
		const label = low === high ? `${low}` : `${low}-${high}`;
		stops.push({ step, colour: colourOf(step), label });
	}
	return { stops, stepFor, colourFor: (count: number) => colourOf(stepFor(count)) };
}

/** Build `StatusBlocks` days, ledgers-packed ramp key, totals, and readout for Live telemetry. */
export function liveTelemetryActivity(
	byDay: ReadonlyMap<string, readonly LiveRunRecord[]>,
	calendar: readonly string[],
	lostDays: readonly string[],
	maxLedgersInRecord: number,
	maxStops: number,
	floorShare: number,
	hovered: StatusBlockItem | null = null
) {
	const lost = new Set(lostDays);
	const ramp = liveLedgerRamp(maxLedgersInRecord, maxStops, floorShare);
	let packedRuns = 0;
	let unchangedRuns = 0;
	let partialRuns = 0;
	let failedRuns = 0;
	let latestPacked: LiveRunRecord | null = null;

	const dayTotals = calendar.map((day) => {
		const runs = byDay.get(day) ?? [];
		const counts = { packed: 0, unchanged: 0, partial: 0, failed: 0 };
		let minLedgers = Infinity;
		let maxLedgers = 0;
		let setAsideTotal = 0;
		let failedLedgersTotal = 0;
		let busiest: LiveRunRecord | null = null;
		for (const run of runs) {
			counts[run.bucket] += 1;
			setAsideTotal += run.setAsideCount;
			failedLedgersTotal += run.failedLedgerCount;
			if (run.bucket === 'packed' || run.bucket === 'partial') {
				if (run.ledgersPacked > 0) {
					minLedgers = Math.min(minLedgers, run.ledgersPacked);
					maxLedgers = Math.max(maxLedgers, run.ledgersPacked);
				}
				if (busiest === null || run.ledgersPacked > busiest.ledgersPacked) busiest = run;
				if (latestPacked === null || run.recordedAt > latestPacked.recordedAt) latestPacked = run;
			}
		}
		packedRuns += counts.packed;
		unchangedRuns += counts.unchanged;
		partialRuns += counts.partial;
		failedRuns += counts.failed;
		return {
			day, runs, counts,
			ledgerSpread: maxLedgers === 0 ? '0' : minLedgers === maxLedgers ? `${maxLedgers}` : `${minLedgers}-${maxLedgers}`,
			setAsideTotal, failedLedgersTotal, busiest
		};
	});

	const days: StatusBlockDay[] = dayTotals.map(({ day, runs }) => ({
		date: day,
		unavailable: lost.has(day),
		items: runs.map((run): StatusBlockItem => {
			const time = clockUtc(run.recordedAt);
			const trigger = run.trigger.replaceAll('_', ' ');
			if (run.bucket === 'failed') {
				return {
					id: run.id,
					tone: 'failed',
					fill: 'var(--operation-failed)',
					pattern: 'stripe-diagonal',
					label: `${time} - ${liveStatusLabel(run.status)}`,
					detail: `${time} - ${liveStatusLabel(run.status)} (${trigger})`
				};
			}
			if (run.bucket === 'partial') {
				const faults = [
					run.setAsideCount > 0 ? `${run.setAsideCount} set aside` : '',
					run.failedLedgerCount > 0 ? `${run.failedLedgerCount} failed ${run.failedLedgerCount === 1 ? 'ledger' : 'ledgers'}` : ''
				].filter(Boolean).join(', ');
				return {
					id: run.id,
					tone: 'partial',
					fill: 'var(--operation-deferred)',
					pattern: 'stripe-vertical',
					label: `${time} - Partial (${run.ledgersPacked} ledgers)`,
					detail: `${time} - Partial: ${run.ledgersPacked} ledgers, ${faults} (${trigger})`
				};
			}
			if (run.bucket === 'unchanged') {
				return {
					id: run.id,
					tone: 'unchanged',
					fill: 'var(--chart-axis)',
					pattern: 'outline',
					label: `${time} - Unchanged`,
					detail: `${time} - Unchanged (${run.ledgersPacked} active, 0 changed, ${trigger})`
				};
			}
			const step = ramp.stepFor(run.ledgersPacked);
			return {
				id: run.id,
				tone: `packed-${step}`,
				fill: ramp.colourFor(run.ledgersPacked),
				pattern: 'solid',
				label: `${time} - ${run.ledgersPacked} ledgers packed`,
				detail: `${time} - ${run.ledgersPacked} ${run.ledgersPacked === 1 ? 'ledger' : 'ledgers'} packed (${run.ledgersChanged} changed, ${trigger})`
			};
		})
	}));

	const readout: Readout = readoutOf({
		type: 'statusBlocks',
		columns: calendar.map((date) => `${longDate(date)} UTC`),
		series: [
			{
				label: 'Runs', swatch: null,
				values: dayTotals.map(({ day, runs }) => lost.has(day) ? null : runs.length),
				format: String
			},
			{
				label: 'Packed runs', swatch: PACKED_COUNT_SWATCH,
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.packed),
				format: String
			},
			{
				label: 'Ledgers / run', swatch: null,
				values: dayTotals.map(({ day, runs, ledgerSpread }) => lost.has(day) || runs.length === 0 ? null : ledgerSpread),
				format: String
			},
			{
				label: 'Unchanged', swatch: 'var(--chart-axis)', swatchStyle: 'outline',
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.unchanged),
				format: String
			},
			{
				label: 'Partial', swatch: 'var(--operation-deferred)',
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.partial),
				format: String
			},
			{
				label: 'Failed', swatch: 'var(--operation-failed)',
				values: dayTotals.map(({ day, counts }) => lost.has(day) ? null : counts.failed),
				format: String
			}
		],
		events: {
			lines: dayTotals.map(({ day, runs, counts, setAsideTotal, failedLedgersTotal, busiest }): ReadoutLine[] => {
				if (lost.has(day) || runs.length === 0) return [];
				const lines: ReadoutLine[] = [];
				if (hovered !== null && runs.some((run) => run.id === hovered.id)) {
					lines.push({ label: 'Selected run', value: hovered.detail, swatch: hovered.fill });
				}
				if (counts.failed > 0 || counts.partial > 0) {
					const parts = [
						counts.failed > 0 ? `${counts.failed} failed` : '',
						counts.partial > 0 ? `${counts.partial} partial (${setAsideTotal} set aside${failedLedgersTotal > 0 ? `, ${failedLedgersTotal} ledger faults` : ''})` : ''
					].filter(Boolean);
					lines.push({
						label: 'Issues',
						value: parts.join('; '),
						swatch: counts.failed > 0 ? 'var(--operation-failed)' : 'var(--operation-deferred)'
					});
				} else if (busiest !== null) {
					lines.push({
						label: 'Busiest run',
						value: `${clockUtc(busiest.recordedAt)} (${busiest.ledgersPacked} ${busiest.ledgersPacked === 1 ? 'ledger' : 'ledgers'} packed)`,
						swatch: PACKED_COUNT_SWATCH
					});
				} else {
					lines.push({
						label: 'Activity',
						value: counts.unchanged === 1 ? '1 run unchanged' : `All ${counts.unchanged} runs unchanged`,
						swatch: null
					});
				}
				return lines;
			}),
			none: 'No runs recorded'
		},
		notMeasured: 'No runs recorded',
		notMeasuredAt: calendar.map((day) => lost.has(day) ? 'Evidence unavailable' : null),
		resting: 'last'
	});

	return {
		days,
		readout,
		rampStops: ramp.stops,
		latestPacked: latestPacked as LiveRunRecord | null,
		totals: {
			total: packedRuns + unchangedRuns + partialRuns + failedRuns,
			packed: packedRuns,
			unchanged: unchangedRuns,
			partial: partialRuns,
			failed: failedRuns
		},
		hasUnavailable: dayTotals.some(({ day }) => lost.has(day))
	};
}
