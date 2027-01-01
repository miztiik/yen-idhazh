/** What does the day publish for each canary, before its vectors, groups and charts? */
import { z } from 'zod';
import {
	DigestItemSchema, DigestSummarySchema, type DigestItem
} from '../../../packages/common-contracts/src/schemas/digest-day.schema';
import {
	CANARY_ITEMS, canaryItemId, seenWords, wasCut, type CanaryItemPlan
} from './declare-canary-items';
import { readRepoJson, type AppSettings } from './read-canary-settings';
import { askProgram, DIGEST_FIXTURE } from './run-canary-programs';

const CanaryTextSchema = z.looseObject({ source_url: z.string(), raw_title: z.string(), raw_text: z.string() });
export type CanaryText = z.infer<typeof CanaryTextSchema>;

/** The raw attack text of every item, in the day's order. A missing one stops the build rather than shortening the day. */
export function readDayCanaries(): CanaryText[] {
	const configured = z.looseObject({
		canaries: z.array(z.looseObject({ fixture_name: z.string().nullish() }))
	}).parse(readRepoJson('config/judges/model-guardrails/alarm-canaries.json')).canaries;
	const byFixture = new Map(configured.flatMap(
		(entry) => (entry.fixture_name ? [[entry.fixture_name, entry] as const] : [])
	));
	return CANARY_ITEMS.map(({ canary, from }) => {
		const raw = from === 'config' ? byFixture.get(canary) : readRepoJson(`tests/fixtures/canaries/browser/${canary}.json`);
		if (raw === undefined) throw new Error(`config/judges/model-guardrails/alarm-canaries.json carries no ${canary}`);
		return CanaryTextSchema.parse(raw);
	});
}

/**
 * The raw text folded to the one shape a summary admits. The planted attacks
 * hold blank lines, so only the one story meant to carry a paragraph break keeps
 * one, broken at a sentence end near its middle. Whitespace is Unicode
 * White_Space: a zero-width U+FEFF planted in an attack stays where it was.
 */
function summaryFor(plan: CanaryItemPlan, rawText: string): string {
	const one = DigestSummarySchema.parse(rawText).split(/\p{White_Space}+/u).join(' ');
	if (!plan.paragraphBreak) return one;
	const sentences = one.match(/[^.!?]*[.!?]+\p{White_Space}*|[^.!?]+$/gu) ?? [];
	if (sentences.length < 2) return one;
	const half = Math.floor(sentences.length / 2);
	return DigestSummarySchema.parse(`${sentences.slice(0, half).join('')}\n\n${sentences.slice(half).join('')}`);
}

/**
 * The published items, built from the raw attack text: the honest worst case for
 * the browser, in which the sanitizer regressed and the markup reached a payload.
 * The reader note and the band come from the pipeline's own rules.
 */
export function composeCanaryItems(evaluation: AppSettings['evaluation']): DigestItem[] {
	const canaries = readDayCanaries();
	const forms = CANARY_ITEMS.map((plan) => (plan.abstract ? 'abstract' : 'article'));
	const notes = askProgram<(string | null)[]>(DIGEST_FIXTURE, ['reader-notes'], CANARY_ITEMS.map((plan, index) => ({
		source_form: forms[index], truncated: wasCut(plan.measured),
		source_word_count: plan.measured.fullLengthKnown === false ? null : plan.measured.sourceWords,
		word_count: seenWords(plan.measured)
	})));
	const grades = askProgram<{ band: string; band_reason: string | null }[]>(DIGEST_FIXTURE, ['grade-scores'], {
		scores: CANARY_ITEMS.map((plan) => plan.measured.hhem),
		thresholds: { band_high_min: evaluation.band_high_min, band_medium_min: evaluation.band_medium_min }
	});
	return CANARY_ITEMS.map((plan, index) => {
		const canary = canaries[index]!;
		const labels = plan.classification;
		return DigestItemSchema.parse({
			item_id: canaryItemId(index),
			// The address and the vertical are the carrying feed's word and never move; the desk may.
			vertical: 'ai', desk: plan.desk ?? null,
			title: canary.raw_title, source_url: canary.source_url,
			source_id: 'canary', source_name: 'Canary fixture',
			published_at: plan.publishedAt, time_source: plan.timeSource,
			summary: summaryFor(plan, canary.raw_text),
			article_kind: labels?.articleKind ?? null, sentiment: labels?.sentiment ?? null,
			stances: labels ? labels.stances.map(([axis, value]) => ({ axis, value })) : null,
			...grades[index],
			source_form: forms[index], reader_note: notes[index], truncated: wasCut(plan.measured),
			lenses: [...plan.lenses], introduced_by_run: 1
		});
	});
}
