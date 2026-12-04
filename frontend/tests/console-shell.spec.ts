import { expect, test } from './support/door-page';
import { completenessOf, completenessSentence, untilNextUtcDay } from '../src/lib/console/completeness';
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
