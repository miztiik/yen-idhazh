/** When does one explanation popover open, stay open and close? */
export interface ExplainPopoverParts {
	readonly trigger: HTMLElement;
	readonly panel: HTMLElement;
}

/**
 * Hovering opens it, leaving lets it linger and a press pins it. `place` positions the open panel,
 * and the panel must be a `popover="auto"` element, so Escape and outside presses close it.
 */
export function explainPopover(parts: () => ExplainPopoverParts, place: () => void) {
	let pinned = false;
	let dismissal: ReturnType<typeof setTimeout> | undefined;
	const hold = () => clearTimeout(dismissal);
	function open() {
		hold();
		const { panel } = parts();
		if (!panel.matches(':popover-open')) panel.showPopover();
		place();
	}
	function close() {
		hold();
		const { panel } = parts();
		if (panel.matches(':popover-open')) panel.hidePopover();
		pinned = false;
	}
	return {
		hold,
		close,
		hover(event: PointerEvent) {
			if (event.pointerType !== 'touch') open();
		},
		leave() {
			if (pinned) return;
			hold();
			const ms = parseFloat(getComputedStyle(parts().trigger).getPropertyValue('--dur-base'));
			dismissal = setTimeout(close, ms);
		},
		press(event: MouseEvent) {
			event.stopPropagation();
			if (pinned) return close();
			pinned = true;
			open();
		},
		/** The browser closed the panel itself. */
		released() {
			pinned = false;
		}
	};
}
