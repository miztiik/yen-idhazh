/** How does a spec build the base canary day, whose charts clean text? */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { underTheListener } from '../../scripts/backend-listener';
import { backendPython } from './backend-python';

/**
 * The build needs the machine listener for charts and the search encoder for vectors.
 * They bind committed ports, so the single Playwright worker runs one build at a time.
 */
export function buildCanaryDay(repo: string, out: string, state: string): void {
	const launch = underTheListener(repo, [
		backendPython(repo), path.join(repo, 'backend', 'utilities', 'build_canary_day.py'),
		'--out', out, '--state', state
	], { searchEncoder: true });
	execFileSync(launch.file, launch.args, {
		cwd: repo, encoding: 'utf8', env: { ...process.env, PYTHONPATH: path.join(repo, 'backend') }
	});
}
