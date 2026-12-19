/** Which reader palette values can the CSS producer safely render? */
import { z } from 'zod';
import { CONFIDENCE_BANDS, type ReaderPaletteConfig } from './reader-palette.ts';
import { cssColor } from './validate-console-css.ts';

const tone = z.object({ bg: cssColor, text: cssColor, border: cssColor });
const pair = z.object({ a: tone, b: tone });
const ramp = z.object({
	count: z.int().min(6).max(24),
	hue_start_deg: z.number().min(0).lt(360),
	hue_step_deg: z.number().gt(0).lt(360),
	bg_lightness: z.number().gt(0).lt(1),
	bg_chroma: z.number().min(0).max(0.25),
	text_lightness: z.number().gt(0).lt(1),
	text_chroma: z.number().min(0).max(0.25),
	min_text_contrast: z.number().min(4.5).max(12),
	min_surface_contrast: z.number().min(1).max(5)
}).partial();
const paletteTheme = z.object({
	sentiment: z.object({ positive: tone, negative: tone, neutral: tone }).partial().optional(),
	stance_pairs: z.array(pair).min(5).max(12).optional(),
	label_ramp: ramp.optional(),
	source_ramp: ramp.optional()
});
export const readerCssInputSchema = z.object({
	light: paletteTheme.optional(), dark: paletteTheme.optional()
});

export function validateResolvedReaderCss(palette: ReaderPaletteConfig): void {
	readerCssInputSchema.parse(palette);
	for (const mode of ['light', 'dark'] as const) {
		const theme = palette[mode];
		const sentiments = Object.values(theme.sentiment);
		const tones = [...sentiments, ...theme.stance_pairs.flatMap(({ a, b }) => [a, b])];
		if (tones.some(({ bg, text, border }) =>
			bg === text || [bg, text, border].some((color) => CONFIDENCE_BANDS[mode].has(color)))) {
			throw new Error(`reader_palette.${mode} must use distinct ink and non-confidence colors`);
		}
		if (new Set(sentiments.map(({ bg }) => bg)).size !== sentiments.length
			|| new Set(sentiments.map(({ text }) => text)).size !== sentiments.length) {
			throw new Error(`reader_palette.${mode} sentiment colors must be distinct`);
		}
		if (theme.stance_pairs.some(({ a, b }) => a.bg === b.bg || a.text === b.text)
			|| new Set(theme.stance_pairs.flatMap(({ a, b }) => [a.text, b.text])).size !== 2 * theme.stance_pairs.length) {
			throw new Error(`reader_palette.${mode} stance colors must be distinct`);
		}
		for (const ramp of [theme.label_ramp, theme.source_ramp]) {
			if (ramp.bg_lightness === ramp.text_lightness) {
				throw new Error(`reader_palette.${mode} ramp ink and ground lightness must differ`);
			}
		}
	}
	if (palette.light.sentiment.positive.bg === palette.dark.sentiment.positive.bg
		|| palette.light.stance_pairs.length !== palette.dark.stance_pairs.length
		|| palette.light.label_ramp.count !== palette.dark.label_ramp.count
		|| palette.light.source_ramp.count !== palette.dark.source_ramp.count) {
		throw new Error('reader_palette themes must have distinct grounds and matching counts');
	}
}
