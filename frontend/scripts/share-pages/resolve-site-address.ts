/** What absolute address will this build be published at? */

/** `vite preview`'s own default, for a build nobody deploys. */
const LOCAL_ORIGIN = 'http://localhost:4173';

export interface SiteAddress {
	origin: string;
	/** `BASE_PATH`, as `svelte.config.js` reads it: empty, or `/name`. */
	base: string;
}

/** The publishing workflow passes the origin its host names; nothing here or in docs spells it. */
export function siteAddress(env: Record<string, string | undefined>): SiteAddress {
	const base = env.BASE_PATH ?? '';
	if (!env.SITE_ORIGIN) return { origin: LOCAL_ORIGIN, base };
	const address = new URL(env.SITE_ORIGIN);
	if (address.protocol !== 'https:' && address.protocol !== 'http:') {
		throw new Error(`SITE_ORIGIN must be an http(s) address, not ${JSON.stringify(env.SITE_ORIGIN)}`);
	}
	return { origin: address.origin, base };
}
