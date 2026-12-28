/**
 * Which packages does the site bundle one copy of, whichever file imports them?
 *
 * `packages/curious-chat` is compiled from its source and imports these by name. The site builds
 * without installing that package, so both the bundler and the type checker have to answer
 * each name with the copy `frontend/package.json` lists.
 */
import { readFileSync } from 'node:fs';

export const SHARED_PACKAGES = ['@huggingface/transformers', 'zod', 'stemmer', 'compromise', '@idhazh/common-contracts'];

/** Those names as TypeScript `paths`, relative to the tsconfig SvelteKit generates in `.svelte-kit/`. */
export function sharedPackagePaths() {
	const contracts = new URL('../packages/common-contracts/package.json', import.meta.url);
	const { exports } = JSON.parse(readFileSync(contracts, 'utf8'));
	const paths = Object.fromEntries(
		SHARED_PACKAGES.filter((name) => name !== '@idhazh/common-contracts').map((name) => [
			name,
			[`../node_modules/${name}`]
		])
	);
	// TypeScript `paths` do not read a package's `exports`, so each export is named.
	for (const [subpath, target] of Object.entries(exports)) {
		paths[`@idhazh/common-contracts${subpath.slice(1)}`] = [
			`../../packages/common-contracts/${target.slice(2)}`
		];
	}
	paths['compromise/one'] = ['../node_modules/compromise/types/one.d.ts'];
	return paths;
}
