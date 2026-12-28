/** Which of the site's dark-theme colours does the share card paint with? */
import postcss, { type Rule } from 'postcss';

export interface CardTheme {
	background: string;
	rule: string;
	text: string;
	textSecondary: string;
	textTertiary: string;
	accent: string;
	wordmark: string;
	/** The categorical chart ramp, one colour per newsroom, cycling. */
	newsrooms: string[];
}

/** Read from `tokens.css` rather than copied, so the card follows the site's own theme. */
export function readCardTheme(css: string): CardTheme {
	const tokens = new Map<string, string>();
	postcss.parse(css).each((node) => {
		if (node.type !== 'rule' || !(node as Rule).selectors.includes("[data-theme='dark']")) return;
		(node as Rule).walkDecls((declaration) => {
			tokens.set(declaration.prop, declaration.value.replace(/\s+/g, ' '));
		});
	});
	const token = (name: string) => {
		const value = tokens.get(name);
		if (value === undefined) throw new Error(`share previews: tokens.css declares no dark ${name}`);
		return value;
	};
	const newsrooms = [...tokens.keys()].filter((name) => /^--chart-\d+$/.test(name)).map(token);
	if (newsrooms.length === 0) throw new Error('share previews: tokens.css declares no dark chart ramp');
	return {
		background: token('--color-bg'),
		rule: token('--color-rule-strong'),
		text: token('--color-text'),
		textSecondary: token('--color-text-secondary'),
		textTertiary: token('--color-text-tertiary'),
		accent: token('--color-accent'),
		wordmark: token('--gradient-wordmark'),
		newsrooms
	};
}
