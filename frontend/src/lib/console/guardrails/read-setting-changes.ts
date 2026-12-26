/** Which settings behind the canaries changed, and on which day? */
import type { ModelRule, RuleChange } from '../../charts/d3/model-rule';
import type { Row } from '../../data/slice-shapes';

export interface SettingChange {
	readonly day: string;
	readonly kind: RuleChange['kind'];
	readonly setting: string;
	/** The values before and after; null where they are digests no reader can use. */
	readonly from: string | null;
	readonly to: string | null;
	/** False for changes too frequent to mark on a chart. */
	readonly drawn: boolean;
}

interface Setting {
	readonly column: string;
	readonly name: string;
	readonly kind: RuleChange['kind'];
	readonly shown: boolean;
	readonly drawn: boolean;
}

/** What the summarizer and its canaries ran with, then what the judge graded with. The model server is rebuilt
 * almost daily, so a line for it would mark every day. */
const RUN_SETTINGS: readonly Setting[] = [
	{ column: 'model_id', name: 'Model', kind: 'settings', shown: true, drawn: true },
	{ column: 'prompt_sha256', name: 'Prompt', kind: 'settings', shown: false, drawn: true },
	{ column: 'sanitizer_version', name: 'Text cleaner', kind: 'settings', shown: false, drawn: true },
	{ column: 'llama_cpp_build', name: 'Model server', kind: 'settings', shown: true, drawn: false },
	{ column: 'canary_set_version', name: 'Canaries', kind: 'checker', shown: true, drawn: true },
	{ column: 'method_version', name: 'Canary checks', kind: 'checker', shown: true, drawn: true }
];
const JUDGE_SETTINGS: readonly Setting[] = [
	{ column: 'judge_model_id', name: 'Judge model', kind: 'checker', shown: true, drawn: true },
	{ column: 'judge_prompt_sha256', name: 'Judge prompt', kind: 'checker', shown: false, drawn: true },
	{ column: 'judge_config_version', name: 'Judge settings', kind: 'checker', shown: true, drawn: true }
];

/** Each setting's newest value per day, compared with the last day that recorded one. */
function changesIn(rows: readonly Row[], instant: string, settings: readonly Setting[]): SettingChange[] {
	const ordered = [...rows].sort((a, b) => String(a.date).localeCompare(String(b.date))
		|| String(a[instant]).localeCompare(String(b[instant])));
	return settings.flatMap((setting) => {
		const daily = new Map<string, string>();
		for (const row of ordered) {
			const value = row[setting.column];
			if (typeof value === 'string' && value !== '') daily.set(String(row.date), value);
		}
		const days = [...daily];
		return days.slice(1).flatMap(([day, value], at) => value === days[at]![1] ? [] : [{
			day,
			kind: setting.kind,
			setting: setting.name,
			from: setting.shown ? days[at]![1] : null,
			to: setting.shown ? value : null,
			drawn: setting.drawn
		}]);
	});
}

export function readSettingChanges(runs: readonly Row[], verdicts: readonly Row[]): SettingChange[] {
	return [...changesIn(runs, 'recorded_at', RUN_SETTINGS), ...changesIn(verdicts, 'judged_at', JUDGE_SETTINGS)]
		.sort((a, b) => a.day.localeCompare(b.day));
}

/** The same changes as the dotted lines every dated chart draws. */
export function settingRule(changes: readonly SettingChange[]): ModelRule {
	const lines = new Map<string, { date: string; kind: RuleChange['kind']; names: string[] }>();
	for (const change of changes.filter((one) => one.drawn)) {
		const key = `${change.day} ${change.kind}`;
		const line = lines.get(key) ?? { date: change.day, kind: change.kind, names: [] };
		line.names.push(change.setting);
		lines.set(key, line);
	}
	return {
		changes: [...lines.values()].map(({ date, kind, names }) => ({ date, kind, words: names.join(', ') })),
		note: null
	};
}
