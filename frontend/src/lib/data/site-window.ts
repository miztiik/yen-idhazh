/**
 * Which UTC days of a ledger does the site staging copy keep?
 *
 * The site build copies each published ledger's indexes trimmed to a window: the
 * `windowDays` UTC days that end on the newest day the ledger's indexes name. It keeps
 * every entry that overlaps that window, so a month or a year can reach further back, and
 * drops every entry that ends before it. `frontend/scripts/published-ledgers.mjs` trims by
 * this rule. The explorer's repository source does not use this window.
 *
 * The shared UTC window helper has no runtime dependencies.
 */

import { publicationDayWindow } from '../../../../packages/common-contracts/src/utc-publication-window.ts';
import type { DateStamp } from './slice-shapes';

/** The oldest UTC day the site copy keeps: the first of the `windowDays` days that end on
 *  `newest`, the newest day the ledger's indexes name. */
export function siteKeepsFrom(newest: DateStamp, windowDays: number): DateStamp {
	return publicationDayWindow(newest, windowDays, 'right').start;
}
