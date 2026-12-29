import { expect, test } from '@playwright/test';

import { gapLines } from '../src/lib/console/explorer/gaps';
import { configuredCatalog } from '../src/lib/data/configured-catalog';

/**
 * What a data-explorer answer says about the days and files its ledgers are
 * missing. Pure: the browser case in `console-data-explorer.spec.ts` drives the
 * same lines through a served index and a real answer.
 */

test('each ledger says what it is missing, lost days first, in the order the ledgers were chosen', () => {
	expect(
		gapLines(configuredCatalog, [
			{ ledger: 'item-health', lostDays: ['2026-08-18', '2026-08-19'], setAside: { '2026-08-20': 2 } },
			{ ledger: 'published', lostDays: [], setAside: { '2026-08': 1 } }
		])
	).toEqual([
		{
			kind: 'lost',
			ledger: 'item-health',
			text: 'There is no item-health record for 18 Aug to 19 Aug 2026, so nothing from those days is in this answer. The record for those days was lost and could not be recovered; they were not quiet days.'
		},
		{
			kind: 'set-aside',
			ledger: 'item-health',
			text: '2 item-health files could not be included when this data was packed, so this answer may be missing their rows. Check the raw files in state/raw/item-health/ first. Files compaction could not read are kept in state/raw/item-health/set-aside/ for review.'
		},
		{
			kind: 'set-aside',
			ledger: 'published',
			text: '1 published file could not be included when this data was packed, so this answer may be missing its rows. Check the raw files in state/raw/published/ first. Files compaction could not read are kept in state/raw/published/set-aside/ for review.'
		}
	]);
});

test('an answer whose ledgers miss nothing says nothing', () => {
	expect(gapLines(configuredCatalog, [])).toEqual([]);
	expect(gapLines(configuredCatalog, [{ ledger: 'host-fingerprint', lostDays: [], setAside: {} }])).toEqual([]);
});
