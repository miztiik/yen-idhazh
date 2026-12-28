/** Does browser validation avoid runtime-generated JavaScript? */
import { expect, test } from '@playwright/test';
import { config, z } from 'zod';

test('browser validation does not probe the Function constructor', async () => {
	const previous = config().jitless;
	await import('../src/lib/configure-browser-validation');
	const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'Function');
	if (!descriptor) throw new Error('The Function global must be configurable.');
	let probes = 0;
	let parsed: { value: string } | undefined;
	let invalid = true;
	let mode: boolean | undefined;
	Object.defineProperty(globalThis, 'Function', {
		...descriptor,
		value: function BlockedFunction(..._args: unknown[]): never {
			probes += 1;
			throw new Error('Browser validation attempted to generate JavaScript.');
		}
	});
	try {
		mode = config().jitless;
		const schema = z.object({ value: z.string() });
		parsed = schema.parse({ value: 'kept' });
		invalid = schema.safeParse({ value: 7 }).success;
	} finally {
		Object.defineProperty(globalThis, 'Function', descriptor);
		config({ jitless: previous });
	}
	expect(mode).toBe(true);
	expect(parsed).toEqual({ value: 'kept' });
	expect(invalid).toBe(false);
	expect(probes).toBe(0);
});
