/** Derive Explorer sources from the Gardener's named trial compaction claims. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TrialLedgerSource } from '../src/lib/console/explorer/registry';
import { LEDGER_SEGMENT_PATTERN } from '../src/lib/data/ledger-catalog';
import { CONFIG_ROOT, ledgerCatalog } from './ledger-prefixes.mjs';

const slug = new RegExp(LEDGER_SEGMENT_PATTERN);

function readConfig(root: string, ...parts: string[]): Record<string, unknown> {
	const value: unknown = JSON.parse(readFileSync(join(root, ...parts), 'utf8'));
	if (value === null || typeof value !== 'object' || Array.isArray(value)) {
		throw new Error(`config/${parts.join('/')} is not a configuration object`);
	}
	return value as Record<string, unknown>;
}

export function trialLedgerSources(root = CONFIG_ROOT): TrialLedgerSource[] {
	const tasks = readConfig(root, 'gardener', 'config', 'idhazh_gardener.json').task_names;
	if (!Array.isArray(tasks) || !tasks.every((name): name is string => typeof name === 'string' && slug.test(name))) {
		throw new Error('Gardener task_names must contain only safe task names');
	}
	const catalog = ledgerCatalog(join(root, 'ledgers.json'));
	return tasks.filter((name) => name.startsWith('compact-trial-')).flatMap((name) => {
		const task = readConfig(root, 'gardener', `${name}.json`);
		if (task.kind !== 'compaction' || typeof task.ledger !== 'string' || !Array.isArray(task.owns) ||
			!Array.isArray(task.state_roots) || task.state_roots.length === 0) {
			throw new Error(`${name} must declare a trial ledger and its ownership`);
		}
		const ledger = catalog.require(task.ledger);
		if (ledger.grain !== 'raw-and-compact') throw new Error(`${name} must own a compact ledger`);
		const owns: ReadonlySet<unknown> = new Set(task.owns);
		return task.state_roots.map((root: unknown) => {
			const [state, ...segments] = typeof root === 'string' ? root.split('/') : [];
			if (state !== 'state' || segments.length === 0 || !segments.every((part) => slug.test(part))) {
				throw new Error(`${name} has an invalid trial state root`);
			}
			const prefix = [...segments, ledger.prefix].join('/');
			if (!owns.has(`state/raw/${prefix}`) || !owns.has(`state/compact/${prefix}`)) {
				throw new Error(`${name} does not own both tiers of ${prefix}`);
			}
			return { ledger: ledger.name, prefix };
		});
	});
}
