/** How does the Topics tab fetch the committed tree view, and which nothing is it when it cannot? */
import { base } from '$app/paths';
import type { TopicTreeView } from '../../../../../packages/common-contracts/src/schemas/topic-tree-view.schema.ts';

export type ViewAnswer =
	| { state: 'loading' }
	| { state: 'ready'; view: TopicTreeView }
	| { state: 'missing' | 'unreachable' | 'refused' };

/** A build without a committed view fetches nothing, so a fresh clone has no missing file to report. */
export async function readTopicView(published: boolean): Promise<ViewAnswer> {
	if (!published) return { state: 'missing' };
	let contract: typeof import('../../../../../packages/common-contracts/src/schemas/topic-tree-view.schema.ts');
	let payload: unknown;
	try {
		contract = await import('../../../../../packages/common-contracts/src/schemas/topic-tree-view.schema.ts');
		const response = await fetch(`${__ASSET_BASE_URL__ || base}/${contract.TOPIC_TREE_VIEW_PATH}`);
		if (response.status === 404) return { state: 'missing' };
		if (!response.ok) return { state: 'unreachable' };
		payload = await response.json();
	} catch {
		return { state: 'unreachable' };
	}
	const parsed = contract.TopicTreeViewSchema.safeParse(payload);
	if (!parsed.success) {
		console.warn(`[judgement] The topic tree view breaks its shape in ${parsed.error.issues.length} places.`);
		return { state: 'refused' };
	}
	return { state: 'ready', view: parsed.data };
}
