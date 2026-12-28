/** What does one shared story's card image look like? */
import { Resvg } from '@resvg/resvg-js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import satori from 'satori';
import { longDate, plural } from '../../src/lib/format';
import type { ReportColumn } from './place-report-squares';
import type { CardTheme } from './read-card-theme';

/** Open Graph's large card, 1.91:1. Chat apps crop any other shape to it. */
export const CARD_SIZE = { width: 1200, height: 630 } as const;

const SIDE = 64;
const COLUMN_GAP = 12;
const SQUARE_GAP = 5;
const LARGEST_SQUARE = 24;
const SMALLEST_SQUARE = 4;
const CHART_HEIGHT = 140;

export interface CardContent {
	siteName: string;
	date: string;
	headline: string;
	headlineMaxLines: number;
	newsrooms: number;
	columns: ReportColumn[];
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

/** The largest square that still fits the fullest column in the chart. */
function squareLayout(columns: readonly ReportColumn[], columnWidth: number): { size: number; perRow: number } {
	const fullest = Math.max(1, ...columns.map((column) => column.squares.length));
	const perRowAt = (size: number) => Math.max(1, Math.floor((columnWidth + SQUARE_GAP) / (size + SQUARE_GAP)));
	let size = LARGEST_SQUARE;
	while (size > SMALLEST_SQUARE && Math.ceil(fullest / perRowAt(size)) * (size + SQUARE_GAP) - SQUARE_GAP > CHART_HEIGHT) {
		size -= 1;
	}
	return { size, perRow: perRowAt(size) };
}

function dayChart(columns: readonly ReportColumn[], theme: CardTheme): Box[] {
	const columnWidth = Math.floor((CARD_SIZE.width - 2 * SIDE - (columns.length - 1) * COLUMN_GAP) / columns.length);
	const { size, perRow } = squareLayout(columns, columnWidth);
	const square = (newsroom: number) => box({
		width: size,
		height: size,
		borderRadius: Math.ceil(size / 6),
		backgroundColor: theme.newsrooms[newsroom % theme.newsrooms.length]
	});
	const stacks = columns.map((column) => {
		const rows = Array.from({ length: Math.ceil(column.squares.length / perRow) }, (_, row) =>
			box({ gap: SQUARE_GAP }, column.squares.slice(row * perRow, (row + 1) * perRow).map(square)));
		return box({ width: columnWidth, flexDirection: 'column-reverse', gap: SQUARE_GAP }, rows);
	});
	return [
		box({ gap: COLUMN_GAP, alignItems: 'flex-end', paddingBottom: 6, borderBottom: `2px solid ${theme.rule}` }, stacks),
		box(
			{ gap: COLUMN_GAP, marginTop: 8, fontSize: 20, color: theme.textTertiary },
			columns.map((column) => box({ width: columnWidth }, column.label))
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
			box({ fontSize: 28, fontWeight: 700, marginBottom: 16 }, plural(content.newsrooms, 'newsroom', 'newsrooms')),
			...dayChart(content.columns, theme)
		]
	);
}

export async function drawShareCard(content: CardContent, theme: CardTheme, fonts: ReturnType<typeof loadCardFonts>): Promise<Buffer> {
	const svg = await satori(card(content, theme), { ...CARD_SIZE, fonts });
	// Satori draws the text as paths, so no font on the machine takes part.
	return new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
}
