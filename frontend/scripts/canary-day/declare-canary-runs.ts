/** What do the quiet days, their manifests and the three runs of the attack day record? */
import { DigestDaySchema, type DigestDay } from '../../../packages/common-contracts/src/schemas/digest-day.schema';
import {
	RunManifestSchema, type RunManifest, type RunRecord
} from '../../../packages/common-contracts/src/schemas/digest-run-manifest.schema';
import { DATE, daysAfter, EARLIER_DAYS, FIXTURE_SHA, HISTORY_DAYS, sha256Hex } from './declare-canary-day';

// The committed payload tree on the oldest fixture day, and what a day adds. A tree
// that never grew would price every article at zero, which reads as free.
const SITE_BYTES_FIRST_DAY = 54_230;
const SITE_BYTES_PER_DAY = 11_000;
// Mid-window: a change on the first day drawn is at the edge, where no rule is drawn.
const PIPELINE_CHANGED_ON = daysAfter(DATE, -9);

function siteBytes(date: string): number {
	const elapsed = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${daysAfter(DATE, -HISTORY_DAYS)}T00:00:00Z`)) / 86_400_000;
	return SITE_BYTES_FIRST_DAY + Math.max(0, elapsed) * SITE_BYTES_PER_DAY;
}

/**
 * The recorded inputs of a run, before or after the change. Four settings move at
 * once: one more than the readout names, so it also shows "and one more". Every
 * run of one day records the same set.
 */
function pipelineInputs(date: string) {
	const after = date >= PIPELINE_CHANGED_ON;
	const version = after ? '2' : '1';
	return {
		model_sha256: sha256Hex('canary.gguf'), quantisation: 'Q4_K_M', runtime_build: 'canary-b0000',
		chat_template_sha256: sha256Hex(`canary chat template ${version}`),
		prompt_sha256: sha256Hex(`canary prompt ${version}`),
		turn_markers_sha256: sha256Hex('canary turn markers'),
		output_schema_sha256: sha256Hex('canary output schema'),
		truncation_cap_tokens: 4096,
		sampling: { temperature: '0', top_k: '1', top_p: '1', seed: '0' },
		runtime_flags: { flash_attn: '1', kv_type: 'f16', ...(after ? { rope_scaling: 'linear' } : {}) },
		n_ctx: after ? 16384 : 8192, n_batch: 512, n_ubatch: 128, n_threads: 4, runner_class: 'canary',
		extractor_version: 'canary-1', sanitizer_version: 'canary-1'
	};
}

type RunCounts = Readonly<{
	planned: number; succeeded: number; failed: number; skipped: number;
	decided?: number; prefiltered?: number; chartsDrafted?: number; decisionMs?: number;
}>;

function runRecord(date: string, n: number, status: RunRecord['status'], counts: RunCounts) {
	const hour = String(n * 6).padStart(2, '0');
	return {
		run_id: `${date}-${n}`, n, started_at: `${date}T${hour}:00:00Z`, completed_at: `${date}T${hour}:20:00Z`,
		status, commit_sha: FIXTURE_SHA, runner: 'canary', inputs: pipelineInputs(date),
		models: [{ role: 'summarize', model_ref: { id: 'canary', repo: 'canary/none', file: 'canary.gguf', quantisation: 'Q4_K_M' } }],
		items_planned: counts.planned, items_succeeded: counts.succeeded, items_failed: counts.failed,
		items_skipped: counts.skipped, items_routed: counts.decided ?? 0, items_prefiltered: counts.prefiltered ?? 0,
		charts_drafted: counts.chartsDrafted ?? 0, route_ms: counts.decisionMs ?? null,
		site_bytes: siteBytes(date), site_files: 4,
		// Two work shards, as the machine ledgers report: the denominator of every shard figure.
		shards: 2
	};
}

/**
 * A day that ran and published nothing: one run that attempted nothing, which
 * paints amber. It carries no items; copying the hostile day nineteen times
 * would only slow the suite.
 */
function quietDay(date: string): { day: DigestDay; manifest: RunManifest } {
	const day = DigestDaySchema.parse({
		date, generated_at: `${date}T06:00:00Z`, partial: false, items_planned: 0, items_failed: 0,
		retention_window_months: -1,
		runs: [{ n: 1, at: `${date}T06:00:00Z`, items_added: 0, run_id: `${date}-1` }],
		verticals: [], items: []
	});
	const manifest = RunManifestSchema.parse({
		date, runs: [runRecord(date, 1, 'completed', { planned: 0, succeeded: 0, failed: 0, skipped: 0 })]
	});
	return { day, manifest };
}

export function quietDays(): { day: DigestDay; manifest: RunManifest }[] {
	return EARLIER_DAYS.map(quietDay);
}

/**
 * Three runs of the attack day, one of each colour the console paints. Only run 1
 * added items; run 2 found nothing new and skipped everything; run 3 broke. Run 1
 * carries the planner's counts: it reached all eight items, posted five, answered
 * three from their own numbers, and drafted five charts of which four publish.
 */
export function attackManifest(published: number): RunManifest {
	return RunManifestSchema.parse({
		date: DATE,
		runs: [
			runRecord(DATE, 1, 'completed', {
				planned: published, succeeded: published, failed: 0, skipped: 0,
				decided: 5, prefiltered: 3, chartsDrafted: 5, decisionMs: 264_000
			}),
			runRecord(DATE, 2, 'completed', { planned: 4, succeeded: 0, failed: 0, skipped: 4 }),
			runRecord(DATE, 3, 'failed', { planned: 5, succeeded: 0, failed: 5, skipped: 0 })
		]
	});
}
