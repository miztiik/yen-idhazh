/** Which headers must a response carry for its page or worker to use more than one processor core? */

/** A redirect not yet followed has status 0 and nothing to copy, so it passes as it is. */
export function addIsolationHeaders(response: Response): Response {
	if (response.status === 0) return response;
	const headers = new Headers(response.headers);
	headers.set('Cross-Origin-Opener-Policy', 'same-origin');
	headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
