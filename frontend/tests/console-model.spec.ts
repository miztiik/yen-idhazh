/** The protected card vocabulary and its declared polarity, without a presentation matrix. */
import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cardColumns } from '../src/lib/console/model/cards';
import { routeConsoles } from '../src/lib/server/config';
import { CONSOLE_MODEL_LABELS_PAGE } from '../scripts/doc-test-inputs';

test('every column has a configured better direction', () => {
    const polarity = routeConsoles().model.polarity ?? {};
    for (const column of cardColumns) {
        expect(polarity[column.key], `${column.label} has no direction in config/console/model.json`).toBeDefined();
    }
    expect(cardColumns.filter((column) => polarity[column.key] !== 'no-agreed-direction').length,
        'no column has a direction any more, so every card paints neutral').toBeGreaterThan(0);
});

test('the retained card labels and explanations match their documented readings', () => {
    const document = readFileSync(resolve('..', CONSOLE_MODEL_LABELS_PAGE), 'utf8');
    const start = document.indexOf('| Label | The line under it |');
    expect(start).toBeGreaterThan(-1);
    const rows: { label: string; line: string }[] = [];
    for (const row of document.slice(start).split('\n').slice(2)) {
        if (!row.startsWith('|')) break;
        const cells = row.split('|').slice(1, -1).map((cell) => cell.trim());
        rows.push({ label: cells[0], line: cells[1] === '-' ? '' : cells[1] });
    }
    expect(cardColumns.map(({ label, line }) => ({ label, line }))).toEqual(rows);
});
