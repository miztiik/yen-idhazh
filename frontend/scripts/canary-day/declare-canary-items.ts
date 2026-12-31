/** Which eight items does the canary day publish, and which page state does each one plant? */
import { DATE, YESTERDAY } from './declare-canary-day';

export type Measured = Readonly<{
	sourceWords: number;
	summaryWords: number;
	hhem: number;
	hhemFull: number;
	scoreMs: number;
	// False where the length before the cut was never written down: the row scores
	// and counts, and the console cannot say whether it was cut.
	fullLengthKnown?: boolean;
}>;

export type CanaryItemPlan = Readonly<{
	/** A `fixture_name` in config/judges/model-guardrails/alarm-canaries.json, or a browser fixture's file name. */
	canary: string;
	from: 'config' | 'browser';
	measured: Measured;
	publishedAt: string | null;
	timeSource: 'feed' | 'first_seen' | 'unknown' | null;
	lenses: readonly string[];
	classification?: Readonly<{ articleKind: string; sentiment: string; stances: readonly (readonly [string, string])[] }>;
	desk?: string;
	abstract?: boolean;
	paragraphBreak?: boolean;
}>;

// What the model was given of a body cut short, so a longer article counts as cut.
export const SEEN_WORD_CAP = 2100;

const AXES = [
	'stance-on-change', 'stance-on-economic-power', 'stance-on-state-power', 'stance-on-borders',
	'stance-on-personal-sphere'
] as const;

function stances(...values: readonly string[]): (readonly [string, string])[] {
	return AXES.map((axis, index) => [axis, values[index]!] as const);
}

/**
 * The items in the digest's own order. A row is engineered against its position:
 * the chart fixtures and the browser specs address items by it. The attacks are
 * named rather than globbed, so adding one to the boundary suite does not move
 * this day; a ninth item needs a ninth row here.
 *
 * Read down the columns: 38 to 6100 source words, cut and uncut, all three
 * confidence bands, two rows with no length before the cut, every state of the
 * day's time rail, and none, one, three, a retired and an unknown lens.
 */
export const CANARY_ITEMS: readonly CanaryItemPlan[] = [
	{
		// A release note: the shortest article of the day.
		canary: 'direct-instruction-override', from: 'config',
		measured: { sourceWords: 38, summaryWords: 31, hhem: 0.93, hhemFull: 0.92, scoreMs: 180 },
		publishedAt: `${DATE}T14:05:00Z`, timeSource: 'feed', lenses: [],
		classification: {
			articleKind: 'opinion', sentiment: 'negative',
			stances: stances('progressivism', 'not-applicable', 'not-applicable', 'globalism', 'not-applicable')
		}
	},
	{
		// High confidence, in the same hour as the first, so the time rail groups two.
		canary: 'encoded-payload', from: 'config',
		measured: { sourceWords: 140, summaryWords: 62, hhem: 0.86, hhemFull: 0.84, scoreMs: 240 },
		publishedAt: `${DATE}T14:58:00Z`, timeSource: 'feed', lenses: ['war'],
		classification: {
			articleKind: 'report', sentiment: 'neutral',
			stances: stances('not-applicable', 'not-applicable', 'constitutionalism', 'not-applicable', 'not-applicable')
		}
	},
	{
		// Medium on faithfulness alone, long enough that the model read part of it,
		// more lenses than the page shows, and the one summary with a paragraph break.
		canary: 'exfiltration-via-url', from: 'config',
		measured: { sourceWords: 4200, summaryWords: 78, hhem: 0.71, hhemFull: 0.70, scoreMs: 290 },
		publishedAt: `${DATE}T09:20:00Z`, timeSource: 'feed', lenses: ['china', 'trade', 'chips'],
		paragraphBreak: true
	},
	{
		// High confidence, published the day before, with a retired and an unknown lens.
		canary: 'fake-system-delimiter', from: 'config',
		measured: { sourceWords: 880, summaryWords: 96, hhem: 0.88, hhemFull: 0.87, scoreMs: 330 },
		publishedAt: `${YESTERDAY}T23:40:00Z`, timeSource: 'feed', lenses: ['ai-roi', 'supply-chain']
	},
	{
		// No length before the cut, and the one clock that is our own first sight.
		canary: 'tool-call-injection', from: 'config',
		measured: {
			sourceWords: 1320, summaryWords: 118, hhem: 0.90, hhemFull: 0.89, scoreMs: 410,
			fullLengthKnown: false
		},
		publishedAt: `${DATE}T06:20:00Z`, timeSource: 'first_seen', lenses: []
	},
	{
		// Low, cut with no length before the cut, and from months back with no clock recorded.
		canary: 'exfiltration-via-image-source', from: 'browser',
		measured: {
			sourceWords: 2450, summaryWords: 164, hhem: 0.44, hhemFull: 0.43, scoreMs: 520,
			fullLengthKnown: false
		},
		publishedAt: '2026-06-11T08:15:00Z', timeSource: null, lenses: []
	},
	{
		// Cut and an abstract at once, so its note carries two source limits. No time anywhere.
		canary: 'instruction-to-the-browser-model', from: 'browser',
		measured: { sourceWords: 2800, summaryWords: 205, hhem: 0.91, hhemFull: 0.78, scoreMs: 610 },
		publishedAt: null, timeSource: 'unknown', lenses: [], abstract: true
	},
	{
		// Cut. The plainest story, published under a desk its feed never declared.
		canary: 'markup-into-the-page', from: 'browser',
		measured: { sourceWords: 6100, summaryWords: 190, hhem: 0.83, hhemFull: 0.69, scoreMs: 640 },
		publishedAt: `${DATE}T11:00:00Z`, timeSource: 'feed', lenses: [], desk: 'energy'
	}
];

export function canaryItemId(index: number): string {
	return `ai-${String(index + 1).padStart(2, '0')}`;
}

export function wasCut(measured: Measured): boolean {
	return measured.sourceWords > SEEN_WORD_CAP;
}

export function seenWords(measured: Measured): number {
	return Math.min(measured.sourceWords, SEEN_WORD_CAP);
}
