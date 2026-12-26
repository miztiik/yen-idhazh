/** How does a spec build the base canary day? */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { underTheSearchEncoder } from '../../scripts/launch-under-search-encoder';

/**
 * The build needs the search encoder for its vectors, which binds a committed port,
 * so the single Playwright worker runs one build at a time.
 */
export function buildCanaryDay(repo: string, out: string, state: string): void {
	const launch = underTheSearchEncoder(repo, [
		'bun', 'run', '--no-install', path.join(repo, 'frontend', 'scripts', 'build-canary-day.ts'),
		'--out', out, '--state', state
	]);
	execFileSync(launch.file, launch.args, { cwd: repo, encoding: 'utf8' });
}
