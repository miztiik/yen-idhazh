/** Deterministic machine data rules over bounded fixtures; no browser, build, or layout matrix. */
import { expect, test } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { summaryContext } from '../src/lib/console/machine/summary-context';
import { contextRoomPaint, contextRoomScale, summaryContextChart } from '../src/lib/console/machine/summary-context-chart';
import { numberFormat } from './support/number-format';
import { frame } from '../src/lib/charts/frame';
import { machineCounters } from '../src/lib/console/machine/counters';
import type { Row, SliceResult } from '../src/lib/data/ledger';
import { MACHINE_QUERY_GROUPS, machineCountRange, matchingHardwareRange, tokenHistoryQuery } from '../src/lib/console/machine/query-groups';
import { coversHardwareDay } from '../src/lib/console/machine/records';
import { createQueryWindow, rangeFor } from '../src/lib/console/queries/window';
import { itemHealthRows } from '../src/lib/server/ledger-rows';
import { buildLedger } from './support/ledger-lifecycle';
import { ledgers, plan, type ShardReading } from './support/machine-rows';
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
                if (query.name === 'memoryHeldQuery') expect(span).toMatchObject({ from: items, days: 1 });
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
    const scale = contextRoomScale([0.18, 0.34, 0.55]);

    test('daily p90 and the window peak use each prompt with its own recorded capacity', () => {
        const reading = summaryContext([
            ...Array.from({ length: 10 }, (_, index) => summary(first, (index + 1) * 100, 4096, 2)),
            summary(next, 512, 1024),
            { date: next, summary_input_tokens: 9_000, n_ctx_configured: 1024 },
            { date: next, label_input_tokens: 20_000, truncation_cap_tokens: 26_000 }
        ], [first, next]);
        expect(reading.days[0].slots).toEqual([{ capacity: 2048, used: 900, room: 1148, measured: 10 }]);
        expect(reading.days[1]).toMatchObject({ recorded: 2, measured: 1, slots: [{ capacity: 1024, used: 512, room: 512 }] });
        expect(reading.peak).toEqual({ date: next, capacity: 1024, used: 512, share: 0.5 });
        expect(reading.prompts).toHaveLength(12);
        expect(reading.prompts.at(-1)).toBe(9_000);
        expect(reading.cut).toBe(1);
        const plot = summaryContextChart(reading.days, scale, chartOptions)!;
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
        const plot = summaryContextChart(reading.days, scale, chartOptions)!;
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
        expect(plotted('Prompt used (p90)').points.some(({ value }) => value === 1025)).toBe(true);
        expect(room.points[0].paint).toBe('var(--chart-context-room-wide)');
        expect(room.points[2].paint).toBe('var(--chart-context-room-hot)');
        expect(room.strokeStops?.some(({ paint }) => paint === 'var(--chart-context-room-cool)')).toBe(true);
        expect(contextRoomPaint(0.4, contextRoomScale([0.15, 0.25, 0.3]))).toBe('var(--chart-context-room-wide)');
    });

    test('an individual overage does not turn its capacity group p90 into an overage', () => {
        const reading = summaryContext([
            ...Array.from({ length: 9 }, () => summary(first, 60, 100)),
            summary(first, 140, 100), summary(first, 210, 200)
        ], [first]);
        expect(reading.peak).toMatchObject({ date: first, used: 140, capacity: 100, share: 1.4 });
        expect(reading.days[0].slots).toEqual([
            { capacity: 100, used: 60, room: 40, measured: 10 },
            { capacity: 200, used: 210, room: -10, measured: 1 }
        ]);
    });
});
