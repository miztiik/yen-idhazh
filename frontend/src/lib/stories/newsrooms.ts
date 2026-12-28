/** Which newsroom runs a feed? */

const SHARED: Readonly<Record<string, string>> =
	typeof __FEED_NEWSROOMS__ === 'undefined' ? {} : __FEED_NEWSROOMS__;

/** A feed whose publisher runs no other is its own newsroom. */
export function newsroomOf(sourceId: string, shared: Readonly<Record<string, string>> = SHARED): string {
	return shared[sourceId] ?? sourceId;
}
