/** What does one shared story's card image look like? */
import { Resvg } from '@resvg/resvg-js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import { dayMonth, longDate } from '../../src/lib/format';
import { describeNewsroomCount } from '../../src/lib/stories/describe-newsroom-count';
import type { SquareStack } from '../../src/lib/stories/stack-squares';
import type { CardTheme } from './read-card-theme';

/** Open Graph's large card, 1.91:1. Chat apps crop any other shape to it. */
export const CARD_SIZE = { width: 1200, height: 630 } as const;

const SIDE = 64;
const COLUMN_GAP = 12;
const SQUARE_GAP = 5;
const LARGEST_SQUARE = 24;
const CHART_HEIGHT = 140;

export interface CardContent {
	siteName: string;
	date: string;
	headline: string;
	headlineMaxLines: number;
	/** One per newsroom, so the colours line up with the stack's report indexes. */
	colours: string[];
	/** Newsrooms over the story's two days; the drawn squares are this day's. */
	storyNewsrooms: number;
	stack: SquareStack;
	slotHours: number;
}

interface Box {
	type: 'div';
	props: { style: Record<string, unknown>; children?: unknown };
}

const box = (style: Record<string, unknown>, children?: unknown): Box => ({
	type: 'div',
	props: { style: { display: 'flex', ...style }, children }
});

export function loadCardFonts(directory: string) {
	const font = (file: string, name: string, weight: 300 | 400 | 700) => ({
		name,
		weight,
		style: 'normal' as const,
		data: readFileSync(join(directory, file))
	});
	return [
		font('inter-latin-300.woff2', 'Inter', 300),
		font('inter-latin-400.woff2', 'Inter', 400),
		font('inter-latin-700.woff2', 'Inter', 700),
		font('inter-latin-ext-400.woff2', 'Inter Latin Extended', 400),
		font('inter-latin-ext-700.woff2', 'Inter Latin Extended', 700),
		font('inter-vietnamese-400.woff2', 'Inter Vietnamese', 400),
		font('inter-vietnamese-700.woff2', 'Inter Vietnamese', 700)
	];
}

/** The newsroom chart of the reading page's cards, drawn large with its hours. */
function dayChart({ stack, colours, slotHours }: CardContent, theme: CardTheme): Box[] {
	const columnWidth = Math.floor((CARD_SIZE.width - 2 * SIDE - (stack.columns - 1) * COLUMN_GAP) / stack.columns);
	const size = Math.min(LARGEST_SQUARE, Math.floor((CHART_HEIGHT + SQUARE_GAP) / stack.rows) - SQUARE_GAP);
	const stacks = Array.from({ length: stack.columns }, (_, column) => {
		const squares = stack.squares
			.filter((square) => square.column === column)
			.map((square) =>
				box({ width: size, height: size, borderRadius: Math.ceil(size / 6), backgroundColor: colours[square.report] })
			);
		const more = stack.overflow.find((entry) => entry.column === column);
		if (more) squares.push(box({ fontSize: 20, lineHeight: 1, color: theme.textTertiary }, `+${more.count}`));
		return box({ width: columnWidth, flexDirection: 'column-reverse', gap: SQUARE_GAP }, squares);
	});
	const hours = Array.from({ length: Math.ceil(24 / slotHours) }, (_, slot) => String(slot * slotHours).padStart(2, '0'));
	const labels = stack.eveningBefore ? ['earlier', ...hours] : hours;
	return [
		box({ gap: COLUMN_GAP, alignItems: 'flex-end', paddingBottom: 6, borderBottom: `2px solid ${theme.rule}` }, stacks),
		box(
			{ gap: COLUMN_GAP, marginTop: 8, fontSize: 20, color: theme.textTertiary },
			labels.map((label) => box({ width: columnWidth }, label))
		)
	];
}

function card(content: CardContent, theme: CardTheme): Box {
	return box(
		{
			flexDirection: 'column',
			boxSizing: 'border-box',
			width: '100%',
			height: '100%',
			padding: `52px ${SIDE}px 40px`,
			backgroundColor: theme.background,
			color: theme.text,
			fontFamily: 'Inter'
		},
		[
			box({ justifyContent: 'space-between', alignItems: 'center' }, [
				box({ fontSize: 44, fontWeight: 300, backgroundImage: theme.wordmark, backgroundClip: 'text', color: 'transparent' }, content.siteName),
				box({ fontSize: 26, color: theme.textSecondary }, `${longDate(content.date)} UTC`)
			]),
			box(
				{ display: 'block', marginTop: 36, fontSize: 52, fontWeight: 700, lineHeight: 1.2, lineClamp: content.headlineMaxLines, wordBreak: 'break-word' },
				content.headline
			),
			box({ flexGrow: 1 }),
			box(
				{ fontSize: 28, fontWeight: 700, marginBottom: 16 },
				describeNewsroomCount(content.colours.length, content.storyNewsrooms, `on ${dayMonth(content.date)}`)
			),
			...dayChart(content, theme)
		]
	);
}

export async function drawShareCard(content: CardContent, theme: CardTheme, fonts: ReturnType<typeof loadCardFonts>): Promise<Buffer> {
	const svg = await satori(card(content, theme), { ...CARD_SIZE, fonts });
	// Satori draws the text as paths, so no font on the machine takes part.
	return new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
}
