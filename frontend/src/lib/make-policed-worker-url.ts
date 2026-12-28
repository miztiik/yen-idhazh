/** How does the page start a worker that still obeys its Content-Security-Policy? */

/** A `blob:` script that imports the worker. A worker made from a `blob:` URL keeps the page's
 * policy; one made from the script's own URL takes none, because GitHub Pages sends none with it. */
export function makePolicedWorkerUrl(script: string): string {
	const absolute = new URL(script, location.href).href;
	return URL.createObjectURL(new Blob([`import ${JSON.stringify(absolute)};`], { type: 'text/javascript' }));
}
