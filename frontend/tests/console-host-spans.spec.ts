/** Which recorded host readings can the Hardware run counter count? */
import { expect, test } from '@playwright/test';
import { countersFrom } from '../src/lib/console/machine/records';
import type { Row } from '../src/lib/data/ledger';

const DATE = '2030-06-15';
const RUN = '2030-06-15-1';

function host(cells: Row = {}): Row {
	return {
		version: '2026-10-10', date: DATE, run_id: RUN, job: 'work', shard: 0,
		cpu_logical_processors: 4, ...cells
	};
}

test('whole-host records survive the native adapter beside their items', () => {
	const hosts = [host({
		cpu_allowed_processors: 1, cpu_quota_cores: 0.5, cores: 128, threads: 256,
		server_prompt_tokens: 1000, server_prompt_seconds: 100
	})];
	const items = [{
		date: DATE, run_id: RUN, machine_job: 'work', machine_shard: 0,
		input_tokens: 1100, cached_tokens: 100, prefill_ms: 200000, output_tokens: 10, decode_ms: 5000
	}];
	const counters = countersFrom(hosts, items, [{ run_id: RUN, shards: 4 }]);
	expect(counters.refused).toEqual([]);
	expect(counters.runs).toHaveLength(1);
});

test('the finite legacy versions are not refused', () => {
	for (const version of ['2026-09-16', '2026-09-17', '2026-09-18', '2026-09-19', '2026-09-20']) {
		const hosts = [host({
			version, cpu_logical_processors: 64, cores: 4, threads: 8,
			server_prompt_tokens: 1000, server_prompt_seconds: 100
		})];
		expect(countersFrom(hosts, [], [{ run_id: RUN, shards: 1 }]).refused).toEqual([]);
	}
});

test('conflicting logical processor counts refuse the run', () => {
	for (const hosts of [
		[host(), host({ cpu_logical_processors: 8 })],
		[host({ cpu_logical_processors: 8 }), host()]
	]) {
		expect(countersFrom(hosts, [], [{ run_id: RUN, shards: 1 }]).runs).toEqual([]);
	}
});
