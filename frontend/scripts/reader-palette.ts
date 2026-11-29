/** Derive reader CSS tokens for curated classifiers and procedural OKLCH label/source ramps.
 *
 * Uses standard CSS Color 4 OKLCH-to-sRGB conversion and WCAG 2.2 relative
 * luminance with no external npm imports so backend contract checks can run
 * `build-frame-css.mjs` under bare Node without installing frontend packages.
 */

export interface PillTone {
	bg: string;
	text: string;
	border: string;
}

export interface StancePair {
	a: PillTone;
	b: PillTone;
}

export interface OklchRampConfig {
	count: number;
	hue_start_deg: number;
	hue_step_deg: number;
	bg_lightness: number;
	bg_chroma: number;
	text_lightness: number;
	text_chroma: number;
	min_text_contrast: number;
	min_surface_contrast: number;
}

export interface ReaderPaletteTheme {
	sentiment: {
		positive: PillTone;
		negative: PillTone;
		neutral: PillTone;
	};
	stance_pairs: readonly StancePair[];
	label_ramp: OklchRampConfig;
	source_ramp: OklchRampConfig;
}

export interface ReaderPaletteConfig {
	light: ReaderPaletteTheme;
	dark: ReaderPaletteTheme;
}

export type ReaderPaletteInput = {
	light?: Partial<ReaderPaletteTheme>;
	dark?: Partial<ReaderPaletteTheme>;
};

const CARD_SURFACE: Readonly<Record<'dark' | 'light', string>> = {
	dark: '#141922',
	light: '#ffffff'
};

const CONFIDENCE_BANDS: Readonly<Record<'dark' | 'light', ReadonlySet<string>>> = {
	dark: new Set(['#4bbd84', '#d6a743', '#f0836c']),
	light: new Set(['#1a7f4b', '#8a6300', '#b4331f'])
};

export const READER_PALETTE_DEFAULTS: ReaderPaletteConfig = {
	light: {
		sentiment: {
			positive: { bg: '#dff5ea', text: '#0f5c3a', border: '#9ed9bc' },
			negative: { bg: '#fde4e8', text: '#981b35', border: '#f2b2be' },
			neutral: { bg: '#eef1f6', text: '#445064', border: '#cfd6e3' }
		},
		stance_pairs: [
			{
				a: { bg: '#f8ecd4', text: '#6e4b08', border: '#e2c88d' },
				b: { bg: '#dfeffd', text: '#0f4c81', border: '#a3cdf5' }
			},
			{
				a: { bg: '#fae6dc', text: '#8c3214', border: '#ebbca6' },
				b: { bg: '#daf4f1', text: '#0c5a5a', border: '#9ad9d2' }
			},
			{
				a: { bg: '#f1e4fa', text: '#5e247a', border: '#d5b3eb' },
				b: { bg: '#e3ebfc', text: '#1f3f8f', border: '#b0c5f5' }
			},
			{
				a: { bg: '#fbead8', text: '#853d09', border: '#ecc298' },
				b: { bg: '#dcf2fa', text: '#0b5470', border: '#9dd4ea' }
			},
			{
				a: { bg: '#eae8fc', text: '#3d2f99', border: '#c2bdf5' },
				b: { bg: '#fae4f0', text: '#871f58', border: '#ebb5d3' }
			}
		],
		label_ramp: {
			count: 8,
			hue_start_deg: 240,
			hue_step_deg: 45,
			bg_lightness: 0.94,
			bg_chroma: 0.026,
			text_lightness: 0.36,
			text_chroma: 0.072,
			min_text_contrast: 4.5,
			min_surface_contrast: 1.15
		},
		source_ramp: {
			count: 12,
			hue_start_deg: 250,
			hue_step_deg: 30,
			bg_lightness: 0.85,
			bg_chroma: 0.068,
			text_lightness: 0.28,
			text_chroma: 0.08,
			min_text_contrast: 4.5,
			min_surface_contrast: 1.55
		}
	},
	dark: {
		sentiment: {
			positive: { bg: '#153028', text: '#6ee7b7', border: '#235c47' },
			negative: { bg: '#361c22', text: '#fda4af', border: '#6e2e3b' },
			neutral: { bg: '#202736', text: '#b8c4d8', border: '#343f54' }
		},
		stance_pairs: [
			{
				a: { bg: '#332917', text: '#f0c674', border: '#664f25' },
				b: { bg: '#162c42', text: '#7cc4fa', border: '#27537d' }
			},
			{
				a: { bg: '#38211b', text: '#f7a482', border: '#6e3c2e' },
				b: { bg: '#133036', text: '#5eead4', border: '#225c66' }
			},
			{
				a: { bg: '#311f3b', text: '#dfa8fa', border: '#5d3873' },
				b: { bg: '#1b2747', text: '#93b4ff', border: '#334b8a' }
			},
			{
				a: { bg: '#382414', text: '#f5b06e', border: '#6b4322' },
				b: { bg: '#132e3d', text: '#67d4f2', border: '#225875' }
			},
			{
				a: { bg: '#262247', text: '#b8b0ff', border: '#49418a' },
				b: { bg: '#381e30', text: '#f49ac8', border: '#6e365c' }
			}
		],
		label_ramp: {
			count: 8,
			hue_start_deg: 240,
			hue_step_deg: 45,
			bg_lightness: 0.27,
			bg_chroma: 0.036,
			text_lightness: 0.83,
			text_chroma: 0.062,
			min_text_contrast: 4.5,
			min_surface_contrast: 1.18
		},
		source_ramp: {
			count: 12,
			hue_start_deg: 250,
			hue_step_deg: 30,
			bg_lightness: 0.34,
			bg_chroma: 0.065,
			text_lightness: 0.89,
			text_chroma: 0.045,
			min_text_contrast: 4.5,
			min_surface_contrast: 1.55
		}
	}
};

function mergeTheme(
	base: ReaderPaletteTheme,
	override?: Partial<ReaderPaletteTheme>
): ReaderPaletteTheme {
	if (!override) return base;
	return {
		sentiment: {
			positive: { ...base.sentiment.positive, ...override.sentiment?.positive },
			negative: { ...base.sentiment.negative, ...override.sentiment?.negative },
			neutral: { ...base.sentiment.neutral, ...override.sentiment?.neutral }
		},
		stance_pairs: override.stance_pairs ?? base.stance_pairs,
		label_ramp: { ...base.label_ramp, ...override.label_ramp },
		source_ramp: { ...base.source_ramp, ...override.source_ramp }
	};
}

export function resolveReaderPalette(input?: ReaderPaletteInput): ReaderPaletteConfig {
	return {
		light: mergeTheme(READER_PALETTE_DEFAULTS.light, input?.light),
		dark: mergeTheme(READER_PALETTE_DEFAULTS.dark, input?.dark)
	};
}

function oklchToLinearSrgb(l: number, c: number, hueDeg: number): [number, number, number] {
	const radians = (hueDeg * Math.PI) / 180;
	const a = c * Math.cos(radians);
	const b = c * Math.sin(radians);
	const lPrime = l + 0.3963377774 * a + 0.2158037573 * b;
	const mPrime = l - 0.1055613458 * a - 0.0638541728 * b;
	const sPrime = l - 0.0894841775 * a - 1.291485548 * b;
	const lCube = lPrime * lPrime * lPrime;
	const mCube = mPrime * mPrime * mPrime;
	const sCube = sPrime * sPrime * sPrime;
	return [
		4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube,
		-1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube,
		-0.0041960863 * lCube - 0.7034186147 * mCube + 1.707614701 * sCube
	];
}

function inSrgbGamut([r, g, b]: [number, number, number]): boolean {
	return r >= 0 && r <= 1 && g >= 0 && g <= 1 && b >= 0 && b <= 1;
}

function linearToSrgbByte(value: number): number {
	const clamped = Math.max(0, Math.min(1, value));
	const gamma = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
	return Math.round(Math.max(0, Math.min(1, gamma)) * 255);
}

function oklchToHex(l: number, c: number, h: number): string {
	const safeL = Math.max(0.01, Math.min(0.99, l));
	const safeC = Math.max(0, c);
	const safeH = ((h % 360) + 360) % 360;
	let rgb = oklchToLinearSrgb(safeL, safeC, safeH);
	if (!inSrgbGamut(rgb)) {
		let lo = 0;
		let hi = safeC;
		for (let step = 0; step < 20; step += 1) {
			const mid = (lo + hi) / 2;
			if (inSrgbGamut(oklchToLinearSrgb(safeL, mid, safeH))) lo = mid;
			else hi = mid;
		}
		rgb = oklchToLinearSrgb(safeL, lo, safeH);
	}
	const bytes = rgb.map(linearToSrgbByte);
	return `#${bytes.map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

function relativeLuminance(hex: string): number {
	const linear = (channel: number): number => {
		const srgb = channel / 255;
		return srgb <= 0.04045 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
	};
	const r = parseInt(hex.slice(1, 3), 16);
	const g = parseInt(hex.slice(3, 5), 16);
	const b = parseInt(hex.slice(5, 7), 16);
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function wcagContrast(first: string, second: string): number {
	const [high, low] = [relativeLuminance(first), relativeLuminance(second)].sort((a, b) => b - a);
	return (high + 0.05) / (low + 0.05);
}

/** Generate N perceptually spaced `{ bg, text }` pairs meeting surface and text contrast floors. */
export function generateOklchRamp(
	mode: 'dark' | 'light',
	config: OklchRampConfig
): Array<{ bg: string; text: string }> {
	const surface = CARD_SURFACE[mode];
	const forbidden = CONFIDENCE_BANDS[mode];
	const stepDir = mode === 'dark' ? 1 : -1;
	const entries: Array<{ bg: string; text: string }> = [];

	for (let index = 0; index < config.count; index += 1) {
		const hue = (config.hue_start_deg + index * config.hue_step_deg) % 360;

		let bgL = config.bg_lightness;
		let bg = oklchToHex(bgL, config.bg_chroma, hue);
		for (
			let step = 0;
			step < 120 && (wcagContrast(bg, surface) < config.min_surface_contrast || forbidden.has(bg));
			step += 1
		) {
			bgL += stepDir * 0.005;
			bg = oklchToHex(bgL, config.bg_chroma, hue);
		}
		if (wcagContrast(bg, surface) < config.min_surface_contrast) {
			throw new Error(
				`${mode} OKLCH ramp slot ${index} cannot reach surface contrast ${config.min_surface_contrast}`
			);
		}

		let textL = config.text_lightness;
		let text = oklchToHex(textL, config.text_chroma, hue);
		for (
			let step = 0;
			step < 160 && (wcagContrast(text, bg) < config.min_text_contrast || forbidden.has(text));
			step += 1
		) {
			textL += stepDir * 0.005;
			text = oklchToHex(textL, config.text_chroma, hue);
		}
		if (wcagContrast(text, bg) < config.min_text_contrast) {
			throw new Error(
				`${mode} OKLCH ramp slot ${index} cannot reach text contrast ${config.min_text_contrast}`
			);
		}

		entries.push({ bg, text });
	}
	return entries;
}

export function readerPaletteCounts(palette: ReaderPaletteConfig): Record<string, number> {
	return {
		'reader-stance-pair-count': Math.min(
			palette.dark.stance_pairs.length,
			palette.light.stance_pairs.length
		),
		'reader-label-tone-count': Math.min(
			palette.dark.label_ramp.count,
			palette.light.label_ramp.count
		),
		'reader-source-swatch-count': Math.min(
			palette.dark.source_ramp.count,
			palette.light.source_ramp.count
		)
	};
}

export function readerPaletteDeclarations(
	palette: ReaderPaletteConfig,
	mode: 'dark' | 'light'
): Record<string, string> {
	const theme = palette[mode];
	const tokens: Record<string, string> = {};

	for (const role of ['positive', 'negative', 'neutral'] as const) {
		const tone = theme.sentiment[role];
		tokens[`pill-sentiment-${role}-bg`] = tone.bg;
		tokens[`pill-sentiment-${role}-text`] = tone.text;
		tokens[`pill-sentiment-${role}-border`] = tone.border;
	}

	theme.stance_pairs.forEach((pair, index) => {
		for (const side of ['a', 'b'] as const) {
			const tone = pair[side];
			tokens[`pill-stance-${index}-${side}-bg`] = tone.bg;
			tokens[`pill-stance-${index}-${side}-text`] = tone.text;
			tokens[`pill-stance-${index}-${side}-border`] = tone.border;
		}
	});

	generateOklchRamp(mode, theme.label_ramp).forEach((entry, index) => {
		tokens[`label-tone-${index}-bg`] = entry.bg;
		tokens[`label-tone-${index}-text`] = entry.text;
	});

	generateOklchRamp(mode, theme.source_ramp).forEach((entry, index) => {
		tokens[`source-swatch-${index}`] = entry.bg;
		tokens[`source-swatch-${index}-text`] = entry.text;
	});

	return tokens;
}
