/** Keep judge trial reads bounded, and report which parts of each judge read arrived. */
import { getContext, onDestroy, setContext } from 'svelte';
import { daysBetween, windowOfDays, type TimeWindow } from '../charts/viewport';
import type { LedgerReach, SliceResult } from '../data/ledger';
import { readSession } from '../data/read-session';
import { whenNear } from '../reveal';
import { heldSlice, retryAsks, type PanelQuery, type Range } from './queries/window';
import { registerSourceNotes, useTelemetryGeneration } from './window-slot';
import { panelSourceNotes } from './source-notes';
import { evidenceOf, type Answer } from './voices/record';
import { utcSpan } from './window-coverage';

type Request = Range | LedgerReach | null;

type JudgeSource = { ledger: string; read(): Answer; range(): Range | null };
const JUDGE_SOURCES = Symbol('judge-sources');

export function provideJudgeSourceStatus() {
	let sources = $state.raw<readonly JudgeSource[]>([]);
	setContext(JUDGE_SOURCES, (source: JudgeSource) => {
		sources = [...sources, source];
		onDestroy(() => { sources = sources.filter((entry) => entry !== source); });
	});
	const status = $derived.by(() => {
		const byLedger = new Map<string, Set<string>>();
		for (const { ledger, read, range } of sources) {
			const answer = read(), span = range();
			if (answer === 'pending') continue;
			const notes = evidenceOf(answer, span);
			if (notes.length === 0 && answer.state === 'unreachable') notes.push(span === null
				? 'The record dates could not be read.'
				: `The record did not arrive for ${utcSpan({ start: span.from, end: span.to })}.`);
			if (notes.length === 0 && answer.state === 'missing') notes.push('No record is available yet.');
			if (notes.length === 0) continue;
			const existing = byLedger.get(ledger) ?? new Set<string>();
			for (const note of notes) existing.add(note);
			byLedger.set(ledger, existing);
		}
		return [...byLedger].map(([ledger, notes]) => `${ledger}: ${[...notes].join(' ')}`).join(' ') || undefined;
	});
	return () => status;
}

export function registerJudgeSource(source: JudgeSource) {
	registerSourceNotes('judgement', () => panelSourceNotes(source.ledger, source.read(), source.range()));
	getContext<((entry: JudgeSource) => void) | undefined>(JUDGE_SOURCES)?.(source);
}

export function revealJudgeTrial(node: HTMLElement, ready: () => void) {
	return { destroy: whenNear(node, ready) };
}

export function judgeTrialRange(window: TimeWindow, cap: number, ...reaches: readonly LedgerReach[]): Request {
	let { start: from, end: to } = window;
	for (const reach of reaches) {
		if (reach.state !== 'ok') return reach;
		if (reach.first > from) from = reach.first;
		if (reach.through < to) to = reach.through;
	}
	if (from > to) return { state: 'quiet' };
	const capped = windowOfDays(to, cap, 'right').start;
	if (capped > from) from = capped;
	return { from, to, days: daysBetween(from, to), asked: daysBetween(window.start, window.end) };
}

export function inTrialRange(request: Request, date: string): boolean {
	return request !== null && 'from' in request && date >= request.from && date <= request.to;
}

export function useJudgeTrialAnswer(query: PanelQuery, select: () => Request, ask: (range: Range) => Promise<SliceResult>) {
	let count = $state(0);
	let read = $state.raw<{ key: string; answer: SliceResult } | null>(null);
	const telemetryGeneration = useTelemetryGeneration();
	const request = $derived(select());
	const key = $derived(request !== null && 'from' in request ? `${telemetryGeneration()}/${request.from}/${request.to}` : null);
	const answer = $derived(
		request === null ? 'pending' as const : !('from' in request) ? request
			: read?.key === key ? read.answer : 'pending' as const
	);
	registerJudgeSource({
		ledger: query.ledger, read: () => answer,
		range: () => request !== null && 'from' in request ? request : null
	});
	$effect(() => {
		const range = request;
		const current = key;
		void count;
		if (range === null || !('from' in range) || current === null) return;
		let active = true;
		const session = readSession();
		const cached = heldSlice(query, range);
		if (cached !== null) {
			read = { key: current, answer: cached };
			return;
		}
		read = null;
		void ask(range).then((answer) => {
			if (active && session === readSession() && current === key) read = { key: current, answer };
		}, (error: unknown) => {
			if (!active || session !== readSession() || current !== key) return;
			console.warn('[judgement] The trial projection could not be read.', query.name, error);
			read = { key: current, answer: { state: 'unreachable', rows: [], at: range.from, fault: null } };
		});
		return () => { active = false; };
	});

	return {
		get requested() { return request !== null; },
		get answer() { return answer; },
		retry() {
			retryAsks([query]);
			count++;
		}
	};
}
