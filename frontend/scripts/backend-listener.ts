/** What starts the owned listeners needed by a backend command? */
import { join } from 'node:path';

/**
 * The launcher starts the listener that serves the cleaner, waits until it answers, runs
 * the command and stops the listener. It does not run the command when the listener will
 * not start. The listener binds the committed port, so two such commands at once would
 * contend for it: callers run one at a time. A command that writes fixture vectors
 * also requires the search encoder and cannot run without it.
 */
export function underTheListener(
	repo: string, command: readonly string[], { searchEncoder = false }: { searchEncoder?: boolean } = {}
): { file: string; args: string[] } {
	const task = searchEncoder ? [
		'bun', 'run', '--no-install',
		join(repo, 'services', 'text-encoder', 'src', 'run-search-encoder-task.ts'),
		'--', '--', ...command
	] : command;
	return {
		file: 'bun',
		args: [
			'run', '--no-install',
			join(repo, 'services', 'host-probes', 'src', 'api', 'run-listener-task.ts'),
			'--', ...task
		]
	};
}
