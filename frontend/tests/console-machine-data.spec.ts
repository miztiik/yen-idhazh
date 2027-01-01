/** Deterministic machine data rules over bounded fixtures; no browser, build, or layout matrix. */
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { summaryContext } from '../src/lib/console/machine/summary-context';
import { summaryContextChart } from '../src/lib/console/machine/summary-context-chart';
import { numberFormat } from './support/number-format';
import { frame } from '../src/lib/charts/frame';
import { machineCounters } from '../src/lib/console/machine/counters';
import type { Row, SliceResult } from '../src/lib/data/ledger';
import { MACHINE_QUERY_GROUPS, machineCountRange, matchingHardwareRange, tokenHistoryQuery } from '../src/lib/console/machine/query-groups';
import { coversHardwareDay } from '../src/lib/console/machine/records';
import { createQueryWindow, rangeFor, type Range } from '../src/lib/console/queries/window';
import { itemHealthRows } from '../src/lib/server/ledger-rows';
import { sliceFromDisk } from '../src/lib/server/ledger-disk';
import { buildLedger, buildRows } from './support/ledger-lifecycle';
import { ledgers, plan, type ShardReading } from './support/machine-rows';
import { machineReadPlan } from '../src/lib/console/machine/machine-read-plan';
import { machineGroupHref } from '../src/lib/console/machine/tabs';
import { hardwareSlots, slotKey } from '../src/lib/console/machine/hardware-slots';
import { peakContext } from '../src/lib/console/machine/peak-context';
import { readyTaskQuery, servingProcessQuery, shardHostQuery, shardRamQuery } from '../src/lib/console/queries/hardware-tabs';
import { readyWork, readyWorkHosts, type ReadyWork } from '../src/lib/console/machine/ready-work';
import { ramEnvelope, shardRam } from '../src/lib/console/machine/shard-ram';
import { processorUse, timePerUnit, unitWork } from '../src/lib/console/machine/task-resource-series';
import { slotWindow } from '../src/lib/console/machine/slot-window';
import { cacheDistribution, promptDistributions } from '../src/lib/console/machine/prompt-distributions';
import { cohortCoreDays, servingCohorts, servingExtremes } from '../src/lib/console/machine/serving-cohorts';
import { runnerSlots } from '../src/lib/console/machine/runner-placements';
import { hardwareReadingFault, settleHardwareReading } from '../src/lib/console/machine/retained-reading';
import type { Answer } from '../src/lib/console/voices/record';

test('Time per unit is the middle shard, and a shard that finished nothing is left out', () => {
	const shard = (cpuSeconds: number, completed: number) =>
		({ cpuSeconds, elapsedSeconds: cpuSeconds, modelSeconds: null, completed }) as ReadyWork;
	expect(timePerUnit([shard(10, 10), shard(30, 10), shard(90, 10), shard(500, 0)]))
		.toMatchObject({ cpu: 3, elapsed: 3, model: null });
});

test('Time per unit counts only one kind of work that called the model and finished something', () => {
	const shard = (id: string, pipeline: string, completed: number | null, modelCalls: number | null) =>
		({ id, pipeline, completed, modelCalls }) as ReadyWork;
	const rows = [shard('worked', 'digest', 5, 5), shard('no-model-call', 'digest', 1, null),
		shard('nothing-finished', 'digest', 0, 2), shard('other-work', 'council', 3, 3)];
	expect(unitWork(rows, 'digest').map((row) => row.id)).toEqual(['worked']);
});

test('A candle chart draws the newest runs that fit, or the page holding the pinned run', () => {
	expect(slotWindow(125, 455, 7, null)).toEqual({ start: 60, end: 125 });
	expect(slotWindow(125, 455, 7, 0)).toEqual({ start: 0, end: 65 });
	expect(slotWindow(40, 455, 7, null)).toEqual({ start: 0, end: 40 });
});

test('A same-window refresh retains good evidence, records the failure and clears it on recovery', () => {
	const date = '2026-12-21';
	const original = { state: 'ok', rows: [{ date, cpuSeconds: 42 }], first: date, through: date,
		lostDays: [], setAside: {} } satisfies SliceResult;
	const first = settleHardwareReading<Answer>(undefined, original, hardwareReadingFault);
	const outage = { ...original, coverage: { served: [], liveGeneratedAt: null, issues: [
		{ from: date, to: date, source: 'live', reason: 'file-missing' }
	] } } satisfies SliceResult;
	const stale = settleHardwareReading(first, outage, hardwareReadingFault);
	expect(stale.displayed).toBe(original);
	expect(stale.failedAttempt).toBe(outage);
	const replacement = { ...original, rows: [{ date, cpuSeconds: 45 }] };
	expect(settleHardwareReading(stale, replacement, hardwareReadingFault)).toEqual({ displayed: replacement, failedAttempt: null });
});

test('A lost day is final, not a fault, while files set aside unread are a fault', () => {
	const date = '2026-12-21';
	const answer = { state: 'ok', rows: [{ date }], first: date, through: date, lostDays: ['2026-12-20'], setAside: {} } satisfies SliceResult;
	expect(hardwareReadingFault(answer)).toBe(false);
	expect(hardwareReadingFault({ ...answer, lostDays: [], setAside: { [date]: 1 } })).toBe(true);
});

test('Hardware tab read plans do not load another tab and keep the requested UTC anchor', () => {
	const span: Range = { from: '2026-12-15', to: '2026-12-21', days: 7, asked: 7 };
	const widest: Range = { from: '2026-09-23', to: span.to, days: 90, asked: 90 };
	const runners = machineReadPlan('runners', span, widest);
	expect(runners.map(({ query, range }) => [query.ledger, range.from, range.to])).toEqual([
		['host-fingerprint', widest.from, span.to], ['task-performance', span.from, span.to], ['task-performance', span.from, span.to]
	]);
	expect(machineReadPlan('resource-use', span, widest).map(({ query }) => query.name))
		.toEqual(['readyTaskQuery', 'shardHostQuery', 'shardRamQuery']);
	const model = machineReadPlan('model-performance', span, widest);
	expect(model.map(({ query }) => [query.name, query.ledger])).toEqual([
		['promptSlotsQuery', 'item-health'], ['peakContextQuery', 'task-performance'],
		['promptReuseBySlotQuery', 'item-health'], ['readAgainstWrittenQuery', 'item-health']
	]);
	expect(model.every(({ range }) => range.from === span.from && range.to === span.to)).toBe(true);
});

test('The peak prompt plus reply is the largest any model server held in that run or day', () => {
	const date = '2026-12-21';
	const server = (run_id: string, peak: number | null) => ({ date, run_id, 'llamacpp:n_tokens_max': peak });
	const rows = [server('one', 900), server('one', 1200), server('two', 700), server('three', null)];
	expect([...peakContext(rows, [date], 'run')]).toEqual([[slotKey(date, 'one'), 1200], [slotKey(date, 'two'), 700]]);
	expect([...peakContext(rows, [date], 'day')]).toEqual([[date, 1200]]);
});

test('Hardware section links use the app base and a closed tab path, never an unknown group address', () => {
	const groups = [{ id: 'task-resources', panels: ['task-cpu'] }];
	expect(machineGroupHref('task-resources', groups, '/project/')).toBe('/project/console/machine/resource-use/#task-resources');
	expect(machineGroupHref('https://outside.invalid/', groups, '/project/')).toBeUndefined();
});

test('Runner run slots count every job of a run, and leave out a job with no run ID', () => {
	const date = '2026-12-21';
	const job = { date, runId: 'run-a', row: 'same-cache' };
	const jobs = [job, job, { ...job, runId: '' }];
	const [day] = runnerSlots(jobs, [date], 'day');
	const [run] = runnerSlots(jobs, [date], 'run');
	expect(day.counts.get('same-cache')).toBe(3);
	expect(run.counts.get('same-cache')).toBe(2);
});

test('Serving ranks processors by Digest medians, not sample counts, and falls back to prefill', () => {
	const date = '2026-12-21';
	const hosts: Row[] = [];
	const tasks: Row[] = [];
	for (const [index, model] of ['same', 'same', 'other', 'other'].entries()) {
		const unit_id = `host-${index}`;
		const cpu_model = `Processor ${index}`;
		hosts.push({ date, run_id: 'run', attempt: 1, unit_id, version: '2026-11-26',
			pipeline_name: 'digest', task_name: 'work', cpu_model, l3_cache_bytes: 16 * 2 ** 20 });
		tasks.push({ date, run_id: 'run', attempt: 1, host_unit_id: unit_id, pipeline_name: 'digest', task_name: 'serve-summarizer',
			task_kind: 'model-serving', subject_id: model, 'llamacpp:prompt_tokens_total': 10 + index,
			'llamacpp:prompt_seconds_total': 1, 'llamacpp:tokens_predicted_total': index === 0 ? 1000 : null,
			'llamacpp:tokens_predicted_seconds_total': 1 });
	}
	const cohorts = servingCohorts(hosts, tasks, [date]);
	const heavier = cohorts.map((one, index) => index === 1 || index === 2
		? { ...one, samples: Array.from({ length: 10 }, () => one.samples[0]) } : one);
	const chosen = servingExtremes(heavier, 2);
	expect(chosen.phase).toBe('prefill');
	expect(chosen.shown).toEqual([cohorts[3].processor, cohorts[0].processor]);
	expect(servingExtremes(cohorts, 4).shown).toHaveLength(4);
	expect(servingExtremes(cohorts.slice(0, 1), 4).phase).toBeNull();
	const judge = { ...cohorts[3], key: 'judge', work: 'judge', pipeline: 'council', task: 'serve-content-similarity-judge',
		samples: [{ date, rates: { prefill: 0.1, decode: null }, cores: null }] };
	expect(servingExtremes([...cohorts, judge], 2).shown).toEqual(chosen.shown);
});

test('Serving reads a Thinkle run through its own host, and only its serving task', () => {
	const date = '2026-12-21';
	const host: Row = { date, run_id: 'run', attempt: 1, unit_id: 'host', version: '2026-11-26',
		pipeline_name: 'thinkle', task_name: 'write', cpu_model: 'Processor', l3_cache_bytes: 16 * 2 ** 20 };
	const serving: Row = { date, run_id: 'run', attempt: 1, host_unit_id: 'host', pipeline_name: 'thinkle',
		task_name: 'serve-thinkle', task_kind: 'model-serving', subject_id: 'writer', 'llamacpp:prompt_tokens_total': 60,
		'llamacpp:prompt_seconds_total': 2, 'llamacpp:tokens_predicted_total': 30, 'llamacpp:tokens_predicted_seconds_total': 10 };
	expect(servingCohorts([host], [serving], [date]).map(({ task, samples }) => [task, samples[0]!.rates]))
		.toEqual([['serve-thinkle', { prefill: 30, decode: 3 }]]);
	expect(servingCohorts([host], [{ ...serving, task_name: 'serve-summarizer' }], [date])).toEqual([]);
});

test('Run prompt percentiles and pooled cache are derived independently of the day', () => {
	const date = '2026-12-21';
	const rows = [
		{ date, run_id: 'one', summary_input_tokens: 100, summary_cached_tokens: 100 },
		{ date, run_id: 'two', summary_input_tokens: 900, summary_cached_tokens: 0 }
	].map((row) => ({ ...row, n_ctx_configured: 2000, n_parallel: 2, summary_kind: 'summarize' }));
	const group = (grain: 'day' | 'run') => hardwareSlots(rows, [date], grain, (row) => ({ date, runId: row.run_id }));
	expect(group('run').map((run) => promptDistributions(run.rows).slots[0].values.mid)).toEqual([100, 900]);
	const day = promptDistributions(group('day')[0].rows);
	expect([day.p90, day.longest]).toEqual([900, 900]);
	const pooled = cacheDistribution(group('day')[0].rows, 'summarize');
	expect(pooled?.pooled).toBe(10);
	expect(pooled?.values.mid).toBe(50);
});

test('The tightest slot has the least room, which need not be the largest share', () => {
	const reading = promptDistributions([[1000, 900], [4000, 3700]].map(([capacity, used]) =>
		({ n_ctx_configured: capacity, n_parallel: 1, summary_input_tokens: used })));
	expect([reading.tightest?.capacity, reading.p90, reading.longest]).toEqual([1000, 3700, 3700]);
});

test('Native task Parquet keeps task CPU, process CPU and paired API RAM distinct', async ({}, info) => {
	const root = info.outputPath('hardware-task-parquet');
	const date = '2026-12-21';
	await buildRows(root, 'task-performance', [{ covers: date, rows: [{
		date, run_id: 'run-a', attempt: 1, pipeline_name: 'digest', task_name: 'work', unit_id: 'task-a',
		host_unit_id: 'host-a', shard: 0, task_kind: 'workflow-task', work_window: 'ready-work', elapsed_ms: 2000,
		model_seconds: 1.5, machine_cpu_busy_pct: 50, machine_cpu_steal_pct: 0, outcome: 'success', completed_count: 2,
		task_cgroup: { reason: null, usage_usec: 3_000_000 },
		machine_memory_total_kib: 8192, machine_memory_available_min_kib: 4096,
		process_measurements: [
			{ role: 'model-server', slot: 0, cpu_time_ms: 600, rss_peak_sampled_kib: 6144 },
			{ role: 'worker', slot: 1, cpu_time_ms: 1000, rss_peak_sampled_kib: null }
		],
		process_inventory_coverage: 'partial'
	}]}]);
	await buildRows(root, 'host-fingerprint', [{ covers: date, rows: [{
		version: '2026-11-26', date, run_id: 'run-a', attempt: 1, unit_id: 'host-a', pipeline_name: 'digest',
		task_name: 'work', shard: 0, cpu_model: 'Measured CPU', cpu_allowed_processors: 4, l3_cache_bytes: 16 * 2 ** 20
	}]}]);
	const read = (query: typeof readyTaskQuery | typeof shardRamQuery | typeof servingProcessQuery) => sliceFromDisk(root, query.ledger, {
		from: date, to: date, columns: query.columns, where: query.where
	});
	const [task, ram, process, host] = await Promise.all([read(readyTaskQuery), read(shardRamQuery), read(servingProcessQuery), sliceFromDisk(root, shardHostQuery.ledger, {
		from: date, to: date, columns: [...shardHostQuery.columns, 'shard', 'l3_cache_bytes']
	})]);
	expect([task.state, ram.state, process.state, host.state]).toEqual(['ok', 'ok', 'ok', 'ok']);
	const hostFor = readyWorkHosts(host.rows);
	const ready = readyWork(task.rows, hostFor);
	expect(timePerUnit(ready)).toEqual({ cpu: 1.5, low: 1.5, high: 1.5, elapsed: 1, model: 0.75 });
	expect(processorUse(ready)).toMatchObject({ task: 1.5, runner: 2, outside: 0.5, runnerShare: 37.5, allowed: [4] });
	const measured = ramEnvelope(shardRam(ram.rows, hostFor), 3);
	expect(measured.most).toBe(4096);
	expect(measured.tight[0]).toMatchObject({ cpu: 'Measured CPU', capacity: 8192, available: 4096, inventory: 'partial',
		processes: [{ role: 'model-server', slot: 0, kib: 6144 }] });
	const serving: Row = { date, run_id: 'run-a', attempt: 1, pipeline_name: 'digest', task_name: 'serve-summarizer',
		host_unit_id: 'host-a', task_kind: 'model-serving', subject_id: 'test-model',
		'llamacpp:prompt_tokens_total': 600, 'llamacpp:prompt_seconds_total': 12 };
	const cores = (rows: readonly Row[]) => cohortCoreDays(servingCohorts(host.rows, [serving], [date], rows)[0]).get(date);
	expect(cores(process.rows)).toEqual({ value: 0.3, count: 1 });
	expect(cores(process.rows.map((row) => ({ ...row, attempt: 2 })))).toBeUndefined();
	expect(cores(process.rows.map((row) => ({ ...row, task_name: 'different-task' })))).toBeUndefined();
	expect(cores(process.rows.map((row) => ({ ...row, process_measurements: null })))).toBeUndefined();
});
function row(reading: ShardReading): ShardReading {
    return { date: '2026-09-02', runId: '2026-09-02-1', shard: 0, ...reading };
}
const FULL: ShardReading[] = [
    row({
        shard: 0,
        serverPromptTokens: 1000,
        serverPromptSeconds: 100,
        cpuModel: 'AMD EPYC 7763 64-Core Processor'
    }),
    row({
        shard: 1,
        serverPromptTokens: 3000,
        serverPromptSeconds: 100,
        cpuModel: 'INTEL(R) XEON(R) PLATINUM 8573C'
    })
];
function readerInput(readings: ShardReading[], planned?: [
    string,
    number
][]) {
    const { hosts, health } = ledgers(readings.map(row));
    const byRun = new Map<string, number>();
    for (const reading of readings) {
        const runId = reading.runId ?? '2026-09-02-1';
        byRun.set(runId, (byRun.get(runId) ?? 0) + 1);
    }
    return { hosts, health, planned: planned === undefined ? byRun : plan(...planned) };
}
function read(readings: ShardReading[], options: {
    planned?: [
        string,
        number
    ][];
} = {}) {
    const input = readerInput(readings, options.planned);
    return machineCounters(input.hosts, input.health, input.planned);
}
test.describe('a shard is a set and never a count', () => {
    const twice = [
        row({ runId: '2026-09-02-3', shard: 0, serverPromptSeconds: 100, serverPromptTokens: 1000 }),
        row({ runId: '2026-09-02-3', shard: 0, serverPromptSeconds: 100, serverPromptTokens: 1000 }),
        row({ runId: '2026-09-02-3', shard: 1, serverPromptSeconds: 300, serverPromptTokens: 3000 })
    ];
    test('one record written twice is counted once', () => {
        const { runs, refused } = read(twice, { planned: [['2026-09-02-3', 2]] });
        expect(refused).toEqual([]);
        expect(runs).toHaveLength(1);
    });
    test('different server counters do not remove a hardware run from the count', () => {
        const disagree = [twice[0], { ...twice[1], serverPromptSeconds: 250 }, twice[2]];
        const { runs, refused } = read(disagree, { planned: [['2026-09-02-3', 2]] });
        expect(runs).toHaveLength(1);
        expect(refused).toEqual([]);
    });
    test('more shards than the run says it had is refused', () => {
        const impossible = [
            row({ runId: '2026-09-02-5', shard: 0 }),
            row({ runId: '2026-09-02-5', shard: 1 })
        ];
        const { runs, refused } = read(impossible, { planned: [['2026-09-02-5', 1]] });
        expect(runs).toEqual([]);
        expect(refused[0].why).toContain('shards');
    });
    test('rows that disagree about the day are not one run', () => {
        const split = [
            row({ runId: '2026-09-02-6', shard: 0, date: '2026-09-02' }),
            row({ runId: '2026-09-02-6', shard: 1, date: '2026-09-03' })
        ];
        const { runs, refused } = read(split);
        expect(runs).toEqual([]);
        expect(refused[0].why).toContain('which day');
    });
    test('a row that does not say which shard it is refuses the run', () => {
        const nameless = [{ ...row({ runId: '2026-09-02-7' }), shard: undefined }];
        const { hosts, health } = ledgers(nameless);
        const { runs, refused } = machineCounters(hosts.map((host) => ({ ...host, shard: '' })), health, plan(['2026-09-02-7', 1]));
        expect(runs).toEqual([]);
        expect(refused[0].why).toContain('which shard');
    });
});
test.describe('two machine records for one shard', () => {
    const SHARD: ShardReading = FULL[0];
    const RUN_ID = SHARD.runId ?? '';
    test('that disagree are refused by name, never read one over the other', () => {
        const { hosts, health } = ledgers([SHARD]);
        const second = {
            ...hosts[0],
            cpu_model: 'INTEL(R) XEON(R) PLATINUM 8573C'
        };
        const { runs, refused } = machineCounters([...hosts, second], health, plan([RUN_ID, 1]));
        expect(runs).toEqual([]);
        expect(refused.map((run) => run.runId)).toEqual([RUN_ID]);
        expect(refused[0].why).toContain('two machine records that disagree');
    });
});
test.describe('the ledgers this reads, over a record written here', () => {
    const counted = () => {
        const { hosts, health } = ledgers([
            ...FULL,
            row({ runId: '2026-09-02-5', shard: 0 }),
            row({ runId: '2026-09-02-5', shard: 1 })
        ]);
        return machineCounters(hosts, health, plan(['2026-09-02-1', 2], ['2026-09-02-5', 1]));
    };
    test('the record reads as one run and one refused run', () => {
        const { runs, refused } = counted();
        expect(runs.map((run) => run.date)).toEqual(['2026-09-02']);
        expect(refused.map((run) => run.runId)).toEqual(['2026-09-02-5']);
    });
    test('an absent ledger is an empty read, never a throw', () => {
        expect(machineCounters([], [], new Map())).toEqual({ runs: [], refused: [] });
    });
});
test.describe('ledger readers respect the fixture root', () => {
    test('an empty root cannot fall back to the populated canary or the archive', async () => {
        const state = test.info().outputPath('state');
        for (const ledger of ['item-health'] as const) {
            await buildLedger(state, { ledger, pinned: '2030-06-15', days: [{ ago: 1, rows: 2 }, { ago: 0, rows: 2 }] });
        }
        const empty = test.info().outputPath('empty');
        mkdirSync(empty, { recursive: true });
        const window = { start: '2030-06-14', end: '2030-06-15' };
        for (const read of [itemHealthRows]) {
            const built = await read(window, state);
            expect(built.read.state).toBe('read');
            expect(built.rows).toHaveLength(4);
            const nothing = await read(window, empty);
            expect(nothing.rows).toEqual([]);
            expect(nothing.read.state).not.toBe('read');
            const again = await read(window, state);
            expect(again.rows).toEqual(built.rows);
        }
    });

    test('Hardware keeps the item and host windows independent of the three-record count', async () => {
        const first = '2026-11-25';
        const [shards, hosts, items] = ['2026-11-26', '2026-11-27', '2026-11-28'];
        const reach = (through: string) => ({ state: 'ok' as const, first, through, lastRows: null, fault: null });
        const ledgers = new Map([
            ['item-health', reach(items)], ['host-fingerprint', reach(hosts)], ['run-shards', reach(shards)]
        ]);
        const ends = { item: items, host: hosts, count: shards };
        const reader = createQueryWindow({
            async reach(ledger) { return ledgers.get(ledger) ?? { state: 'missing', fault: 'not-packed' }; },
            async rows() { throw new Error('Reach must not read Parquet.'); }
        });
        const presets = [1, 3, 7];
        const reaches = Object.fromEntries(await Promise.all(MACHINE_QUERY_GROUPS.map(async ({ id, ledgers }) =>
            [id, await reader.routeReach(ledgers)] as const)));
        for (const { id, queries } of MACHINE_QUERY_GROUPS) {
            for (const query of queries) {
                const span = rangeFor(query, 1, reaches[id], presets);
                expect(span).toMatchObject({ to: ends[id] });
            }
        }
        const history = rangeFor(tokenHistoryQuery, 1, reaches.item, presets);
        expect(history).toEqual(rangeFor(tokenHistoryQuery, 3, reaches.item, presets));
        expect(history).toMatchObject({ from: first, to: items });
        expect(machineCountRange(reaches.count, 1)).toMatchObject({ from: shards, to: shards });
        expect(machineCountRange({ ...reaches.count, ledgers: { ...reaches.count.ledgers, 'run-shards': { state: 'unreachable' } } }, 1)).toBeNull();
        expect(matchingHardwareRange(history, reach(hosts)))
            .toMatchObject({ from: first, to: hosts });
        expect(matchingHardwareRange({ from: items, to: items, days: 1, asked: 1 }, reach(hosts)))
            .toEqual({ state: 'quiet' });
    });

    test('Hardware cannot infer absent host readings on unserved or partly read days', () => {
        const [gap, packedQuiet, partialLive, newerItem] = ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28'];
        const span = { from: gap, to: newerItem, asked: 7, days: 4 };
        const hostAnswer: SliceResult = {
            state: 'ok', first: packedQuiet, through: partialLive, rows: [{ date: partialLive }], lostDays: [],
            setAside: { [partialLive]: 1 },
            coverage: {
                served: [{ from: packedQuiet, to: packedQuiet, source: 'staged' }, { from: partialLive, to: partialLive, source: 'live' }],
                issues: [{ from: gap, to: gap, source: 'staged', reason: 'file-missing' }],
                liveGeneratedAt: `${partialLive}T12:00:00Z`
            }
        };
        expect([gap, packedQuiet, partialLive, newerItem].filter((date) => coversHardwareDay(hostAnswer, span, date)))
            .toEqual([packedQuiet]);
    });
});
test.describe('summary prompts against their own recorded slots', () => {
    const [first, next, mixed, gap, last] = ['2026-09-01', '2026-09-02', '2026-09-03', '2026-09-04', '2026-09-05'];
    const summary = (date: string, tokens: number, context: number, slots = 1): Row =>
        ({ date, summary_input_tokens: tokens, n_ctx_configured: context, n_parallel: slots });
    const chartOptions = {
        frame: frame(760, 220), density: 6, valueTicks: 5, padding: 0.25, number_format: numberFormat,
        rule: { declined: 'The slot comes from each summary prompt record.' }
    };
    test('daily p90 and the day-specific peak use each prompt with its own recorded capacity', () => {
        const reading = summaryContext([
            ...Array.from({ length: 10 }, (_, index) => summary(first, (index + 1) * 100, 4096, 2)),
            summary(next, 512, 1024),
            { date: next, summary_input_tokens: 9_000, n_ctx_configured: 1024 },
            { date: next, label_input_tokens: 20_000, truncation_cap_tokens: 26_000 }
        ], [first, next]);
        expect(reading.days[0].slots).toEqual([{ capacity: 2048, used: 900, room: 1148, measured: 10 }]);
        expect(reading.days[1]).toMatchObject({ recorded: 2, measured: 1, slots: [{ capacity: 1024, used: 512, room: 512 }] });
        expect(reading.days.map(({ peak }) => peak)).toEqual([
            { capacity: 2048, used: 1000, share: 1000 / 2048 },
            { capacity: 1024, used: 512, share: 0.5 }
        ]);
        expect(reading.prompts).toHaveLength(12);
        expect(reading.prompts.at(-1)).toBe(9_000);
        expect(reading.cut).toBe(1);
        const plot = summaryContextChart(reading.days, chartOptions)!;
        const limit = plot.lines.find((line) => line.label === 'Slot capacity')!;
        expect(limit.points.map(({ value }) => value)).toEqual([2048, 1024]);
        const path = [...limit.path.matchAll(/[ML](-?[\d.]+),(-?[\d.]+)/g)];
        expect(path).toHaveLength(3);
        expect(path[0][2]).toBe(path[1][2]);
        expect(path[1][1]).toBe(path[2][1]);
        expect(path[2][2]).not.toBe(path[1][2]);
    });

    test('curves join mixed slots in observed order and break only when no slot has a reading', () => {
        const reading = summaryContext([
            summary(first, 128, 1024), summary(next, 896, 1024),
            { ...summary(mixed, 256, 256), item_started_at: `${mixed}T10:00:00Z` },
            { ...summary(mixed, 1025, 1024), item_started_at: `${mixed}T01:00:00Z` },
            summary(gap, 20, 256, 0), summary(gap, 0, 256), summary(last, 240, 256)
        ], [first, next, mixed, gap, last]);
        expect(reading.days[2].slots).toEqual([
            { capacity: 1024, used: 1025, room: -1, measured: 1 },
            { capacity: 256, used: 256, room: 0, measured: 1 }
        ]);
        expect(reading.days[3]).toMatchObject({ recorded: 1, measured: 0, slots: [] });
        const plot = summaryContextChart(reading.days, chartOptions)!;
        const plotted = (label: string) => plot.lines.find((line) => line.label === label)!;
        const room = plotted('Room before reply');
        expect(room.points.map(({ date, value, alone }) => [date, value, alone])).toEqual([
            [first, 896, false], [next, 128, false], [mixed, 0, false], [mixed, 0, false], [last, 16, true]
        ]);
        expect(room.path).toMatch(/^M[^M]+C[^M]+$/);
        const limit = plotted('Slot capacity').points.filter((point) => point.date === mixed);
        expect(limit.map(({ value }) => value)).toEqual([1024, 256]);
        expect(limit[0].x).toBeLessThan(plot.columns[2]);
        expect(limit[1].x).toBeGreaterThan(plot.columns[2]);
        const used = plotted('Prompt used (p90)');
        expect(room.token).toBe('--chart-run-planned');
        expect(room.strokeStops).toBeUndefined();
        expect(used.points[0].paint).toMatch(/--chart-thermal-ice.*--chart-thermal-blue/);
        expect(used.points[2]).toMatchObject({ value: 1025, paint: 'var(--chart-run-failed)' });
        expect(used.strokeStops?.some(({ paint }) => paint === 'var(--chart-thermal-yellow)')).toBe(true);
    });

    test('an individual overage does not turn its capacity group p90 into an overage', () => {
        const reading = summaryContext([
            ...Array.from({ length: 9 }, () => summary(first, 60, 100)),
            summary(first, 140, 100), summary(first, 210, 200)
        ], [first]);
        expect(reading.days[0].peak).toEqual({ used: 140, capacity: 100, share: 1.4 });
        expect(reading.days[0].slots).toEqual([
            { capacity: 100, used: 60, room: 40, measured: 10 },
            { capacity: 200, used: 210, room: -10, measured: 1 }
        ]);
    });

    test('the log axis adapts to measured limits and keeps a true zero separate from gaps', () => {
        const rows = [summary(first, 2_400, 32_768), summary(next, 3_000, 32_768)];
        const days = summaryContext(rows, [first, next]).days;
        const linear = summaryContextChart(days, chartOptions)!;
        const logOptions = { ...chartOptions, logZeroLane: true };
        const logarithmic = summaryContextChart(days, logOptions)!;
        const promptPoints = (plot: typeof logarithmic) => plot.lines.find(({ label }) => label === 'Prompt used (p90)')!.points;
        const distance = (plot: typeof logarithmic) => {
            const [one, two] = promptPoints(plot);
            return Math.abs(two.y - one.y);
        };
        expect(promptPoints(logarithmic).map(({ value }) => value)).toEqual([2_400, 3_000]);
        expect(distance(logarithmic)).toBeGreaterThan(distance(linear));
        expect(logarithmic.axis.ticks.some(({ value }) => value === 0)).toBe(false);

        const extended = summaryContextChart(summaryContext([
            ...rows, summary(mixed, 9_000, 8_192), summary(last, 7_000, 131_072)
        ], [first, next, mixed, gap, last]).days, logOptions)!;
        expect(extended.axis.domain[1]).toBeGreaterThan(logarithmic.axis.domain[1]);
        expect(extended.axis.domain[1]).toBeGreaterThanOrEqual(131_072);
        const room = extended.lines.find(({ label }) => label === 'Room before reply')!;
        expect(room.points.find(({ date }) => date === mixed)).toMatchObject({ value: 0, y: extended.frame.bottom, alone: true });
        expect(room.points.some(({ date }) => date === gap)).toBe(false);
        expect(room.points.find(({ date }) => date === last)?.alone).toBe(true);
    });
});
