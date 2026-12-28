/** Should the top bar step out of the way while the reader scrolls down, and come back on the way up? */

/** Movement smaller than this is a resting finger, not a scroll. A gesture tolerance, not a tunable. */
const SCROLL_SLACK_PX = 4;

export interface HideOnScroll {
	/** Asked on every scroll, so a bar shared by several pages can sit still on some. */
	isEnabled?: () => boolean;
	/** For anything positioned from the bar's height, which `data-header-away` cannot move. */
	onChange?: (away: boolean) => void;
}

export function hideOnScroll(bar: HTMLElement, options: HideOnScroll = {}): { destroy(): void } {
	const root = document.documentElement;
	let lastY = window.scrollY;
	let away = false;

	function show(hidden: boolean): void {
		if (hidden === away) return;
		away = hidden;
		bar.toggleAttribute('data-away', away);
		root.toggleAttribute('data-header-away', away);
		options.onChange?.(away);
	}

	function update(): void {
		const y = window.scrollY;
		// A keyboard reader working in the bar keeps it on screen.
		if (options.isEnabled?.() === false || y < bar.offsetHeight || bar.querySelector(':focus-visible')) show(false);
		else if (Math.abs(y - lastY) <= SCROLL_SLACK_PX) return;
		else show(y > lastY);
		lastY = y;
	}

	window.addEventListener('scroll', update, { passive: true });
	return {
		destroy() {
			window.removeEventListener('scroll', update);
			show(false);
		}
	};
}
