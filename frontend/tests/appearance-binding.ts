/** Expose the CSS projection and its results to the Python contract binding. */
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import { DEFAULTS, renderFrameCss } from '../scripts/build-frame-css.mjs';
import { frameCssInputSchema } from '../scripts/validate-frame-css';
import { CONSOLE_STYLE_DEFAULTS } from '../src/lib/console/console-style';
import { CONFIDENCE_BANDS, READER_PALETTE_DEFAULTS } from '../scripts/reader-palette';
import { DEFAULT_COMPARISON_COLORS } from '../src/lib/visual/comparison-colors';

const cases: unknown[] = JSON.parse(readFileSync(0, 'utf8'));
const results = [];
for (const value of cases) {
	try {
		frameCssInputSchema.parse(value);
		await renderFrameCss(value as Parameters<typeof renderFrameCss>[0]);
		results.push(true);
	} catch {
		results.push(false);
	}
}
console.log(JSON.stringify({
	schema: z.toJSONSchema(frameCssInputSchema),
	defaults: DEFAULTS,
	consoleDefaults: CONSOLE_STYLE_DEFAULTS,
	readerDefaults: READER_PALETTE_DEFAULTS,
	confidence: {
		light: [...CONFIDENCE_BANDS.light].sort(),
		dark: [...CONFIDENCE_BANDS.dark].sort()
	},
	comparisonDefaults: DEFAULT_COMPARISON_COLORS,
	results
}));
