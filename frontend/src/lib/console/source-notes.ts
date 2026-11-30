/** Turn returned evidence into source dates without promoting requests or reach into reads. */
import type { TimeWindow } from '../charts/viewport';
import { isDay, type DaySpan, type PanelSource, type QuestionCoverage } from '../data/slice-shapes';
import { appendSpan, coveredSpans } from '../data/slice';
import type { RecordRead } from './recording';
import type { Answer } from './voices/record';

export type SourceKind = PanelSource | 'build' | 'repository';
export type SourceNote = DaySpan & { source: SourceKind; label: string; snapshot?: string | null };

export const SOURCE_LABEL: Record<SourceKind, string> = {
	staged: 'Staged packs',
	archive: 'Bridged archive packs',
	live: 'Provisional live data',
	build: 'Included at build time',
	repository: 'Packed repository records'
};

/** Compact-only answers have a packed watermark, not a returned slice end. */
export function panelSourceNotes(label: string, answer: Answer, range: DaySpan | null | undefined): SourceNote[] {
	if (answer === 'pending' || !('rows' in answer) || !range) return [];
	const coverage = answer.coverage;
	if (coverage !== undefined) {
		return coverage.served.map((span) => ({
			...span, label, ...(span.source === 'live' && { snapshot: coverage.liveGeneratedAt })
		}));
	}
	if ((answer.state !== 'ok' && answer.state !== 'quiet') || answer.through === null) return [];
	return coveredSpans({
		from: answer.first > range.from ? answer.first : range.from,
		to: answer.through < range.to ? answer.through : range.to
	}, answer.lostDays).map((span) => ({ ...span, source: 'staged', label }));
}

export function buildRecordNotes(label: string, read: RecordRead, window: TimeWindow | null): SourceNote[] {
	if (read.state !== 'read' || window === null) return [];
	return coveredSpans({
		from: read.first > window.start ? read.first : window.start,
		to: read.through < window.end ? read.through : window.end
	}, read.lostDays).map((span) => ({ ...span, source: 'build', label }));
}

export function datedSourceNotes(
	source: SourceKind, label: string, dates: readonly string[], window?: TimeWindow
): SourceNote[] {
	const spans: DaySpan[] = [];
	for (const date of [...new Set(dates.filter(isDay))].sort()) {
		if (!window || (date >= window.start && date <= window.end)) {
			appendSpan(spans, { from: date, to: date }, () => true);
		}
	}
	return spans.map((span) => ({ ...span, source, label }));
}

export function questionSourceNotes(
	coverage: QuestionCoverage | undefined, liveGeneratedAt: string | null | undefined
): SourceNote[] {
	return (coverage ?? []).map(({ ledger, source, ...span }) => ({
		...span, label: ledger, source: source === 'compact' ? 'repository' : 'live',
		...(source === 'live' && { snapshot: liveGeneratedAt })
	}));
}

/** Identical dates from several answers need one line. Different windows stay visible. */
export function groupSourceNotes(notes: readonly SourceNote[]) {
	const bySpan = new Map<string, { source: SourceKind; from: string; to: string; labels: Set<string> }>();
	const snapshots = new Set<string>();
	for (const { source, from, to, label, snapshot } of notes) {
		const key = `${source}/${from}/${to}`;
		const group = bySpan.get(key) ?? { source, from, to, labels: new Set<string>() };
		group.labels.add(label);
		bySpan.set(key, group);
		if (snapshot && source === 'live') snapshots.add(snapshot);
	}
	return {
		groups: [...bySpan].map(([key, { labels, ...span }]) => ({ key, ...span, labels: [...labels].sort() })),
		snapshots: [...snapshots].sort()
	};
}
