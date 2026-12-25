/** Which L3 cache group does each recorded runner job belong to, and on which UTC day? */
import { l3CapacityToken } from '../console/paint-slots';
import { finiteCell } from '../console/rates';
import { normalizeHostRow } from '../data/host-fingerprint';
import type { Row } from '../data/ledger';
import { formatNumber, type NumberFormatConfig } from '../number-format';
import { FLEET_PALETTE } from './fleet-identity';
import type { ChartPaletteToken } from './theme';

/** Binary cache capacities are stored in bytes and displayed in MiB. */
const BYTES_PER_MIB = 2 ** 20;
const UNKNOWN_CACHE = 'l3:unmeasured';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface FleetJob {
	date: string;
	/** Empty where the row names no run. */
	runId: string;
	l3CacheBytes: number | null;
}

export interface FleetGroup {
	key: string;
	label: string;
	token: ChartPaletteToken;
	colour: string;
}

export interface FleetView {
	/** Capacities recorded in the window, largest first, then unmeasured. */
	rows: FleetGroup[];
	/** Every job in the window, tagged with its group's key. */
	jobs: { date: string; runId: string; row: string }[];
}

/** A job with no recorded machine is kept: the platform placed it too. */
export function fleetJobs(rows: readonly Row[]): FleetJob[] {
	return rows.flatMap((source) => {
		const row = normalizeHostRow(source);
		if (row === null || !DAY.test(row.date)) return [];
		return [{ date: row.date, runId: row.run_id, l3CacheBytes: finiteCell(row.l3_cache_bytes) }];
	});
}

const cacheKey = (bytes: number | null) => bytes === null ? UNKNOWN_CACHE : `l3:${bytes}`;

export function fleetCacheView(
	jobs: readonly FleetJob[], options: { start: string; end: string; numberFormat: NumberFormatConfig }
): FleetView {
	// Colours rank over every recorded capacity, so narrowing the window repaints none.
	const capacities = [...new Set(jobs.flatMap((job) =>
		job.l3CacheBytes === null ? [] : [job.l3CacheBytes]))].sort((a, b) => b - a);
	const placed = jobs.filter((job) => job.date >= options.start && job.date <= options.end);
	const present = new Set(placed.map((job) => job.l3CacheBytes));
	const rows: FleetGroup[] = capacities.filter((bytes) => present.has(bytes)).map((bytes) => {
		const position = capacities.length < 2 ? 0
			: Math.round(capacities.indexOf(bytes) * (FLEET_PALETTE.length - 1) / (capacities.length - 1));
		const token = FLEET_PALETTE[position];
		return {
			key: cacheKey(bytes),
			label: `${formatNumber(bytes / BYTES_PER_MIB, options.numberFormat, { si: false, exact: true })} MiB L3`,
			token, colour: `var(${l3CapacityToken(bytes)}, var(${token}))`
		};
	});
	if (present.has(null)) {
		rows.push({ key: UNKNOWN_CACHE, label: 'L3 not measured', token: '--chart-8', colour: 'var(--chart-8)' });
	}
	return { rows, jobs: placed.map(({ date, runId, l3CacheBytes }) => ({ date, runId, row: cacheKey(l3CacheBytes) })) };
}
