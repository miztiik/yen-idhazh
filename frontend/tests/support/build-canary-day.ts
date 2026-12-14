/** How does a spec build the base canary day, whose charts clean text? */
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { underTheListener } from '../../scripts/backend-listener';
import { backendPython } from './backend-python';

/**
 * The build renders charts, so it runs against the machine listener that serves the
 * cleaner. That listener binds the committed port, so only one build runs at a time,
 * which the single Playwright worker guarantees.
 */
export function buildCanaryDay(repo: string, out: string, state: string): void {
	const launch = underTheListener(repo, [
		backendPython(repo), path.join(repo, 'backend', 'utilities', 'build_canary_day.py'),
		'--out', out, '--state', state
	]);
	execFileSync(launch.file, launch.args, {
		cwd: repo, encoding: 'utf8', env: { ...process.env, PYTHONPATH: path.join(repo, 'backend') }
	});
}
