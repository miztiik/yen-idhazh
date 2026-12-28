/** How readers link to a day, topic or story inside the digest. */

export function dayRoot(base: string, datePrefix: string): string {
	return datePrefix ? `${base}/${datePrefix}` : base || '/';
}

export function verticalHref(base: string, datePrefix: string, id: string): string {
	const root = dayRoot(base, datePrefix);
	return `${root}${root.endsWith('/') ? '' : '/'}${id}/`;
}

export function storyHref(base: string, date: string, itemId: string): string {
	return `${dayRoot(base, date)}/#${itemId}`;
}

/** The share page for one story: a chat app previews it, and it sends a person on to `storyHref`. */
export function shareHref(base: string, date: string, itemId: string): string {
	return `${base}/s/${date}/${itemId}/`;
}

/** Whether two address segments can name a published story. A redirect built from anything else could
 * leave the site. */
export function isStoryAddress(date: string, itemId: string): boolean {
	return /^\d{4}-\d{2}-\d{2}$/.test(date) && /^[a-z0-9-]+$/.test(itemId);
}
