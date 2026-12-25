/** Deterministic Voices classification rules over small in-memory days; no browser or build. */
import { expect, test } from '@playwright/test';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RUN_GRAIN_COLLAPSE_DAYS } from '../src/lib/console/project-run-day-series';
import { failingPerDay, feedHealthData, feedHealthTrend } from '../src/lib/console/voices/feed-health-series';
import {
    classificationSlots,
    classificationTrends,
    coveredPerDay,
    shapeClassificationData,
    stanceTrends,
    voicesTrend,
    type ClassificationBucket,
    type ClassificationLiveData
} from '../src/lib/console/voices/classification-series';
import { projectClassificationDay } from '../src/lib/console/voices/project-classification-day';
import { voicesTabHref, voicesTabs } from '../src/lib/console/voices/voices-tabs';
import { projectDayValue } from '../src/lib/payload/project';
import { classificationLiveData } from '../src/lib/server/classification-live';

const NEWEST = Date.UTC(2026, 11, 18);

function bucket(date: string, run: number | null): ClassificationBucket {
    return {
        day: date, key: run === null ? date : `${date}-run-${run}`, label: date, run, total: 2,
        categories: { opinion: 2 }, sentiment: { positive: 2 }, sections: { ai: 2 }, tags: {},
        publishers: { Alpha: 2 }, stances: {}
    };
}

/** Consecutive UTC days ending on the newest, each with two runs. */
function series(days: number): ClassificationLiveData {
    const dates = Array.from({ length: days }, (_, index) =>
        new Date(NEWEST - (days - 1 - index) * 86_400_000).toISOString().slice(0, 10));
    return {
        through: dates.at(-1) ?? null,
        days: dates.map((date) => ({ date, day: bucket(date, null), runs: [bucket(date, 1), bucket(date, 2)] }))
    };
}

test('a window at the collapse threshold draws one summary per day, a shorter one draws every run', () => {
    const data = series(40);
    expect(classificationSlots(data, 'run', 14)).toHaveLength(28);
    expect(classificationSlots(data, 'run', RUN_GRAIN_COLLAPSE_DAYS)).toHaveLength(RUN_GRAIN_COLLAPSE_DAYS);
    expect(classificationSlots(data, 'day', 14)).toHaveLength(14);
});

test('a tab ships only its own fields, and run buckets only where a run chart can still draw', () => {
    const shaped = shapeClassificationData(series(40), ['publishers']);
    expect(shaped.days.at(-1)?.day.publishers).toEqual({ Alpha: 2 });
    expect(shaped.days.at(-1)?.day.categories).toEqual({});
    expect(shaped.days.filter(({ runs }) => runs.length > 0)).toHaveLength(RUN_GRAIN_COLLAPSE_DAYS - 1);
    expect(shaped.days.at(-RUN_GRAIN_COLLAPSE_DAYS)?.runs).toEqual([]);
    // The widest window that still draws runs must find every run it asks for.
    expect(classificationSlots(shaped, 'run', RUN_GRAIN_COLLAPSE_DAYS - 1)).toHaveLength((RUN_GRAIN_COLLAPSE_DAYS - 1) * 2);
});

test('counting a committed day directly matches counting it after the page projection', () => {
    const date = '2026-12-18';
    const committed = {
        runs: [{ n: 1 }, { n: 2 }],
        items: [
            {
                item_id: 'a', source_name: 'Alpha', section_id: 'ai', tags: ['policy'], article_kind: 'opinion',
                sentiment: 'positive', introduced_by_run: 1,
                stances: [{ axis: 'stance-on-borders', value: 'nationalism' }]
            },
            {
                item_id: 'b', source_name: 'Beta', section_id: 'india', tags: [], article_kind: 'report',
                sentiment: 'negative', introduced_by_run: 2
            }
        ]
    };
    const lean = projectClassificationDay({ date, items: committed.items, runs: committed.runs });
    const page = projectClassificationDay({ ...projectDayValue(committed), date });
    expect(lean).toEqual(page);
    expect(lean.day.publishers).toEqual({ Alpha: 1, Beta: 1 });
});

test('a published day is counted again only when its file changes', () => {
    const published = mkdtempSync(join(tmpdir(), 'voices-classification-'));
    try {
        const folder = join(published, 'digest', '2026', '12', '18');
        const file = join(folder, 'digest.json');
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(published, 'publication.json'), JSON.stringify({
            version: '2026-12-21', changelog: [], dates: ['2026-12-18'], total_bytes: 1, total_items: 1,
            entries: [{ root: 'public', path: 'digest/2026/12/18/digest.json', bytes: 1, items: 1 }]
        }));
        const item = (id: string) => ({ item_id: id, source_name: 'Alpha', introduced_by_run: 1 });
        const write = (ids: string[], seconds: number) => {
            writeFileSync(file, JSON.stringify({ items: ids.map(item), runs: [{ n: 1 }] }));
            utimesSync(file, seconds, seconds);
        };
        const root = join(published, 'digest');
        write(['a'], 1_800_000_000);
        const first = classificationLiveData(90, root);
        expect(first.days[0]?.day.total).toBe(1);
        expect(classificationLiveData(90, root).days[0]).toBe(first.days[0]);
        write(['a', 'b'], 1_800_000_100);
        expect(classificationLiveData(90, root).days[0]?.day.total).toBe(2);
    } finally {
        rmSync(published, { recursive: true, force: true });
    }
});

test('stacked charts put the largest share at the bottom, and only sentiment keeps a fixed order', () => {
    const slots = classificationSlots(series(3), 'day', 3);
    const stacked = [
        ...classificationTrends(slots, { sections: 6, tags: 6 }),
        ...stanceTrends(slots),
        voicesTrend(slots, 5)
    ].filter((trend) => trend.mode === 'stacked');
    expect(stacked.map(({ id }) => id)).toContain('sections');
    expect(stacked.map(({ id }) => id)).toContain('voices');
    for (const trend of stacked) expect(trend.stackOrder, trend.id).toBe(trend.id === 'sentiment' ? 'series' : 'descending');
});

test('the headline above a chart is the share its bars cover on each UTC day, empty where a day had no articles', () => {
    const days: ClassificationBucket[] = [
        { ...bucket('2026-12-17', null), total: 8, categories: { report: 2, unclassified: 6 } },
        { ...bucket('2026-12-18', null), total: 0, categories: {} }
    ];
    const categories = classificationTrends(days, { sections: 6, tags: 6 })[0]!;
    expect(categories.headLabel).toBe('Classified');
    expect(categories.headPolarity).toBe('higher-is-better');
    expect(coveredPerDay(days, categories)).toEqual([
        { day: '2026-12-17', value: 25 }, { day: '2026-12-18', value: null }
    ]);
});

test('article kinds take one colour each in taxonomy order and leave unclassified out of the bars', () => {
    const slot: ClassificationBucket = {
        ...bucket('2026-12-18', null), total: 8,
        categories: { report: 1, analysis: 1, research: 1, announcement: 1, opinion: 1, unclassified: 3 }
    };
    const categories = classificationTrends([slot], { sections: 6, tags: 6 })[0]!;
    const fills = Object.fromEntries(categories.series.map(({ label, fill }) => [label, fill]));
    expect(fills).toEqual({
        Report: 'var(--kind-0)', Analysis: 'var(--kind-1)', Research: 'var(--kind-2)',
        Announcement: 'var(--kind-3)', Opinion: 'var(--kind-4)'
    });
    expect(categories.excluded?.[0]).toMatchObject({ key: slot.key, count: 3, share: 3 / 8 });
});

test('a feed counts once per column by its worst result, and runs are numbered by run number, not text', () => {
    const read = (runId: string, feedId: string, outcome: string, items: number) => ({
        runId, date: runId.slice(0, 10), feedId, checkedAt: `${runId.slice(0, 10)}T00:00:00Z`, outcome, items
    });
    const { days } = feedHealthData([
        read('2026-12-18-900', 'a', 'ok', 3), read('2026-12-18-900', 'b', 'transient', 0), read('2026-12-18-900', 'c', 'ok', 0),
        read('2026-12-18-1000', 'a', 'blocked', 0), read('2026-12-18-1000', 'b', 'skipped', 0), read('2026-12-18-1000', 'c', 'robots_denied', 0)
    ]);
    const [day] = days;
    expect(day!.runs.map(({ label }) => label)).toEqual(['18 Dec, run 1', '18 Dec, run 2']);
    expect(day!.runs[0]!.outcomes).toMatchObject({ healthy: 1, failed: 1, empty: 1 });
    expect(day!.day.outcomes).toMatchObject({ failed: 2, empty: 1, healthy: 0 });
    expect(failingPerDay([day!.day])).toEqual([{ day: '2026-12-18', value: 3 }]);
    const trend = feedHealthTrend(day!.runs);
    expect(trend.stackOrder).toBe('descending');
    expect(trend.excluded?.[0]?.share).toBeCloseTo(1 / 3, 5);
});

test('the Voices page keeps its own address and the new tab honours the base path', () => {
    expect(voicesTabHref('voices')).toBe('/console/voices/');
    expect(voicesTabHref('classification', '/yen-idhazh/')).toBe('/yen-idhazh/console/voices/classification/');
    expect(voicesTabHref('not-a-tab')).toBe('/console/voices/');
    expect(voicesTabs().map(({ id }) => id)).toEqual(['voices', 'classification']);
});
