/** How does a command get the search encoder whose vectors the canary day carries? */
import { join } from 'node:path';

/**
 * The launcher starts the encoder, waits until it answers, runs the command with its
 * binding and stops it; it does not run the command when the encoder will not start.
 * It reads the checkout from its working directory, so run it from the repository
 * root, and it binds a committed port, so callers run one at a time.
 */
export function underTheSearchEncoder(repo: string, command: readonly string[]): { file: string; args: string[] } {
	return {
		file: 'bun',
		args: [
			'run', '--no-install', join(repo, 'services', 'text-encoder', 'src', 'run-search-encoder-task.ts'),
			'--', '--', ...command
		]
	};
}
