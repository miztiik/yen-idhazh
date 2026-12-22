/** Which days may a panel read from staged history, the archive and live telemetry? */

import { preflight, readIndexes } from './ask-reader';
import { COMPACT_PERIODS } from './compact-index';
import { readReach, type LedgerReach } from './ledger-reach';
import { explainLiveRefusal } from './live-index';
import { hasLiveLedger, readLiveIndexFrom, wantedLiveFile } from './live-overlay';
import type { PageKeeper, WantedFile } from './page-keeper';
import { siteKeepsFrom } from './site-window';
import { appendSpan, compactDays, dayWasLost, firstNamed, newestHeld, newestNamed, shiftDay } from './slice';
import { dataPath, dataVersion, LOG_PREFIX, readPanelSlice, readSlice, RANGED_PERIODS } from './slice-reader';
import { checkedTokenDeviationOptions, TOKEN_HISTORY_COLUMNS, type TokenDeviationOptions } from './token-deviation-query';
import {
	checkedRequest, isDay, type DateStamp, type DaySpan, type LedgerName, type PanelIssue,
	type PanelIssueSpan, type PanelSource, type SliceOptions, type SliceResult
} from './slice-shapes';

type Indexes = Exclude<Awaited<ReturnType<typeof readIndexes>>, { failed: string }>;
type Packed = { indexes: Indexes | null; first: DateStamp | null; through: DateStamp | null };
type ServedSpan = DaySpan & { source: PanelSource };

export type PanelFile = { source: PanelSource; keeper: PageKeeper; wanted: WantedFile; spans: DaySpan[] };
export type PanelSpanPlan = {
	files: PanelFile[];
	empty: ServedSpan[];
	issues: PanelIssueSpan[];
	lostDays: DateStamp[];
	setAside: Record<string, number>;
	liveGeneratedAt: string | null;
	unknownTail?: PanelIssue;
	notPacked: boolean;
};

interface PanelSources {
	live?: PageKeeper;
	retryLive?: () => void;
	archive?: () => Promise<PageKeeper>;
	recordQueries?: boolean;
	maxTailDays: number;
	maxFiles: number;
	maxBytes: number;
}

function latest(...days: (DateStamp | null | undefined)[]): DateStamp | null {
	return days.reduce<DateStamp | null>((last, day) => day && (last === null || day > last) ? day : last, null);
}

async function packedAt(keeper: PageKeeper, ledger: LedgerName): Promise<Packed | { failure: string }> {
	const read = await readIndexes(keeper, ledger);
	if ('failed' in read) return read.absent
		? { indexes: null, first: null, through: null }
		: { failure: read.refusal };
	for (const period of COMPACT_PERIODS) {
		const suffix = period === 'daily' ? '' : period === 'monthly' ? '-01' : '-01-01';
		if (read[period].some((entry) => !isDay(`${entry.covers}${suffix}`))) {
			return { failure: `${period}.json names a period outside the UTC calendar` };
		}
	}
	const named = newestNamed(read.daily, read.monthly, read.yearly);
	return {
		indexes: read,
		first: named === null ? null : firstNamed(read.daily, read.monthly, read.yearly),
		through: latest(named, read.expiredThrough === null ? null : `${read.expiredThrough}-12-31`)
	};
}

function emptyPlan(notPacked: boolean, liveGeneratedAt: string | null = null): PanelSpanPlan {
	return { files: [], empty: [], issues: [], lostDays: [], setAside: {}, liveGeneratedAt, notPacked };
}

function noteIssue(plan: PanelSpanPlan, span: PanelIssueSpan): void {
	appendSpan(plan.issues, span, (a, b) => a.source === b.source && a.reason === b.reason);
}

function planPacked(
	plan: PanelSpanPlan, ledger: LedgerName, keeper: PageKeeper, source: 'staged' | 'archive',
	indexes: Indexes, span: DaySpan
): void {
	const files = new Map<string, PanelFile>();
	for (const { day, entry, period } of compactDays(span.from, span.to, indexes)) {
		const date = { from: day, to: day };
		if (entry === undefined) {
			noteIssue(plan, { ...date, source, reason: 'day-unlisted' });
			continue;
		}
		if (entry.set_aside) plan.setAside[entry.covers] = entry.set_aside;
		if (dayWasLost(entry, day)) {
			plan.lostDays.push(day);
		} else if (entry.rows === 0) {
			appendSpan(plan.empty, { ...date, source }, (a, b) => a.source === b.source);
		} else if (source === 'archive' && period === 'yearly') {
			noteIssue(plan, { ...date, source, reason: 'yearly-pack' });
		} else {
			const path = dataPath(keeper.catalog, ledger, period, entry.covers);
			let file = files.get(path);
			if (file === undefined) {
				file = { source, keeper, spans: [], wanted: {
					path, bytes: entry.bytes, version: dataVersion(entry),
					byRange: source === 'staged' && RANGED_PERIODS.has(period)
				} };
				files.set(path, file);
			}
			appendSpan(file.spans, date, () => true);
		}
	}
	plan.files.push(...files.values());
}

/** Reach and slice apply the same ownership rules to the keepers' frozen indexes. */
export function panelHandoff(stagedKeeper: PageKeeper, sources: PanelSources): {
	reach(ledger: LedgerName): Promise<LedgerReach>;
	slice(ledger: LedgerName, options: SliceOptions): Promise<SliceResult>;
	tokenDeviations(from: DateStamp, to: DateStamp, options: TokenDeviationOptions): Promise<SliceResult>;
	forgetLedger(ledger: LedgerName): void;
} {
	const { live: liveKeeper, retryLive, archive: openArchive, maxTailDays, maxFiles, maxBytes } = sources;
	type Resolved = {
		reach: LedgerReach;
		span(request: DaySpan): PanelSpanPlan;
		cacheable: boolean;
	};
	const resolved = new Map<LedgerName, Promise<Resolved>>();

	function resolveFor(ledger: LedgerName, live: PageKeeper): Promise<Resolved> {
		const kept = resolved.get(ledger);
		if (kept !== undefined) return kept;
		const pending = resolve(ledger, live);
		resolved.set(ledger, pending);
		pending.then(
			(value) => {
				if (!value.cacheable && resolved.get(ledger) === pending) resolved.delete(ledger);
			},
			() => {
				if (resolved.get(ledger) === pending) resolved.delete(ledger);
			}
		);
		return pending;
	}

	async function resolve(ledger: LedgerName, live: PageKeeper): Promise<Resolved> {
		function warn(source: PanelSource | 'archive/live', detail: string): void {
			stagedKeeper.warn(`${LOG_PREFIX} ${ledger}: ${source} ${detail}`);
		}
		const staged = await packedAt(stagedKeeper, ledger);
		if ('failure' in staged) {
			warn('staged', staged.failure);
			return {
				reach: { state: 'unreachable' },
				cacheable: false,
				span: (request) => ({
					...emptyPlan(false),
					issues: [{ from: request.from, to: request.to, source: 'staged', reason: 'index-unavailable' }]
				})
			};
		}

		let archiveKeeper: PageKeeper | undefined;
		let blocked: PanelIssue | undefined;
		if (openArchive !== undefined) {
			try {
				const keeper = await openArchive();
				const entry = keeper.catalog.get(ledger);
				if (entry?.grain === 'raw-and-compact' && entry.publish_to_data_explorer &&
					entry.prefix === stagedKeeper.catalog.require(ledger).prefix) archiveKeeper = keeper;
				else warn('archive', 'registry does not confirm the registered prefix and publication consent');
			} catch (error) {
				warn('archive', `registry could not be read (${String(error)})`);
			}
			if (archiveKeeper === undefined) blocked = { source: 'archive', reason: 'watermark-unverified' };
		}

		const [packed, reading] = await Promise.all([
			archiveKeeper === undefined ? null : packedAt(archiveKeeper, ledger),
			blocked === undefined ? readLiveIndexFrom(live) : null
		]);
		const index = reading !== null && 'index' in reading ? reading.index : null;
		const record = index && Object.hasOwn(index.ledgers, ledger) ? index.ledgers[ledger] : undefined;
		const claim = record?.compact_through ?? null;
		let archive: Packed | null = null;
		if (packed !== null && 'failure' in packed) {
			warn('archive', packed.failure);
			blocked = { source: 'archive', reason: 'index-unavailable' };
		} else {
			archive = packed;
			const authority = packed === null ? staged.through : packed.through;
			const required = latest(staged.through, claim);
			if (required !== null && (authority === null || authority < required)) {
				warn('archive', 'packed coverage could not be confirmed, so newer live days are not read');
				blocked = { source: 'archive', reason: 'watermark-unverified' };
			}
		}
		if (blocked === undefined && reading !== null && 'refused' in reading) {
			warn('live', explainLiveRefusal(reading.refused));
			blocked = { source: 'live', reason: 'index-unavailable' };
		}
		if (blocked !== undefined) retryLive?.();

		const packedThrough = latest(staged.through, archive?.through);
		const liveDays = blocked !== undefined ? [] : (record?.days ?? []).filter(
			(day) => packedThrough === null || day.covers > packedThrough
		);
		const newestLive = liveDays.at(-1)?.covers;
		const archiveThrough = archive?.through ?? null;
		const archiveFrom = archiveThrough === null || (staged.through !== null && archiveThrough <= staged.through)
			? null : staged.through === null ? archive?.first ?? null : shiftDay(staged.through, 1);
		const bridgeFrom = archiveFrom === null || archiveThrough === null ? null
			: later(archiveFrom, siteKeepsFrom(archiveThrough, maxTailDays));
		const first = staged.first ?? archiveFrom ?? liveDays[0]?.covers ?? null;
		const through = latest(first === null ? null : packedThrough, newestLive);
		const notPacked = staged.indexes === null && archive?.indexes == null && liveDays.length === 0;
		const newestLiveRow = liveDays.findLast((day) => day.rows > 0);
		let newestBridged = null;
		if (bridgeFrom !== null && archiveThrough !== null && archive?.indexes) {
			for (const { entry, period, day } of compactDays(bridgeFrom, archiveThrough, archive.indexes)) {
				if (period !== 'yearly' && entry && entry.rows > 0 && !dayWasLost(entry, day)) {
					newestBridged = { period, covers: entry.covers };
				}
			}
		}
		const lastRows = newestLiveRow ? { period: 'daily' as const, covers: newestLiveRow.covers }
			: newestBridged ?? (staged.indexes === null ? null
				: newestHeld(staged.indexes.daily, staged.indexes.monthly, staged.indexes.yearly));
		const reach: LedgerReach = first !== null && through !== null
			? { state: 'ok', first, through, lastRows, fault: null }
			: blocked !== undefined ? { state: 'unreachable' }
				: notPacked ? { state: 'missing', fault: 'not-packed' } : { state: 'quiet' };

		return {
			reach,
			cacheable: blocked === undefined,
			span(request) {
				const plan = emptyPlan(notPacked, index?.generated_at_utc ?? null);
				function clip(from: DateStamp, to: DateStamp): DaySpan | null {
					const start = later(request.from, from);
					const end = earlier(request.to, to);
					return start <= end ? { from: start, to: end } : null;
				}
				if (staged.first !== null && staged.through !== null && staged.indexes !== null) {
					const span = clip(staged.first, staged.through);
					if (span) planPacked(plan, ledger, stagedKeeper, 'staged', staged.indexes, span);
				}
				if (archiveFrom !== null && bridgeFrom !== null && archiveThrough !== null && archiveKeeper !== undefined) {
					if (archiveFrom < bridgeFrom) {
						const skipped = clip(archiveFrom, shiftDay(bridgeFrom, -1));
						if (skipped) noteIssue(plan, { ...skipped, source: 'archive', reason: 'bridge-limit' });
					}
					const span = clip(bridgeFrom, archiveThrough);
					if (span && archive?.indexes) planPacked(plan, ledger, archiveKeeper, 'archive', archive.indexes, span);
				}
				if (blocked !== undefined) {
					if (packedThrough === null || request.to > packedThrough) {
						const unverified = clip(packedThrough === null ? request.from : shiftDay(packedThrough, 1), request.to);
						if (unverified) noteIssue(plan, { ...unverified, ...blocked });
					} else if (request.to === packedThrough) plan.unknownTail = blocked;
				}
				if (newestLive !== undefined) {
					let previous = packedThrough;
					for (const entry of liveDays) {
						const day = entry.covers;
						if (previous !== null && shiftDay(previous, 1) < day) {
							const gap = clip(shiftDay(previous, 1), shiftDay(day, -1));
							if (gap) noteIssue(plan, { ...gap, source: 'live', reason: 'day-unlisted' });
						}
						previous = day;
						if (day < request.from || day > request.to) continue;
						const span = { from: day, to: day };
						if (entry.set_aside) plan.setAside[day] = entry.set_aside;
						if (entry.rows === 0) appendSpan(plan.empty, { ...span, source: 'live' }, (a, b) => a.source === b.source);
						else plan.files.push({
							source: 'live', keeper: live, spans: [span],
							wanted: wantedLiveFile(archiveKeeper?.catalog ?? live.catalog, ledger, entry)
						});
					}
				}
				const remote = plan.files.filter((file) => file.source !== 'staged');
				function overBudget(files: PanelFile[]): boolean {
					const cost = { files: files.length, bytes: files.reduce((sum, file) => sum + file.wanted.bytes, 0) };
					if (preflight(cost, maxFiles, maxBytes) === null) return false;
					warn('archive/live', `needed files exceed the read limit (${cost.files}/${maxFiles} files, ${cost.bytes}/${maxBytes} bytes)`);
					return true;
				}
				if (overBudget(remote)) {
					const keepArchive = !overBudget(remote.filter((file) => file.source === 'archive'));
					plan.files = plan.files.filter(({ source, spans }) => {
						if (source === 'staged' || (source === 'archive' && keepArchive)) return true;
						for (const span of spans) noteIssue(plan, { ...span, source, reason: 'budget' });
						return false;
					});
				}
				return plan;
			}
		};
	}

	async function slice(ledger: LedgerName, options: SliceOptions, tokenHistory?: TokenDeviationOptions) {
		if (liveKeeper === undefined || !hasLiveLedger(stagedKeeper.catalog, ledger)) {
			return readSlice(stagedKeeper, ledger, options, tokenHistory, sources.recordQueries);
		}
		const request = checkedRequest(options);
		const handoff = await resolveFor(ledger, liveKeeper);
		const plan = handoff.span(request);
		const answer = await readPanelSlice(stagedKeeper, ledger, request, plan, tokenHistory, sources.recordQueries);
		if (answer.coverage?.issues.some(({ source, reason }) =>
			source !== 'staged' && (reason === 'file-missing' || reason === 'file-unreadable')) ||
			(answer.state === 'unreachable' && answer.coverage === undefined && plan.files.some(({ source }) => source === 'live'))) {
			retryLive?.();
		}
		return answer;
	}

	return {
		forgetLedger(ledger) { resolved.delete(ledger); },
		async reach(ledger) {
			if (liveKeeper === undefined || !hasLiveLedger(stagedKeeper.catalog, ledger)) return readReach(stagedKeeper, ledger);
			return (await resolveFor(ledger, liveKeeper)).reach;
		},
		slice: (ledger, options) => slice(ledger, options),
		async tokenDeviations(from, to, options) {
			checkedTokenDeviationOptions(options);
			return slice('item-health', { columns: TOKEN_HISTORY_COLUMNS, from, to }, options);
		}
	};
}

const earlier = (a: DateStamp, b: DateStamp): DateStamp => a < b ? a : b;
const later = (a: DateStamp, b: DateStamp): DateStamp => a > b ? a : b;
