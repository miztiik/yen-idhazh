/** Which article kinds should a reader see on a story? */
import { expect, test } from '@playwright/test';
import { articleKindLabel } from '../src/lib/payload/classifiers';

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
