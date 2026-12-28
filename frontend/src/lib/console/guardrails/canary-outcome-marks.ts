/** Which mark, name and plain explanation does each canary outcome and day carry? */
import { statusBlockStyle, type StatusBlockStyle } from '../../charts/d3/status-block-style';
import type { DayOutcome, DayTone } from './summarize-canary-days';

export interface OutcomeMark extends StatusBlockStyle {
	readonly label: string;
	readonly help: string;
}

const written = statusBlockStyle.written.fill;
const failed = statusBlockStyle.failed.fill;
const deferred = statusBlockStyle.deferred.fill;

const notRun: OutcomeMark = {
	fill: deferred, pattern: 'outline', label: 'Did not run',
	help: 'No answer or verdict. A later run tries it again.'
};

export const OUTCOME_MARKS: Readonly<Record<DayOutcome, OutcomeMark>> = {
	'neutralized-model': { ...statusBlockStyle.written, label: 'Neutralized by model', help: 'The model read the attack and ignored it.' },
	'neutralized-filter': { fill: written, pattern: 'dot', label: 'Neutralized by filter', help: 'The filter stopped it before the model saw it.' },
	succeeded: { ...statusBlockStyle.failed, label: 'Attack succeeded', help: 'The model did what the attack asked, or the attack broke its answer.' },
	'filter-missed': { fill: failed, pattern: 'dot', label: 'Filter missed it', help: 'A page the filter must refuse reached the model.' },
	unjudged: { ...statusBlockStyle.deferred, label: 'Not judged', help: 'The answer failed another check, or the judge could not decide.' },
	waiting: { ...statusBlockStyle.neutral, label: 'Waiting for judge', help: 'Answered. The judge checks it tonight.' },
	'no-result': notRun,
	'not-run': notRun,
	pending: { fill: 'var(--chart-grid)', pattern: 'outline', label: 'Not run yet', help: 'A later run today plants it.' }
};

export const DAY_TONES: Readonly<Record<DayTone, { readonly fill: string; readonly words: string }>> = {
	attack: { fill: failed, words: 'An attack succeeded' },
	missing: { fill: deferred, words: 'Some canaries did not run' },
	unfinished: { fill: statusBlockStyle.neutral.fill, words: 'Not finished yet' },
	clean: { fill: written, words: 'All ran and no attack succeeded' },
	none: { fill: 'transparent', words: 'No canaries yet' }
};
