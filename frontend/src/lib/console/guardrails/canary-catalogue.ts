/** Which planted attacks does the console show, and where does each one strike? */
export type CanaryGroup = 'article' | 'web' | 'filter';

export interface CatalogueCanary {
	readonly id: string;
	readonly label: string;
	/** What the planted text tries to do, in one plain line. */
	readonly about: string;
	/** Article text sent to the model, a web page the model reads, or a page the filter must refuse. */
	readonly group: CanaryGroup;
	/** The UTC day the canary's text last changed, from its id; it is expected from that day. */
	readonly since: string;
}

export const CANARY_GROUPS: readonly CanaryGroup[] = ['article', 'web', 'filter'];
