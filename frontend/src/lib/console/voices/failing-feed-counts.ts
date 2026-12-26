/** How many feeds failed in each run or UTC day, each counted once by its worst read? */
import { failing, preserves } from '../../feed-health';
import { hardwareSlots, type HardwareGrain, type HardwareSlot } from '../machine/hardware-slots';
import type { FeedResult } from './feed-record';
import type { SlotMix } from './slot-mix';

export interface FeedSlot extends HardwareSlot {
	readonly failed: number;
	readonly empty: number;
	readonly delivered: number;
	/** Not asked: a refusal by robots rules, or a rest. */
	readonly idle: number;
}

/** Ranked from least to most worrying. */
export const FEED_READS = ['idle', 'delivered', 'empty', 'failed'] as const;

export function readKind(result: FeedResult): (typeof FEED_READS)[number] {
	if (preserves(result)) return 'idle';
	if (!failing(result)) return 'delivered';
	return result.outcome === 'ok' ? 'empty' : 'failed';
}

export function feedSlots(results: readonly FeedResult[], calendar: readonly string[], grain: HardwareGrain): FeedSlot[] {
	return hardwareSlots(results, calendar, grain, (result) => result).map(({ rows, ...slot }) => {
		const worst = new Map<string, number>();
		for (const result of rows) {
			worst.set(result.feedId, Math.max(FEED_READS.indexOf(readKind(result)), worst.get(result.feedId) ?? 0));
		}
		const counts = FEED_READS.map(() => 0);
		for (const rank of worst.values()) counts[rank] += 1;
		const [idle, delivered, empty, failed] = counts;
		return { ...slot, failed, empty, delivered, idle };
	});
}

const feedsAsked = (slot: FeedSlot) => slot.failed + slot.empty + slot.delivered;

export const feedsRecorded = (slot: FeedSlot) => feedsAsked(slot) + slot.idle > 0;

export function feedHealthChart(slots: readonly FeedSlot[]): SlotMix {
	const parts = [
		{ label: 'Failed', fill: 'var(--chart-run-failed)', counts: slots.map((slot) => slot.failed) },
		{ label: 'Answered with nothing', fill: 'var(--chart-run-warning)', counts: slots.map((slot) => slot.empty) }
	];
	const drawn = slots.map((slot) => slot.failed + slot.empty);
	const totals = slots.map((slot) => feedsAsked(slot) + slot.idle);
	return {
		id: 'feed-health', title: null, about: [], measure: 'count', stackOrder: 'descending', parts,
		aside: [
			{ label: 'Answered with entries', counts: slots.map((slot) => slot.delivered) },
			{ label: 'Refused or rested', counts: slots.map((slot) => slot.idle) }
		],
		drawn, totals,
		headline: { label: 'Feeds failing', unit: 'count', values: drawn.map((value, index) => totals[index] === 0 ? null : value) }
	};
}
