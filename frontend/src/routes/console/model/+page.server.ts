import { chartConfig, committedFloor, consoleConfig, evaluationConfig, leadingMin, leadingStories, observabilityConfig, uiConfig } from '$lib/server/config';
import { countScoredItems } from '$lib/console/count-scored-items';
import { type DayScoredCounts } from '$lib/console/eval-instruments';
import { modelWork, workDates } from '$lib/server/model-work';
import { evalRows, itemHealthRows } from '$lib/server/ledger-rows';
import { publishedDates, publishedDay } from '$lib/server/payload';
import { windowDay } from '$lib/server/window-day';
import { windowOfDays } from '$lib/charts/viewport';
import { measurementOff, recordingNotes, recordNotesByWindow } from '$lib/console/recording';
import { summaryInputSettings } from '$lib/server/summary-input-settings';

export const prerender = true;
export type { DayWindow, Distribution, ModelDay, ModelRow, RunLength, ScoreCost, WriteBin, WriteTimes } from '$lib/server/model-work';

/** Keep private cards and bounded publication dates build-time; chart settings carry no ledger rows. */
export async function load() {
	const shared = consoleConfig();
	const widest = Math.max(...shared.window_presets);
	const day = windowDay();
	const span = windowOfDays(day, widest, shared.today_anchor);
	const windows = shared.window_presets.map((days) => ({ days, ...windowOfDays(day, days, shared.today_anchor) }));
	const [scores, health] = await Promise.all([evalRows(span), itemHealthRows(span)]);
	const counts = new Map<string, DayScoredCounts>(workDates(scores.rows, health.rows).flatMap((date) => {
		const day = publishedDay(date);
		if (day === null) return [];
		return [[date, { scored: countScoredItems(day, scores.rows.filter((row) => row.date === date)) }]];
	}));
	const days = modelWork(scores.rows, health.rows, counts).flatMap((row) => {
		if (row.kind !== 'day') return [];
		const settled = counts.get(row.day.date);
		return [{ ...row.day, models: [], summaries: settled?.scored ?? null }];
	});
	const evaluation = evaluationConfig();
	const repo = uiConfig().repo_url.replace(/\/+$/, '');
	const recording = observabilityConfig();
	const scoredDays = [...new Set(scores.rows.map((row) => row.date).filter(Boolean))];
	const answeredDays = [...new Set(health.rows.map((row) => row.date).filter(Boolean))];
	const timedDays = [...new Set(health.rows.filter((row) => Number(row.summarize_ms) > 0).map((row) => row.date))];
	const notes = Object.fromEntries(windows.map((open) => [String(open.days), recordingNotes({
		enabled: recording.evaluation_enabled, rate: recording.sample_rate,
		recorded: scoredDays, window: answeredDays, reads: [scores.read], from: span.start, open,
		figures: 'quality figures', coveredElsewhere: timedDays, missing: 'scores'
	})]));
	const off = Object.fromEntries(windows.map((open) => [String(open.days), measurementOff({
		enabled: recording.evaluation_enabled, recorded: scoredDays, read: scores.read, open, offered: windows
	})]));
	return {
		cardDays: scores.read.state === 'read' || health.read.state === 'read' ? days : null,
		cardReads: { article: health.read, score: scores.read },
		publishedDates: publishedDates(undefined, widest), windowDay: day, chart: chartConfig(),
		summaryInputSettings: summaryInputSettings(),
		committedFloor: committedFloor(),
		leadingMin: leadingMin(), leadingStories: leadingStories(),
		matchThresholds: { high: Math.round(evaluation.band_high_min * 100), low: Math.round(evaluation.band_medium_min * 100) },
		recordingNotes: notes, measurementOff: off,
		recordNotes: recordNotesByWindow([
			{ record: 'article', read: health.read },
			{ record: 'score', read: scores.read, switchedOff: !recording.evaluation_enabled }
		], day, windows),
		throughputReference: `${repo}/blob/main/docs/architecture/summarize/throughput.md`,
		faithfulnessReference: `${repo}/blob/main/docs/architecture/publishing/autotune-summary-quality.md`
	};
}
