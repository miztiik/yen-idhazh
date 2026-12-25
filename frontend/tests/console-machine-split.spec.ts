/** Processor names, and which host record an article's shard reads. */

import { expect, test } from './support/browser';
import { machineName } from '../src/lib/charts/machine-name';
import { shardPhases } from '../src/lib/console/machine/shard-phases';
import { HOST_SCHEMA_VERSION } from '../src/lib/data/host-fingerprint';

test.describe('what a processor is called', () => {
	test('the six strings the committed ledger holds normalise to six names', () => {
		// Measured 2026-09-17 over the committed machine records: six distinct
		// `cpu_model` values across 359 named rows.
		expect(machineName('AMD EPYC 7763 64-Core Processor')).toBe('AMD EPYC 7763');
		expect(machineName('AMD EPYC 9V74 80-Core Processor')).toBe('AMD EPYC 9V74');
		expect(machineName('AMD EPYC 9V45 96-Core Processor')).toBe('AMD EPYC 9V45');
		expect(machineName('INTEL(R) XEON(R) PLATINUM 8573C')).toBe('Intel Xeon Platinum 8573C');
		expect(machineName('Intel(R) Xeon(R) 6973P-C')).toBe('Intel Xeon 6973P-C');
		expect(machineName('Intel(R) Xeon(R) Platinum 8370C CPU @ 2.80GHz')).toBe(
			'Intel Xeon Platinum 8370C'
		);
	});

	test('the two spellings of one machine become one name, so they group as one', () => {
		expect(machineName('INTEL(R) XEON(R) PLATINUM 8573C')).toBe(
			machineName('Intel(R) Xeon(R) Platinum 8573C')
		);
	});

	test('a part number keeps the case the host spelled it in', () => {
		// `9V74` is an identifier and case is part of it. Title-casing it would
		// invent a machine nobody can look up.
		expect(machineName('AMD EPYC 9V74 80-Core Processor')).toContain('9V74');
	});

	test('nothing recorded stays nothing, and is never a placeholder name', () => {
		expect(machineName(null)).toBe('');
		expect(machineName('')).toBe('');
		expect(machineName('   ')).toBe('');
	});
});

test('a later or different host attempt never fills an article reading', () => {
	const date = '2026-11-28';
	const run_id = `${date}-1`;
	const host = { version: HOST_SCHEMA_VERSION, date, run_id, attempt: 2, pipeline_name: 'digest',
		task_name: 'work', shard: 0, unit_id: 'host-a', cpu_model: 'CPU A', l3_cache_bytes: 64 };
	const item = { date, run_id, attempt: 2, machine_pipeline_name: 'digest', machine_task_name: 'work',
		machine_shard: 0, cpu_model: 'Item CPU', input_tokens: 300, cached_tokens: 100, output_tokens: 40,
		prefill_ms: 1000, decode_ms: 2000 };
	expect(shardPhases([item], [{ ...host, attempt: 1 }]).shards[0])
		.toMatchObject({ cpuModels: ['Item CPU'], l3CacheBytes: [] });
	expect(shardPhases([item], [host]).shards[0])
		.toMatchObject({ cpuModels: ['CPU A'], l3CacheBytes: [64] });
});
