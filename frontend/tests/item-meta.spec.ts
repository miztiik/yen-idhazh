/** Which article kinds and folded coverage links should a reader see on a story? */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';
import { foldedMembers, fullCoverageStacks } from '../src/lib/day-shape';
import { storyHref } from '../src/lib/links';
import { articleKindLabel } from '../src/lib/payload/classifiers';
import { COVERAGE_NAMES_MAX } from '../src/lib/payload/project';
import type { DigestViewItem } from '../src/lib/payload/types';
import { renderConfigured, serverCompiler, type Rewrite } from './support/server-render';

test('coverage links open a dated story under the configured site base', () => {
    const date = '2026-08-19';
    const itemId = 'ai-0000000001';
    expect(storyHref('/digest-site', date, itemId)).toBe('/digest-site/2026-08-19/#ai-0000000001');
    expect(storyHref('', date, itemId)).toBe('/2026-08-19/#ai-0000000001');
});

test.describe('the card names the article kind only where it helps the reader', () => {
    test('announcement, research and opinion have labels; report and analysis do not', () => {
        expect(articleKindLabel('announcement')).toBe('Announcement');
        expect(articleKindLabel('research')).toBe('Research');
        expect(articleKindLabel('opinion')).toBe('Opinion');
        expect(articleKindLabel('report')).toBeNull();
        expect(articleKindLabel('analysis')).toBeNull();
    });

    test('missing and unknown article kinds do not produce a label', () => {
        expect(articleKindLabel()).toBeNull();
        expect(articleKindLabel(null)).toBeNull();
        expect(articleKindLabel('government')).toBeNull();
        expect(articleKindLabel('community')).toBeNull();
    });
});

test('all folded outlets and repeat-outlet pieces stay reachable via native details disclosure', async ({}, info) => {
    const mkItem = (
        id: string,
        sourceName: string,
        rankScore: number,
        sameStoryAs: string | null,
        publishedAt: string | null
    ): DigestViewItem => ({
        item_id: id,
        section_id: 'ai',
        tags: [],
        title: `Headline ${id}`,
        summary: `Summary ${id}.`,
        reader_note: null,
        band: 'high',
        band_reason: null,
        truncated: false,
        visual: null,
        source_name: sourceName,
        source_id: sourceName.toLowerCase().replaceAll(' ', '-'),
        source_url: `https://example.test/${id}`,
        published_at: publishedAt,
        time_source: publishedAt ? 'feed' : 'unknown',
        carried_by: 1,
        watchlist_hit: false,
        on_front_page: false,
        rank_score: rankScore,
        also_covered_by: 9,
        same_story_as: sameStoryAs,
        covered_by: [],
        introduced_by_run: 1,
        also_ran_earlier: []
    });

    const anchor = mkItem('article-lead000000000001', 'Lead Wire', 0.99, null, '2026-12-13T18:00:00Z');
    const outlets = ['Alpha', 'Beta', 'Gamma', 'Delta', 'Epsilon', 'Zeta', 'Eta', 'Theta', 'Iota'];
    const others = outlets.map((name, idx) =>
        mkItem(
            `article-fold00000000000${idx + 1}`,
            name,
            0.9 - idx * 0.05,
            anchor.item_id,
            `2026-12-13T${String(17 - idx).padStart(2, '0')}:15:00Z`
        )
    );
    const repeatAlpha = mkItem(
        'article-fold000000000099',
        'Alpha',
        0.25,
        anchor.item_id,
        '2026-12-13T07:45:00Z'
    );
    const sameAsLead = mkItem(
        'article-fold000000000098',
        'Lead Wire',
        0.35,
        anchor.item_id,
        '2026-12-13T08:30:00Z'
    );
    const items = [anchor, ...others, repeatAlpha, sameAsLead];

    const folded = foldedMembers(items, true, '');
    expect(folded.size).toBe(11);

    const stacks = fullCoverageStacks(items);
    const leadStack = stacks.get(anchor.item_id)!;
    // Every single folded article (all 11) is in the anchor's stack!
    expect(leadStack.map((entry) => entry.item_id)).toHaveLength(11);
    expect(new Set(leadStack.map((entry) => entry.item_id))).toEqual(folded);
    // Inline preview keeps the top COVERAGE_NAMES_MAX distinct other outlets in rank order.
    expect(leadStack.slice(0, COVERAGE_NAMES_MAX).map((entry) => entry.source_name)).toEqual([
        'Alpha',
        'Beta',
        'Gamma'
    ]);
    // Duplicate Alpha entries get distinct UTC disambiguators.
    const alphaEntries = leadStack.filter((entry) => entry.source_name === 'Alpha');
    expect(alphaEntries.map((entry) => entry.disambiguator)).toEqual(['17:15 UTC', '07:45 UTC']);

    const compiled = serverCompiler(info.outputPath('item-meta'));
    const lib = (file: string) => pathToFileURL(resolve('src', 'lib', `${file}.ts`)).href;
    const rewrite: Rewrite[] = [
        ['$app/paths', pathToFileURL(resolve('tests', 'support', 'asset-base-stub.mjs')).href]
    ];
    // Provide a tiny base stub for server-side compilation of ItemMeta + ReadAloud + SourceLink.
    const { writeFileSync, mkdirSync } = await import('node:fs');
    const outDir = info.outputPath('item-meta');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(resolve(outDir, 'paths.mjs'), "export const base = '';\n", 'utf8');
    const metaRewrites: Rewrite[] = [
        ['$app/paths', './paths.mjs'],
        ['$lib/links', lib('links')],
        ['$lib/payload/project', lib('payload/project')],
        ['./AskAboutStory.svelte', './AskAboutStory.server.mjs'],
        ['./ReadAloud.svelte', './ReadAloud.server.mjs'],
        ['./SourceLink.svelte', './SourceLink.server.mjs']
    ];
    // A page with no chat draws no Ask link; this card's links are what is under test.
    writeFileSync(resolve(outDir, 'state.mjs'), 'export const page = { data: {} };\n', 'utf8');
    await compiled('src/lib/components/ChatGlyph.svelte', 'ChatGlyph', []);
    await compiled('src/lib/components/AskAboutStory.svelte', 'AskAboutStory', [
        ['$app/paths', './paths.mjs'],
        ['$app/state', './state.mjs'],
        ['./ChatGlyph.svelte', './ChatGlyph.server.mjs']
    ]);
    await compiled('src/lib/components/SoundMeter.svelte', 'SoundMeter', [
        ['$lib/speech/listening-context', lib('speech/listening-context')],
        ['$lib/speech/measure-loudness', lib('speech/measure-loudness')],
        ['$lib/speech/shape-sound-bars', lib('speech/shape-sound-bars')]
    ]);
    await compiled('src/lib/components/SentenceRing.svelte', 'SentenceRing', []);
    await compiled('src/lib/components/ReadAloud.svelte', 'ReadAloud', [
        ['$lib/speech/describe-story', lib('speech/describe-story')],
        ['$lib/speech/listening-context', lib('speech/listening-context')],
        ['./SentenceRing.svelte', './SentenceRing.server.mjs'],
        ['./SoundMeter.svelte', './SoundMeter.server.mjs']
    ]);
    await compiled('src/lib/components/SourceLink.svelte', 'SourceLink', []);
    const modPath = await compiled('src/lib/components/ItemMeta.svelte', 'ItemMeta', metaRewrites);
    void rewrite;
    const ItemMeta = (await import(pathToFileURL(modPath).href)).default;

    const html = renderConfigured(ItemMeta, {
        props: {
            item: anchor,
            onDate: '2026-12-13',
            stack: leadStack
        }
    }).body;

    expect(html).toContain('data-coverage-disclosure');
    expect(html).toContain('data-coverage-more="8"');
    expect(html).toContain('and 8 more');
    for (const id of folded) {
        expect(html).toContain(`href="/2026-12-13/#${id}"`);
    }
    const css = [...compiled.css.values()].join('\n');
    expect(css).toContain('::details-content');
    expect(css).toContain('display: contents');
});
