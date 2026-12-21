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
