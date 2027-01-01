/** What is each processor, kind of work and phase called, coloured and dashed on the throughput chart? */
import { formatNumber, type NumberFormatConfig } from '../../number-format';
import { fleetIdentities } from '../../charts/fleet-identity';
import type { ChartPaletteToken, ChartToken } from '../../charts/theme';
import { SERIES_TOKENS } from '../series-tokens';
import type { ServingCohort, ServingPhase } from './serving-cohorts';
import { COUNCIL_PIPELINE, DIGEST_PIPELINE, SERVE_SUMMARIZER, SERVE_THINKLE, THINKLE_PIPELINE } from './serving-speed';

export interface ServingProcessor {
	key: string;
	name: string;
	/** The part number, short enough to label a line. */
	short: string;
	token: ChartPaletteToken;
	colour: string;
}

export type ShownProcessor = ServingProcessor & { cohorts: readonly ServingCohort[] };

export interface ServingWork {
	key: string;
	/** The kind of work, without the model. */
	kind: string;
	name: string;
	/** One word, for a line label. */
	family: string;
	model: string | null;
	dash: string;
	rank: number;
}

export const SERVING_PHASE_WORDS: Readonly<Record<ServingPhase, { name: string; help: string; token: ChartToken }>> = {
	prefill: { name: 'Prefill', help: 'Prompt tokens the model server reads each second.', token: SERIES_TOKENS['hardware-read'] },
	decode: { name: 'Decode', help: 'Tokens the model server writes each second.', token: SERIES_TOKENS['hardware-written'] }
};

const WORKS: Readonly<Record<string, { name: string; family: string }>> = {
	[`${DIGEST_PIPELINE}/${SERVE_SUMMARIZER}`]: { name: 'Digest summaries', family: 'Digest' },
	[`${COUNCIL_PIPELINE}/serve-content-similarity-judge`]: { name: 'Council similarity judge', family: 'Similarity' },
	[`${COUNCIL_PIPELINE}/serve-model-guardrails-judge`]: { name: 'Council guardrails judge', family: 'Guardrails' },
	[`${THINKLE_PIPELINE}/${SERVE_THINKLE}`]: { name: 'Thinkle writer and judge', family: 'Thinkle' }
};
const DASHES = ['', '6 3', '2 3', '6 3 1 3', '10 4', '3 2 3 5'];

/** `ornith-1-5-9b-q4-k-m` reads as `ornith q4`. */
function shortModel(model: string | null): string {
	if (model === null) return 'unrecorded';
	const parts = model.split('-');
	const quant = parts.find((part) => /^q\d+$/.test(part));
	return quant === undefined ? parts[0]! : `${parts[0]} ${quant}`;
}

/** A chart refuses two series under one label, so repeats are numbered. */
function unique(labels: readonly string[]): string[] {
	const seen = new Map<string, number>();
	return labels.map((label) => {
		const count = (seen.get(label) ?? 0) + 1;
		seen.set(label, count);
		return count === 1 ? label : `${label} ${count}`;
	});
}

export function servingProcessors(
	universe: readonly { key: string; cpu: string; cache: number }[], number_format: NumberFormatConfig
): ReadonlyMap<string, ServingProcessor> {
	const mib = (cache: number) => formatNumber(cache / 2 ** 20, number_format, { si: false, exact: true });
	const identities = fleetIdentities(universe.map(({ key, cpu, cache }) => ({ key, name: `${cpu} \u00b7 ${mib(cache)} MiB L3` })));
	const parts = universe.map(({ cpu }) => cpu.split(' ').at(-1)!);
	const shorts = unique(parts.map((part, index) =>
		parts.filter((other) => other === part).length > 1 ? `${part} ${mib(universe[index]!.cache)}M` : part));
	return new Map(universe.map(({ key }, index) => {
		const { label, token, colour } = identities.get(key)!;
		return [key, { key, name: label, short: shorts[index]!, token, colour }];
	}));
}

/** Every kind of work the cohorts ran: Digest first, then the most recently measured. */
export function servingWorks(cohorts: readonly ServingCohort[]): ReadonlyMap<string, ServingWork> {
	const kinds = new Map<string, { cohort: ServingCohort; newest: string }>();
	for (const cohort of cohorts) {
		const newest = cohort.samples.reduce((day, { date }) => date > day ? date : day, kinds.get(cohort.work)?.newest ?? '');
		kinds.set(cohort.work, { cohort, newest });
	}
	const ordered = [...kinds.values()].sort((a, b) =>
		Number(b.cohort.pipeline === DIGEST_PIPELINE) - Number(a.cohort.pipeline === DIGEST_PIPELINE) ||
		b.newest.localeCompare(a.newest) || a.cohort.work.localeCompare(b.cohort.work));
	const words = ordered.map(({ cohort: { pipeline, task } }) =>
		WORKS[`${pipeline}/${task}`] ?? { name: `${pipeline} / ${task}`, family: task });
	// A model is named only where one kind of work ran on more than one.
	const tags = ordered.map(({ cohort }, index) =>
		words.filter(({ name }) => name === words[index]!.name).length > 1 ? ` ${shortModel(cohort.model)}` : '');
	const names = unique(words.map(({ name }, index) => name + tags[index]));
	const families = unique(words.map(({ family }, index) => family + tags[index]));
	return new Map(ordered.map(({ cohort }, index) => [cohort.work, {
		key: cohort.work, kind: words[index]!.name, name: names[index]!, family: families[index]!, model: cohort.model,
		dash: DASHES[index] ?? `${index + 2} 3 1 3`, rank: index
	}]));
}
