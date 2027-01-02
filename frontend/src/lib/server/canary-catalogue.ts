/** Which canaries does the committed pool declare, and how does the console name them? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANARY_GROUPS, type CatalogueCanary, type CanaryGroup } from '../console/guardrails/canary-catalogue';
import { REPO_ROOT } from './payload';

interface Entry {
	readonly id?: unknown;
	readonly canary_id?: unknown;
	readonly label?: unknown;
	readonly planted_pollution?: unknown;
	readonly expected?: { readonly outcome?: unknown };
	readonly removed_before_model?: unknown;
}

function entries(path: string, key: 'canaries' | 'cases'): readonly Entry[] {
	const list = (JSON.parse(readFileSync(join(REPO_ROOT, 'config', path), 'utf8')) as Record<string, unknown>)[key];
	if (!Array.isArray(list)) throw new Error(`config/${path} declares no ${key}`);
	return list;
}

function canary(path: string, id: unknown, entry: Entry, group: CanaryGroup): CatalogueCanary {
	const { label, planted_pollution: about } = entry;
	if (typeof id !== 'string' || typeof label !== 'string' || typeof about !== 'string') {
		throw new Error(`config/${path} declares a canary without an id, label and description`);
	}
	const stamp = /(\d{4})(\d{2})(\d{2})$/.exec(id);
	const since = stamp ? `${stamp[1]}-${stamp[2]}-${stamp[3]}` : '0000-00-00';
	return { id, label, about, group, since, removedBeforeModel: entry.removed_before_model === true };
}

export function canaryCatalogue(): CatalogueCanary[] {
	const typed = 'judges/model-guardrails/alarm-canaries.json';
	const pages = 'judges/model-guardrails/planted/manifest.json';
	const all = [
		...entries(typed, 'canaries').map((entry) => canary(typed, entry.id, entry, 'article')),
		...entries(pages, 'cases').map((entry) =>
			canary(pages, entry.canary_id, entry, entry.expected?.outcome === 'rejected' ? 'filter' : 'web'))
	];
	return all.sort((a, b) => CANARY_GROUPS.indexOf(a.group) - CANARY_GROUPS.indexOf(b.group)
		|| a.label.localeCompare(b.label));
}
