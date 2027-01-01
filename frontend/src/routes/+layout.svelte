<script lang="ts">
	import '../styles/app.css';
	import { afterNavigate } from '$app/navigation';
	import { base } from '$app/paths';
	import { page } from '$app/state';
	import { restoreAnchor } from '$lib/assist/day';
	import { startOfflineReader } from '$lib/offline';
	import { OFFLINE_VERSION } from '$lib/offline.generated';
	import { syncBrowserChrome } from '$lib/theme';
	import BackToTop from '$lib/components/BackToTop.svelte';
	import SiteFooter from '$lib/components/SiteFooter.svelte';
	import SiteHeader from '$lib/components/SiteHeader.svelte';
	import { LISTENING } from '$lib/speech/listening-context';
	import { createSiteListening } from '$lib/speech/site-listening.svelte';
	import { onMount, setContext } from 'svelte';

	let { data, children } = $props();
	const listening = createSiteListening(__BROWSER_SPEECH__);
	setContext(LISTENING, listening);
	const operator = $derived(page.route.id?.startsWith('/console') === true);
	const home = $derived(page.route.id === '/');
	// The chat is a full-screen app: it draws its own bar and ends at its own composer.
	const chat = $derived(page.route.id?.startsWith('/curious-chat') === true);
	const previousEdition = $derived(home && typeof page.data.previousEdition === 'string' ? page.data.previousEdition : null);
	const pageLabel = $derived(typeof page.data.pageLabel === 'string' ? page.data.pageLabel : null);

	// The one place this site names `serviceWorker`. It starts the offline
	// reader, which is what lets a day already opened be read again with no
	// network - or retires it, when the committed switch says every worker at
	// this version must go. Nothing waits on it: the page is already rendered
	// when this runs, and a browser that refuses leaves the site as it was.
	onMount(() => {
		void startOfflineReader({
			worker: `${base}/service-worker.js`,
			switchFile: `${base}/service-worker-kill.json`,
			version: OFFLINE_VERSION,
			isDev: import.meta.env.DEV
		});
	});

	// A browser honours a fragment once, at load, and a client-side navigation
	// is not a load. Doing it here rather than per page is what makes a deep
	// link behave the same on every route, and it adds the half a browser never
	// does: the story is focused, so a reader arriving by keyboard lands on what
	// the link sent them to read instead of at the top of the document.
	//
	// This is the half that works while every story is still in the document. A
	// page that fetches its stories calls the same function again once they have
	// rendered, because the element does not exist yet when this runs.
	afterNavigate((navigation) => {
		restoreAnchor();
		syncBrowserChrome();
		listening.moved(navigation.to?.route.id ?? null, navigation.to?.params?.date);
	});
</script>

<div class="frame">
	<!-- The chrome renders when this layout has its own data, and an address the
	     site does not have is the case where it does not. A static host answers
	     an unknown path with the fallback shell, the shell asks for that route's
	     data file, and there is no such file - so this layout is handed an empty
	     object and `data.ui.site_title` threw. Nothing rendered at all: no
	     header, no footer, and not the error screen either, which is a blank
	     page on every wrong address the site has (measured 2026-08-31 over
	     three of them). The guard is on `data.ui` rather than on `data`, because
	     the object arrives and only its contents are missing. -->
	{#if data?.ui && !operator && !chat}
		<SiteHeader title={data.ui.site_title} chatName={data.ui.chat_name} {pageLabel} />
	{/if}
	<main class="frame-content">
		{@render children()}
	</main>
	<!-- A console page carries its own footer beside its menu; its error page does not. -->
	{#if data?.ui && !chat && page.route.id !== '/archive' && (!operator || page.error)}
		<SiteFooter repoUrl={data.ui.repo_url} {operator} {home} {previousEdition} />
	{/if}
	{#if !chat}<BackToTop />{/if}
</div>
