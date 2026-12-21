/** Which appearance settings can the CSS producer safely render? */
import { z } from 'zod';
import { FrameCssFieldsSchema, FrameCssSchema } from './frame-css.schema.ts';
import type { ConsoleStyleConfig } from '../src/lib/console/console-style';
import type { ReaderPaletteConfig } from './reader-palette';
import { CONFIDENCE_BANDS } from './reader-palette.ts';
import { consoleCssInputSchema, cssColor, validateResolvedConsoleCss } from './validate-console-css.ts';
import { readerCssInputSchema, validateResolvedReaderCss } from './validate-reader-css.ts';

const themeSchema = z.object({
	gradient_enabled: z.boolean(), elevation_enabled: z.boolean(), display_face_enabled: z.boolean(),
	surface_tint_alpha: z.number().min(0).max(0.15),
	movement_good_light: cssColor, movement_bad_light: cssColor,
	movement_good_dark: cssColor, movement_bad_dark: cssColor
}).partial();
const motionSchema = z.object({
	enabled: z.boolean(), duration_fast_ms: z.int().min(0).max(400),
	duration_base_ms: z.int().min(0).max(600)
}).partial();
const signColors = z.object({ measure: cssColor, above_zero: cssColor, below_zero: cssColor }).partial();

export const frameCssInputSchema = z.object({
	frame: FrameCssFieldsSchema.partial().optional(),
	theme: themeSchema.optional(),
	motion: motionSchema.optional(),
	chart: z.object({ palette: z.enum(['categorical', 'spectral', 'piyg', 'sequential']).optional() }).optional(),
	console_style: consoleCssInputSchema.optional(),
	reader_palette: readerCssInputSchema.optional(),
	story_comparison_colors: z.object({ light: signColors.optional(), dark: signColors.optional() }).optional()
});

export function validateResolvedFrameCss(
	frame: unknown,
	theme: {
		movement_good_light: string; movement_bad_light: string;
		movement_good_dark: string; movement_bad_dark: string;
	},
	motion: { duration_fast_ms: number; duration_base_ms: number },
	style: ConsoleStyleConfig,
	reader: ReaderPaletteConfig
): void {
	FrameCssSchema.parse(frame);
	validateResolvedConsoleCss(style);
	validateResolvedReaderCss(reader);
	if (motion.duration_fast_ms > motion.duration_base_ms) {
		throw new Error('motion.duration_fast_ms must not exceed duration_base_ms');
	}
	for (const mode of ['light', 'dark'] as const) {
		const good = theme[`movement_good_${mode}`];
		const bad = theme[`movement_bad_${mode}`];
		if (good === bad || CONFIDENCE_BANDS[mode].has(good) || CONFIDENCE_BANDS[mode].has(bad)) {
			throw new Error(`theme movement colors for ${mode} must differ and avoid confidence colors`);
		}
		if (style.colors[mode].categorical.some((color) =>
			color === good || color === bad || CONFIDENCE_BANDS[mode].has(color))) {
			throw new Error(`console_style.colors.${mode}.categorical must avoid confidence and movement colors`);
		}
	}
}
