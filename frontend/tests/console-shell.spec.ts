import { expect, test } from './support/door-page';
import { completenessOf, completenessSentence, untilNextUtcDay } from '../src/lib/console/completeness';
import { computeActiveSection } from '../src/lib/console/track-active-section';
import {
    OPERATIONS_TABS,
    operationsTabHref,
    operationsTabLabel,
    panelsForOperationsTab,
    resolveOperationsTab,
    resolveOperationsTabFromLocation
} from '../src/lib/console/operations/tabs';
const DAY_MS = 86400000;
test.describe('how complete the record is, as arithmetic', () => {
    // 18:23:02 UTC on Sunday 27 September 2026.
    const FINISHED = '2026-09-27T18:23:02Z';
    const at = Date.parse(FINISHED);
    const midnight = Date.parse('2026-09-27T00:00:00Z');
    test('no record is a named absence, and no clock claims nothing about age', () => {
        expect(completenessOf(null, at, 1)).toEqual({ kind: 'unread' });
        expect(completenessOf('not a time', at, 1)).toEqual({ kind: 'unread' });
        expect(completenessOf(FINISHED, null, 1)).toEqual({ kind: 'complete', finished: at });
        expect(completenessSentence({ kind: 'unread' })).toBe('The digest pipeline report did not load.');
    });
    test('the day boundary is 00:00 UTC, and the grace moves only when the count is said', () => {
        expect(completenessOf(FINISHED, midnight + DAY_MS - 1, 1).kind).toBe('complete');
        expect(completenessOf(FINISHED, midnight + 2 * DAY_MS - 1, 1).kind).toBe('complete');
        expect(completenessOf(FINISHED, midnight + 2 * DAY_MS, 1)).toEqual({
            kind: 'behind',
            finished: at,
            missingDays: 1
        });
        // A wider grace says it later, and counts the same days when it does.
        expect(completenessOf(FINISHED, midnight + 3 * DAY_MS, 2)).toEqual({
            kind: 'behind',
            finished: at,
            missingDays: 2
        });
        expect(completenessOf(FINISHED, midnight + 3 * DAY_MS, 1)).toEqual({
            kind: 'behind',
            finished: at,
            missingDays: 2
        });
        // A reader whose clock is behind the record is not told anything is late.
        expect(completenessOf(FINISHED, at - DAY_MS, 1).kind).toBe('complete');
    });
    test('the top labels a missing build update without claiming telemetry has stopped', () => {
        expect(completenessSentence({ kind: 'complete', finished: at })).toBe('');
        expect(completenessSentence({ kind: 'behind', finished: at, missingDays: 1 })).toBe('No newer digest pipeline report for 1 full UTC day.');
        expect(completenessSentence({ kind: 'behind', finished: at, missingDays: 4 })).toBe('No newer digest pipeline report for 4 full UTC days.');
    });
    test('the page looks again at the next 00:00 UTC and not before', () => {
        expect(untilNextUtcDay(at)).toBe(midnight + DAY_MS - at);
        expect(untilNextUtcDay(midnight)).toBe(DAY_MS);
    });
});

test.describe('computeActiveSection scroll-spy stays deterministic', () => {
    const sections = [
        { id: 'how-publishing-went', top: 80 },
        { id: 'where-the-time-went', top: 520 },
        { id: 'what-reached-the-digest', top: 1080 }
    ];

    test('returns null when there are no sections', () => {
        expect(computeActiveSection({
            sections: [],
            thresholdPx: 96,
            viewportHeight: 900,
            scrollY: 0,
            documentHeight: 1200
        })).toBeNull();
    });

    test('keeps the first section at scroll top even when the whole document fits in the viewport', () => {
        expect(computeActiveSection({
            sections: [
                { id: 'first', top: 72 },
                { id: 'last', top: 240 }
            ],
            thresholdPx: 96,
            viewportHeight: 900,
            scrollY: 0,
            documentHeight: 600
        })).toBe('first');
    });

    test('tracks the last section whose heading crossed the threshold', () => {
        expect(computeActiveSection({
            sections: [
                { id: 'how-publishing-went', top: -420 },
                { id: 'where-the-time-went', top: 64 },
                { id: 'what-reached-the-digest', top: 640 }
            ],
            thresholdPx: 96,
            viewportHeight: 900,
            scrollY: 500,
            documentHeight: 2200
        })).toBe('where-the-time-went');
    });

    test('honours click-lock on a middle section even near document bottom', () => {
        expect(computeActiveSection({
            sections: [
                { id: 'how-publishing-went', top: -700 },
                { id: 'where-the-time-went', top: 90 },
                { id: 'what-reached-the-digest', top: 260 }
            ],
            thresholdPx: 96,
            viewportHeight: 900,
            scrollY: 700,
            documentHeight: 1600,
            lockedId: 'where-the-time-went'
        })).toBe('where-the-time-went');
    });

    test('ignores an unknown click-lock id and falls back to viewport position', () => {
        expect(computeActiveSection({
            sections,
            thresholdPx: 96,
            viewportHeight: 900,
            scrollY: 0,
            documentHeight: 2000,
            lockedId: 'missing-group'
        })).toBe('how-publishing-went');
    });

    test('does not jump to the bottom section on a short page when its heading is still low in the viewport', () => {
        expect(computeActiveSection({
            sections: [
                { id: 'how-publishing-went', top: -500 },
                { id: 'where-the-time-went', top: 88 },
                { id: 'what-reached-the-digest', top: 520 }
            ],
            thresholdPx: 96,
            viewportHeight: 900,
            scrollY: 600,
            documentHeight: 1500
        })).toBe('where-the-time-went');
    });

    test('highlights the bottom section once scrolled to the end with its heading in the upper viewport', () => {
        expect(computeActiveSection({
            sections: [
                { id: 'how-publishing-went', top: -900 },
                { id: 'where-the-time-went', top: -220 },
                { id: 'what-reached-the-digest', top: 320 }
            ],
            thresholdPx: 96,
            viewportHeight: 900,
            scrollY: 1100,
            documentHeight: 2000
        })).toBe('what-reached-the-digest');
    });
});

test.describe('Operations horizontal tab mapping', () => {
    test('resolves full-path segments, legacy ?tab= fallbacks, and clean hrefs', () => {
        expect(resolveOperationsTab(null)).toBe('publication');
        expect(resolveOperationsTab('')).toBe('publication');
        expect(resolveOperationsTab('unknown-tab')).toBe('publication');
        expect(resolveOperationsTab('gardener')).toBe('gardener');
        expect(resolveOperationsTabFromLocation('corpus', 'gardener')).toBe('corpus');
        expect(resolveOperationsTabFromLocation(undefined, 'council')).toBe('council');
        expect(resolveOperationsTabFromLocation('', null)).toBe('publication');
        expect(operationsTabHref('corpus')).toBe('/console/operations/corpus/');
        expect(operationsTabHref('gardener', '/yen-idhazh')).toBe('/yen-idhazh/console/operations/gardener/');
        expect(operationsTabLabel('publication')).toBe('Pages & Live');
        expect(operationsTabLabel('gardener')).toBe('Gardener');
        expect(OPERATIONS_TABS.map((tab) => [tab.id, tab.icon])).toEqual([
            ['publication', 'zap'],
            ['corpus', 'layers'],
            ['council', 'council'],
            ['gardener', 'gardener-compact'],
            ['thinkle', 'lab']
        ]);
    });

    test('partitions every configured Operations panel cleanly across the tabs', () => {
        const configured = ['pages-publication', 'live-telemetry', 'corpus-harvester', 'council-runs', 'gardener-activity',
            'ledger-storage', 'ledger-ranking', 'thinkle'];
        const partitioned = OPERATIONS_TABS.flatMap((tab) => panelsForOperationsTab(configured, tab.id));
        expect(partitioned).toEqual(configured);
        expect(new Set(partitioned).size).toBe(configured.length);
        expect(panelsForOperationsTab(configured, 'publication')).toEqual(['pages-publication', 'live-telemetry']);
        expect(panelsForOperationsTab(configured, 'corpus')).toEqual(['corpus-harvester']);
        expect(panelsForOperationsTab(configured, 'council')).toEqual(['council-runs']);
        expect(panelsForOperationsTab(configured, 'gardener')).toEqual(
            ['gardener-activity', 'ledger-storage', 'ledger-ranking']);
        expect(panelsForOperationsTab(configured, 'thinkle')).toEqual(['thinkle']);
    });
});
