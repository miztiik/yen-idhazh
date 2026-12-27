/** How many heavy gates may run at once on a machine that holds many worktrees?
 *
 * Every worktree starts its build or browser suite the moment it is ready, and
 * they share the same cores, so the slowest one fails a timeout it would never
 * reach alone. Wrap a CPU-bound gate and nothing else:
 *
 *   node frontend/scripts/lock-heavy-gates.ts -- npm run build
 *
 * Each seat is one lock file in the user temp directory. The record is written
 * aside and linked into place, because a link refuses an existing name: exactly
 * one caller wins a seat, and a seat never exists without saying who holds it. A
 * seat whose holder is gone, or older than the reclaim line, is taken back under
 * a second exclusive create, so two callers never both remove it. A caller that
 * waits out `--timeout` runs anyway, because contention may slow a gate but must
 * not fail it. A CI job has its runner to itself, so nothing is locked there.
 * Node built-ins only, so it runs from a fresh clone with no install.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
	accessSync, constants, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, statSync, unlinkSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** One name for the whole machine; seat `n` above the first is `<name>.seat<n>`. */
export const LOCK_FILENAME = 'yen-idhazh-gate.lock';
const RECLAIM_SUFFIX = '.reclaim';
export const DEFAULTS = { seats: 5, retryEverySeconds: 2, staleAfterSeconds: 7200, timeoutSeconds: 3600 } as const;
// The reclaim seat is held across two reads and one unlink, so it is abandoned long before a gate is.
const RECLAIM_SECONDS = 30;
const REPORT_SECONDS = 30;
const CI_OFF = new Set(['', '0', 'false', 'no', 'off']);
const USAGE = 'usage: lock-heavy-gates.ts [--seats N] [--lock-file PATH] [--retry-every S] '
	+ '[--stale-after S] [--timeout S] -- command [args]';

export type Holder = { pid: number; worktree: string; command: string; created_at: number };
export type SeatOptions = {
	seats: number; retryEverySeconds: number; staleAfterSeconds: number; timeoutSeconds: number;
};

const log = (level: 'INFO' | 'WARNING' | 'ERROR', message: string): void => {
	console.error(`${new Date().toISOString()} ${level} lock-heavy-gates ${message}`);
};
const reason = (error: unknown): string => error instanceof Error ? error.message : String(error);
const now = (): number => Date.now() / 1000;

export function runningInCi(env: Record<string, string | undefined>): boolean {
	return !CI_OFF.has((env.CI ?? '').trim().toLowerCase());
}

/** Our own record. The worktree is absolute, because telling two checkouts apart is the point. */
export function holderFor(command: readonly string[]): Holder {
	const worktree = realpathSync.native(process.cwd()).replaceAll('\\', '/');
	return { pid: process.pid, worktree, command: command.join(' '), created_at: now() };
}

export function seatPaths(path: string, seats: number): string[] {
	return [path, ...Array.from({ length: seats - 1 }, (_, index) => `${path}.seat${index + 2}`)];
}

function parseHolder(raw: string): Holder | null {
	let record: unknown;
	try {
		record = JSON.parse(raw);
	} catch {
		return null;
	}
	if (typeof record !== 'object' || record === null) return null;
	const { pid, worktree, command, created_at } = record as Record<string, unknown>;
	return Number.isInteger(pid) && typeof worktree === 'string' && typeof command === 'string'
		&& typeof created_at === 'number' ? { pid: pid as number, worktree, command, created_at } : null;
}

const describe = (holder: Holder, at: number): string => `pid ${holder.pid} in ${holder.worktree} running `
	+ `\`${holder.command}\`, held for ${Math.max(0, at - holder.created_at).toFixed(0)} s`;

function isAlive(pid: number): boolean {
	if (pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		// A process another account owns refuses the signal but is still there.
		return (error as NodeJS.ErrnoException).code === 'EPERM';
	}
}

function readRecord(path: string): string | null {
	try {
		return readFileSync(path, 'utf8');
	} catch {
		// Windows refuses a read while a released name is closing; the next create decides.
		return null;
	}
}

function whyUnheld(raw: string, staleAfterSeconds: number): string | null {
	const holder = parseHolder(raw);
	const at = now();
	if (holder === null) return `its record is not readable (${Buffer.byteLength(raw)} bytes)`;
	if (!isAlive(holder.pid)) return `pid ${holder.pid} is gone (${describe(holder, at)})`;
	if (at - holder.created_at > staleAfterSeconds) {
		return `it is past the ${staleAfterSeconds.toFixed(0)} s reclaim line (${describe(holder, at)})`;
	}
	return null;
}

function deleteExactly(path: string, raw: string): boolean {
	if (readRecord(path) !== raw) return false;
	try {
		unlinkSync(path);
		return true;
	} catch {
		return false;
	}
}

/** Take `path`, or null because somebody else has it. The record carries the second it was won. */
function tryCreate(path: string, holder: Holder): Holder | null {
	// Only the link decides; this saves a scratch file on every poll of a held seat.
	if (existsSync(path)) return null;
	const won = { ...holder, created_at: now() };
	const scratch = `${path}.${process.pid}.${randomUUID()}.tmp`;
	writeFileSync(scratch, JSON.stringify(won), { flag: 'wx', mode: 0o644 });
	try {
		linkSync(scratch, path);
		return won;
	} catch (error) {
		const code = (error as NodeJS.ErrnoException).code;
		// On Windows a name whose last handle is closing refuses every create: that is contention too.
		if (code === 'EEXIST' || (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES'))) return null;
		throw error;
	} finally {
		try {
			unlinkSync(scratch);
		} catch { /* A leftover scratch file is a few bytes that nothing reads. */ }
	}
}

/** Remove a lock nobody holds, and answer why, or null when it stands. */
export function reclaimIfFree(path: string, staleAfterSeconds: number): string | null {
	const raw = readRecord(path);
	const why = raw === null ? null : whyUnheld(raw, staleAfterSeconds);
	if (raw === null || why === null) return null;
	const right = `${path}${RECLAIM_SUFFIX}`;
	const standing = readRecord(right);
	if (standing !== null) {
		const abandoned = whyUnheld(standing, RECLAIM_SECONDS);
		if (abandoned === null) return null;
		log('WARNING', `took over an abandoned reclaim seat: ${abandoned}`);
		deleteExactly(right, standing);
	}
	let mine: Holder | null;
	try {
		mine = tryCreate(right, holderFor(['lock-heavy-gates', 'reclaim']));
	} catch (error) {
		log('WARNING', `no reclaim seat could be taken (${reason(error)})`);
		return null;
	}
	if (mine === null) return null;
	try {
		return deleteExactly(path, raw) ? why : null;
	} finally {
		// An unreadable seat counts as ours; otherwise a live process could hold it for ever.
		const held = readRecord(right);
		if (held === null || held === JSON.stringify(mine)) {
			try {
				unlinkSync(right);
			} catch {
				log('WARNING', 'the reclaim seat would not go back yet');
			}
		}
	}
}

/** The first free seat and the record that went in, or null after the timeout. */
export async function acquireSeat(
	path: string, holder: Holder, options: SeatOptions
): Promise<{ path: string; holder: Holder } | null> {
	try {
		mkdirSync(dirname(path), { recursive: true });
	} catch (error) {
		log('WARNING', `the gate lock has nowhere to live (${reason(error)})`);
		return null;
	}
	const paths = seatPaths(path, options.seats);
	const started = performance.now();
	let reported = -REPORT_SECONDS;
	for (;;) {
		let reclaimed = false;
		for (const seat of paths) {
			try {
				const held = tryCreate(seat, holder);
				if (held) return { path: seat, holder: held };
			} catch (error) {
				log('WARNING', `no gate lock could be taken (${reason(error)})`);
				return null;
			}
			const why = reclaimIfFree(seat, options.staleAfterSeconds);
			if (why !== null) {
				log('WARNING', `reclaimed the gate lock: ${why}`);
				reclaimed = true;
			}
		}
		if (reclaimed) continue;
		const waited = (performance.now() - started) / 1000;
		if (waited - reported >= REPORT_SECONDS) {
			reported = waited;
			const holders = paths.map((seat) => parseHolder(readRecord(seat) ?? ''))
				.map((current) => current ? describe(current, now()) : 'somebody');
			log('INFO', `waiting for the gate lock, all ${options.seats} seats held by ${holders.join('; ')} (${waited.toFixed(0)} s so far)`);
		}
		if (waited >= options.timeoutSeconds) return null;
		await new Promise((accept) => setTimeout(accept, options.retryEverySeconds * 1000));
	}
}

/** Drop the seat, but only while the record on disk is still ours. */
export function releaseSeat(path: string, holder: Holder): boolean {
	if (deleteExactly(path, JSON.stringify(holder))) return true;
	log('WARNING', 'the gate lock is no longer ours, so it stays where it is');
	return false;
}

/** The file a name runs, so Windows finds `npm.cmd` for `npm` without listing a folder. */
function findProgram(name: string): string | null {
	const windows = process.platform === 'win32';
	const extensions = windows ? ['', ...(process.env.PATHEXT ?? '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean)] : [''];
	const folders = /[\\/]/.test(name) ? [''] : (process.env.PATH ?? '').split(delimiter).filter(Boolean);
	for (const folder of folders) {
		for (const extension of extensions) {
			if (windows && !extension && !extname(name)) continue;
			const candidate = folder ? join(folder, `${name}${extension}`) : `${name}${extension}`;
			if (!statSync(candidate, { throwIfNoEntry: false })?.isFile()) continue;
			if (windows) return candidate;
			try {
				accessSync(candidate, constants.X_OK);
				return candidate;
			} catch { /* Not executable, so keep looking. */ }
		}
	}
	return null;
}

const quoteForCmd = (value: string): string => /^[\w.:=/\\@-]+$/.test(value) ? value : `"${value.replaceAll('"', '""')}"`;

/** Run the gate and hand back its exit code. */
export function runGate(command: readonly string[]): Promise<number> {
	const [name = '', ...args] = command;
	const program = findProgram(name);
	if (program === null) {
		log('ERROR', `no ${name} on PATH, so there is nothing to run`);
		return Promise.resolve(127);
	}
	// A `.cmd` or `.bat` file only starts through the command processor.
	const child = process.platform === 'win32' && /\.(cmd|bat)$/i.test(program)
		? spawn([program, ...args].map(quoteForCmd).join(' '), { stdio: 'inherit', shell: true })
		: spawn(program, args, { stdio: 'inherit' });
	return new Promise((accept, reject) => {
		// Ctrl+C reaches the whole group, so wait for the child; a TERM sent to us alone is passed on.
		const ignore = (): void => {};
		const forward = (): void => { child.kill('SIGTERM'); };
		const stopListening = (): void => {
			process.off('SIGINT', ignore);
			process.off('SIGTERM', forward);
		};
		process.on('SIGINT', ignore);
		process.on('SIGTERM', forward);
		child.once('error', (error) => { stopListening(); reject(error); });
		child.once('close', (code) => { stopListening(); accept(code ?? 1); });
	});
}

function readOptions(args: readonly string[]): SeatOptions & { lockFile: string } {
	const { values } = parseArgs({ args: [...args], options: {
		'lock-file': { type: 'string' },
		seats: { type: 'string', default: String(DEFAULTS.seats) },
		'retry-every': { type: 'string', default: String(DEFAULTS.retryEverySeconds) },
		'stale-after': { type: 'string', default: String(DEFAULTS.staleAfterSeconds) },
		timeout: { type: 'string', default: String(DEFAULTS.timeoutSeconds) }
	} });
	const number = (flag: string, text: string): number => {
		const value = Number(text);
		if (!text.trim() || !Number.isFinite(value) || value < 0) throw new Error(`--${flag} must be a number of 0 or more`);
		return value;
	};
	const seats = number('seats', values.seats);
	if (!Number.isInteger(seats) || seats < 1) throw new Error('--seats needs at least one seat');
	return {
		lockFile: values['lock-file'] ?? join(tmpdir(), LOCK_FILENAME), seats,
		retryEverySeconds: number('retry-every', values['retry-every']),
		staleAfterSeconds: number('stale-after', values['stale-after']),
		timeoutSeconds: number('timeout', values.timeout)
	};
}

/** Ours before the first `--`, the gate and all of its own flags after it. */
async function main(argv: readonly string[]): Promise<number> {
	const cut = argv.indexOf('--');
	const command = cut < 0 ? [] : argv.slice(cut + 1);
	let options: ReturnType<typeof readOptions>;
	try {
		options = readOptions(cut < 0 ? argv : argv.slice(0, cut));
		if (!command.length) throw new Error('name the gate after a `--`, for example: -- npm run build');
	} catch (error) {
		console.error(`${USAGE}\n${reason(error)}`);
		return 2;
	}
	if (runningInCi(process.env)) {
		log('INFO', 'CI is set, so the gate runs unlocked');
		return runGate(command);
	}
	const won = await acquireSeat(options.lockFile, holderFor(command), options);
	if (won === null) {
		log('WARNING', `gave up waiting for the gate lock after ${options.timeoutSeconds.toFixed(0)} s and ran unlocked; `
			+ 'refusing to run would turn contention into a failed gate');
		return runGate(command);
	}
	try {
		return await runGate(command);
	} finally {
		releaseSeat(won.path, won.holder);
	}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
	main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((error: unknown) => {
		console.error(reason(error));
		process.exitCode = 1;
	});
}
