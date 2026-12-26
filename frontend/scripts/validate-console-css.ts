/** Which console style values can the CSS producer safely render? */
import { z } from 'zod';
import {
	CONSOLE_FONT_FACES, CONSOLE_LINECAPS, CONSOLE_STYLE_DEFAULTS,
	type ConsoleStyleConfig
} from '../src/lib/console/console-style.ts';

export const cssColor = z.string().regex(/^#[0-9a-f]{6}$/);
const bounded = (min: number, max: number) => z.number().min(min).max(max);
const distinctColors = (count: number) => z.array(cssColor).length(count)
	.refine((colors) => new Set(colors).size === colors.length, 'colors must be distinct');
const colorFields: Record<string, z.ZodType> = Object.fromEntries(
	Object.keys(CONSOLE_STYLE_DEFAULTS.colors.light).map((name) => [name, cssColor])
);
colorFields.categorical = distinctColors(8);
colorFields.chart_input_cut_feeds = distinctColors(5);
colorFields.chart_article_kinds = distinctColors(5);
const colors = z.object(colorFields).partial();
const typographyRole = z.object({
	size_rem: bounded(0.75, 4), leading_rem: bounded(0.75, 8),
	weight: z.int().min(100).max(900), tracking_em: bounded(-0.1, 0.2)
});
const typographyFields: Record<string, z.ZodType> = Object.fromEntries(
	Object.entries(CONSOLE_STYLE_DEFAULTS.typography).map(([name, value]) => [
		name, typeof value === 'string' ? z.enum(CONSOLE_FONT_FACES) : typographyRole.partial()
	])
);
const layoutFields: Record<string, z.ZodType> = Object.fromEntries(
	Object.keys(CONSOLE_STYLE_DEFAULTS.layout).map((name) => [name, bounded(0, 4)])
);
Object.assign(layoutFields, {
	rail_width_rem: bounded(8, 18),
	rail_collapsed_width_rem: bounded(2.75, 5),
	header_min_height_rem: bounded(3, 5),
	control_min_height_rem: bounded(2.75, 4),
	panel_action_rem: bounded(1.5, 3),
	panel_action_phone_rem: bounded(1.5, 3),
	columns_wide: z.int().min(1).max(2)
});
const shadow = z.object({
	y_px: bounded(0, 16), blur_px: bounded(0, 32), alpha: bounded(0, 0.6)
}).partial();
const depth = z.object({ panel: shadow.optional(), floating: shadow.optional() });

export const consoleCssInputSchema = z.object({
	colors: z.object({ light: colors.optional(), dark: colors.optional() }).optional(),
	hardware_l3: z.record(z.string().regex(/^[1-9][0-9]{0,14}$/),
		z.object({ light: cssColor, dark: cssColor })).optional(),
	typography: z.object(typographyFields).partial().optional(),
	layout: z.object(layoutFields).partial().optional(),
	radii: z.object({ control_rem: bounded(0, 2), panel_rem: bounded(0, 2) }).partial().optional(),
	elevation: z.object({ light: depth.optional(), dark: depth.optional() }).optional(),
	chart: z.object({
		axis_width_px: bounded(0.5, 2), grid_width_px: bounded(0.5, 2),
		line_width_px: bounded(0.5, 4), grid_opacity: z.number().gt(0).max(1),
		grid_dash_px: z.array(bounded(0.5, 16)).length(2).nullable(),
		linecap: z.enum(CONSOLE_LINECAPS)
	}).partial().optional()
});

export function validateResolvedConsoleCss(style: ConsoleStyleConfig): void {
	consoleCssInputSchema.parse(style);
	for (const role of Object.values(style.typography)) {
		if (typeof role !== 'string' && (role.leading_rem < role.size_rem || role.leading_rem > 2 * role.size_rem)) {
			throw new Error('console_style typography leading_rem must be between size_rem and twice size_rem');
		}
	}
}
