/** What single outline surrounds an open card and the panel that opens under its row? */

export interface Box {
	left: number;
	top: number;
	right: number;
	bottom: number;
}

/** The card's tab joins the panel with a concave corner on each side that steps. */
export function outlineOpenCard(card: Box, panel: Box, radius = 14, fillet = 10): string {
	const arc = (r: number, sweep: 0 | 1, x: number, y: number) => `A${r} ${r} 0 0 ${sweep} ${x} ${y}`;
	const inner = Math.min(fillet, panel.top - card.bottom);
	const flush = (a: number, b: number) => Math.abs(a - b) < 2;

	const right = flush(card.right, panel.right)
		? `V${panel.bottom - radius}`
		: `V${panel.top - inner}${arc(inner, 0, card.right + inner, panel.top)}H${panel.right - radius}` +
			`${arc(radius, 1, panel.right, panel.top + radius)}V${panel.bottom - radius}`;
	const left = flush(card.left, panel.left)
		? 'Z'
		: `V${panel.top + radius}${arc(radius, 1, panel.left + radius, panel.top)}H${card.left - inner}` +
			`${arc(inner, 0, card.left, panel.top - inner)}Z`;

	return (
		`M${card.left} ${card.top + radius}${arc(radius, 1, card.left + radius, card.top)}` +
		`H${card.right - radius}${arc(radius, 1, card.right, card.top + radius)}${right}` +
		`${arc(radius, 1, panel.right - radius, panel.bottom)}H${panel.left + radius}` +
		`${arc(radius, 1, panel.left, panel.bottom - radius)}${left}`
	);
}
