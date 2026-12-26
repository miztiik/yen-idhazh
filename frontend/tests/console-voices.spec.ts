import { writeFileSync } from 'node:fs';
import { test, expect } from './support/door-page';
import { reliabilityPublished, sourceHealthView, type SourceHealthView } from '../src/lib/server/payload';
import { yieldChart, yieldSlots } from '../src/lib/console/voices/source-yield';
/** A view the way the producer writes it today, built rather than read.
 *
 * Built, because the question is what the reader does with a shape no committed
 * file has to keep having. A fixture taken off the archive answers it until the
 * day the archive stops carrying that shape, and then it answers nothing while
 * still passing (`CLAUDE.md` section 12).
 */
function view(): SourceHealthView {
    return {
        version: '2026-12-24',
        generated_at: '2026-09-14T06:00:00Z',
        run_id: '2026-09-14-1',
        headline_sentence: 'Nothing on this page is outside its bound.',
        reliability_floor: 0.5,
        reliability_window_days: 30,
        min_complete_days: 30,
        complete_dates: 9,
        yield_readable: false,
        first_date: '2026-09-05',
        last_date: '2026-09-13',
        yield_alarm_point: 0.5,
        yield_alarm_min_decisions: 30,
        dwell_days: 14,
        auto_retire: false,
        dwell_dates: [],
        sources: [
            {
                source_id: 'canary-one',
                title: 'Canary One',
                availability: 'answering',
                retired: false,
                retired_on: null,
                opportunities: 12,
                publications: 9,
                source_failures: 1,
                reliability: 0.75,
                reliability_articles: 8,
                recent_days: [],
                days_under_the_mark: 0,
                retires_on: null
            }
        ]
    };
}
test('source yield sums each day across sources and stacks published under lost', () => {
    const day = (date: string, opportunities: number, publications: number, source_failures: number) =>
        ({ date, opportunities, publications, source_failures });
    const [row] = view().sources;
    const saved = { ...view(), dwell_dates: ['2026-09-12', '2026-09-13'], sources: [
        { ...row!, recent_days: [day('2026-09-12', 6, 3, 2), day('2026-09-13', 2, 1, 0)] },
        { ...row!, source_id: 'canary-two', recent_days: [day('2026-09-12', 4, 1, 3)] }
    ] };
    const slots = yieldSlots(saved);
    const chart = yieldChart(slots, true, 5);
    expect(chart.parts.map((part) => [part.label, part.counts])).toEqual([
        ['Published', [4, 1]], ['Other unpublished', [1, 1]], ['Lost to the source', [5, 0]]
    ]);
    expect(chart.stackOrder).toBe('series');
    expect(chart.headline.values).toEqual([40, null]);
    expect(yieldChart(slots, false, 5).headline).toMatchObject({ unit: 'count', values: [4, 1] });
});
test('a view published before the factor counted articles keeps its count', ({}, testInfo) => {
    const [{ reliability_articles, ...row }] = view().sources;
    const path = testInfo.outputPath('source-health.json');
    writeFileSync(path, JSON.stringify({ ...view(), sources: [{ ...row, reliability_reads: reliability_articles }] }));
    expect(sourceHealthView(path)?.sources[0]?.reliability_articles).toBe(8);
});
test('a view written before the ranking factor existed draws an absence, not a crash', () => {
    // The reliability fields landed on 2026-09-14, and a page that read
    // `row.reliability.toFixed(3)` off an older view without asking threw during
    // prerender and took the whole route out of the build - the census and the
    // failure list with it, neither of which needs the field.
    //
    // The key is removed from a built view rather than counted in the committed
    // tree. A test that asserted "some committed view still lacks the field" goes
    // green today and red on the day the last old view ages out, which is a date
    // on the calendar rather than a change anybody made.
    expect(reliabilityPublished(view()), 'a current view reads as unpublished').toBe(true);
    const old = view() as Partial<SourceHealthView>;
    delete old.reliability_floor;
    delete old.reliability_window_days;
    delete old.headline_sentence;
    for (const row of old.sources ?? []) {
        delete (row as Partial<(typeof row)>).reliability;
        delete (row as Partial<(typeof row)>).reliability_articles;
    }
    expect(reliabilityPublished(old as SourceHealthView), 'a view from before the field reads as carrying it, so the page would draw a bar over nothing').toBe(false);
    // And the two states either side of the guard are distinguishable from
    // absence: no view at all is also false, and that is the state the panel was
    // already drawing an absence for.
    expect(reliabilityPublished(null)).toBe(false);
});
