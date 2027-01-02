/** What is the site menu's markup on a page the app does not draw? */
import { ICONS } from '../src/lib/icons/generated.ts';
import { listMenuEntries, type MenuEntry } from '../src/lib/menu/list-menu-entries.ts';

export interface MenuSettings {
	chatName: string | null;
	/** Thinkle's drawing, when readers are shown it. */
	thinkle: { drawing: string; drawing_size: number[]; icon_crop: number[] } | null;
	strokePx: number;
}

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

// The same attributes Icon.svelte gives a glyph.
const draw = (markup: string, size: number, strokePx: number, extraClass = '') =>
	`<svg class="icon${extraClass}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor"` +
	` stroke-width="${(strokePx * 24) / size}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${markup}</svg>`;

function drawMark(entry: MenuEntry, root: string, { thinkle, strokePx }: MenuSettings): string {
	if (entry.mark === 'chat') {
		const gradient = '<defs><linearGradient id="menu-chat" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse">' +
			'<stop offset="0" style="stop-color:var(--chat-glyph-from)"/><stop offset="1" style="stop-color:var(--chat-glyph-to)"/></linearGradient></defs>';
		return `<span class="mark">${draw(gradient + ICONS['curious-chat'].replaceAll('fill="currentColor"', 'fill="url(#menu-chat)"'), 20, strokePx)}</span>`;
	}
	if (entry.mark === 'thinkle') {
		const [width, height] = thinkle!.drawing_size;
		const [left, top, side] = thinkle!.icon_crop;
		const scale = 20 / side!;
		return '<span class="mark" style="inline-size:20px;block-size:20px;overflow:hidden;border-radius:var(--radius-sm)">' +
			`<img src="${root}thinkle/${thinkle!.drawing}" alt="" width="${width! * scale}" height="${height! * scale}"` +
			` style="display:block;max-inline-size:none;margin-inline-start:${-left! * scale}px;margin-block-start:${-top! * scale}px"></span>`;
	}
	return `<span class="mark" style="color:var(--glyph-tone-${entry.tone})">${draw(ICONS[entry.mark], 20, strokePx)}</span>`;
}

/** `root` is the path from the page back to the site root. The theme button needs the page to switch the theme. */
export function renderSiteMenu(root: string, settings: MenuSettings): string {
	const links = listMenuEntries({ chatName: settings.chatName, thinkle: settings.thinkle !== null }).map(
		(entry) => `<a href="${root}${entry.path}">${drawMark(entry, root, settings)} ${escapeHtml(entry.label)}</a>`
	);
	const theme = '<button type="button" data-theme-toggle>' +
		draw(ICONS['theme-light'], 16, settings.strokePx, ' on-dark') + draw(ICONS['theme-dark'], 16, settings.strokePx, ' on-light') +
		'<span class="on-dark">Light mode</span><span class="on-light">Dark mode</span></button>';
	return `<nav id="site-menu" class="site-menu" popover aria-label="Site menu">${links.join('')}<hr>${theme}</nav>`;
}
