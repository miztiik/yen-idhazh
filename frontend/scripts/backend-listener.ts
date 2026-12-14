/** What starts the machine listener around a backend command that cleans source text? */
import { join } from 'node:path';

/**
 * The launcher starts the listener that serves the cleaner, waits until it answers, runs
 * the command and stops the listener. It does not run the command when the listener will
 * not start. The listener binds the committed port, so two such commands at once would
 * contend for it: callers run one at a time.
 */
export function underTheListener(repo: string, command: readonly string[]): { file: string; args: string[] } {
	return {
		file: 'bun',
		args: [
			'run', '--no-install',
			join(repo, 'services', 'host-probes', 'src', 'api', 'run-listener-task.ts'),
			'--', ...command
		]
	};
}
