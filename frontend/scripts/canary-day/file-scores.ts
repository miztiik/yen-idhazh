/** Which score rows does the day's summary-quality ledger hold, and which url key does each item take? */
import type { DigestItem } from '../../../packages/common-contracts/src/schemas/digest-day.schema';
import { EvalRowSchema, type EvalRow } from '../../../packages/common-contracts/src/schemas/eval-row.schema';
import { deriveUrlKey } from '../../../packages/common-contracts/src/schemas/primitives';
import { DATE, FIXTURE_SHA, fixtureWriter, SCORE_RUN_ID, sha256Hex } from './declare-canary-day';
import { CANARY_ITEMS, seenWords, wasCut, type Measured } from './declare-canary-items';
import type { AppSettings } from './read-canary-settings';
import { fileLedgerWrites, readLedgerRows } from './run-canary-programs';

// A stand-in for a field a real run fills with a digest of real text.
const fixtureDigest = (kind: string, itemId: string) => sha256Hex(`canary|${kind}|${itemId}`);
const sixPlaces = (value: number) => Number(value.toFixed(6));

/**
 * The pipeline's scorer-version shape under a scorer id no model answers to, so
 * no row can be read as a measurement some model made.
 */
function scorerVersion(evaluation: AppSettings['evaluation']): string {
	return [
		`canary@${FIXTURE_SHA.slice(0, 8)}`, `weights-${FIXTURE_SHA.slice(0, 8)}`, 'metrics-6',
		`window=${evaluation.chunk_words}/${evaluation.chunk_overlap_words}/anchored`,
		`bands=${evaluation.band_high_min.toFixed(2)}/${evaluation.band_medium_min.toFixed(2)}`
	].join(';');
}

function evalRow(item: DigestItem, measured: Measured, evaluation: AppSettings['evaluation']): EvalRow {
	return EvalRowSchema.parse({
		date: DATE,
		// Run 1 is the run that added the items, so it is the run that had anything to score.
		run_id: SCORE_RUN_ID,
		item_id: item.item_id, url_key: deriveUrlKey(item.source_url), source_url: item.source_url,
		title: item.title, vertical: item.vertical, model_id: 'canary', summary_attempt: 1,
		hhem: measured.hhem, hhem_full: measured.hhemFull, hhem_delta: sixPlaces(measured.hhem - measured.hhemFull),
		truncation_flagged: wasCut(measured), compression: sixPlaces(measured.summaryWords / measured.sourceWords),
		extraction_suspect: false, band: item.band,
		source_words_before_cap: measured.fullLengthKnown === false ? null : measured.sourceWords,
		source_words: seenWords(measured), summary_words: measured.summaryWords,
		output_digest: fixtureDigest('summary', item.item_id), source_digest: fixtureDigest('premise', item.item_id),
		scorer_version: scorerVersion(evaluation), scored_at: `${DATE}T06:12:00Z`, score_ms: measured.scoreMs
	});
}

/** One row per published item. The band is the published item's, so the two files cannot disagree. */
export function canaryScoreRows(items: readonly DigestItem[], evaluation: AppSettings['evaluation']): EvalRow[] {
	if (items.length !== CANARY_ITEMS.length) throw new Error('Every published canary item has one measurement.');
	return items.map((item, index) => evalRow(item, CANARY_ITEMS[index]!.measured, evaluation));
}

export function fileScores(
	state: string, items: readonly DigestItem[], evaluation: AppSettings['evaluation']
): number {
	return fileLedgerWrites(state, [{
		ledger: 'summary-quality-evals', covers: DATE, writer: fixtureWriter(SCORE_RUN_ID),
		rows: canaryScoreRows(items, evaluation)
	}]);
}

/**
 * Each scored item's url key, read back from the filed ledger: the item-health
 * rows join on it, and a key derived twice can come to disagree.
 */
export function scoredKeys(state: string): Record<string, string> {
	const rows = readLedgerRows<EvalRow>(state, 'summary-quality-evals', [DATE]);
	return Object.fromEntries(rows.map(({ row }) => [row.item_id, row.url_key]));
}
