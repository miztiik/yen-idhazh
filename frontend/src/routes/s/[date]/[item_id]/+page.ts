/** A share address this build wrote no page for: send the reader to the story it names.
 *
 * The build writes a share page only for recent, widely reported stories. A static host answers every
 * other share address with the fallback shell, and this client-only route carries the reader on.
 */
import { base } from '$app/paths';
import { error, redirect } from '@sveltejs/kit';
import { isStoryAddress, storyHref } from '$lib/links';

export const ssr = false;

export function load({ params }: { params: { date: string; item_id: string } }) {
	if (!isStoryAddress(params.date, params.item_id)) error(404, 'Not here');
	redirect(307, storyHref(base, params.date, params.item_id));
}
