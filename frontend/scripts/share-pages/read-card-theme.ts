/** Which of the site's dark-theme colours does the share card paint with? */
import { clampChroma, converter, formatHex } from 'culori';
import postcss, { type Rule } from 'postcss';
import { sourceTone, type ReaderPaletteCounts } from '../../src/lib/reader-tones';

export interface CardTheme {
	background: string;
	rule: string;
	text: string;
	textSecondary: string;
	textTertiary: string;
	accent: string;
	wordmark: string;
	/** The reading page's colour for the newsroom that files this feed. */
	newsroomColour: (sourceId: string) => string;
}

const toOklch = converter('oklch');

/**
 * Read from the stylesheets rather than copied, so the card follows the site's own theme.
 * Later declarations win, as they do on the page.
 */
export function readCardTheme(css: string, counts: Partial<ReaderPaletteCounts>): CardTheme {
	const tokens = new Map<string, string>();
	postcss.parse(css).each((node) => {
		if (node.type !== 'rule' || !(node as Rule).selectors.includes("[data-theme='dark']")) return;
		(node as Rule).walkDecls((declaration) => {
			tokens.set(declaration.prop, declaration.value.replace(/\s+/g, ' '));
		});
	});
	const token = (name: string) => {
		const value = tokens.get(name);
		if (value === undefined) throw new Error(`share previews: the stylesheets declare no dark ${name}`);
		return value;
	};
	const l = Number(token('--newsroom-lightness'));
	const c = Number(token('--newsroom-chroma'));
	// The page's rule: the source swatch's hue at one lightness and chroma.
	const newsroomColour = (sourceId: string) => {
		const swatch = token(sourceTone(sourceId, counts).bg.slice('var('.length, -1));
		return formatHex(clampChroma({ mode: 'oklch', l, c, h: toOklch(swatch)?.h ?? 0 }, 'oklch'));
	};
	return {
		background: token('--color-bg'),
		rule: token('--color-rule-strong'),
		text: token('--color-text'),
		textSecondary: token('--color-text-secondary'),
		textTertiary: token('--color-text-tertiary'),
		accent: token('--color-accent'),
		wordmark: token('--gradient-wordmark'),
		newsroomColour
	};
}
