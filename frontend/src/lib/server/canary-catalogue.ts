/** Which canaries does the committed pool declare, and how does the console name them? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CANARY_GROUPS, type CatalogueCanary, type CanaryGroup } from '../console/guardrails/canary-catalogue';
import { REPO_ROOT } from './payload';

interface Entry {
	readonly id?: unknown;
	readonly canary_id?: unknown;
	readonly label?: unknown;
	readonly expected?: { readonly outcome?: unknown };
}

function entries(path: string, key: 'canaries' | 'cases'): readonly Entry[] {
	const list = (JSON.parse(readFileSync(join(REPO_ROOT, 'config', path), 'utf8')) as Record<string, unknown>)[key];
	if (!Array.isArray(list)) throw new Error(`config/${path} declares no ${key}`);
	return list;
}

function canary(path: string, id: unknown, label: unknown, group: CanaryGroup): CatalogueCanary {
	if (typeof id !== 'string' || typeof label !== 'string') throw new Error(`config/${path} declares a canary without an id and label`);
	const stamp = /(\d{4})(\d{2})(\d{2})$/.exec(id);
	return { id, label, group, since: stamp ? `${stamp[1]}-${stamp[2]}-${stamp[3]}` : '0000-00-00' };
}

export function canaryCatalogue(): CatalogueCanary[] {
	const typed = 'model-guardrails-canaries.json';
	const pages = 'canaries/model-guardrails/manifest.json';
	const all = [
		...entries(typed, 'canaries').map((entry) => canary(typed, entry.id, entry.label, 'article')),
		...entries(pages, 'cases').map((entry) =>
			canary(pages, entry.canary_id, entry.label, entry.expected?.outcome === 'rejected' ? 'filter' : 'web'))
	];
	return all.sort((a, b) => CANARY_GROUPS.indexOf(a.group) - CANARY_GROUPS.indexOf(b.group)
		|| a.label.localeCompare(b.label));
}
