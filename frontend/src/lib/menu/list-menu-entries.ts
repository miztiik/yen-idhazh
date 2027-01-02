/** Which links does the site menu offer, in what order, on every page? */
import type { IconId } from '../icons/generated';

export type MenuEntry = {
	label: string;
	/** From the site root. */
	path: string;
	/** A static page the app's router does not draw. */
	external?: boolean;
} & ({ mark: 'chat' } | { mark: 'thinkle' } | { mark: IconId; tone: number });

export function listMenuEntries({ chatName, thinkle }: { chatName: string | null; thinkle: boolean }): MenuEntry[] {
	return [
		...(chatName ? [{ label: chatName, path: 'curious-chat/', mark: 'chat' as const }] : []),
		{ label: 'Console', path: 'console/', mark: 'console', tone: 2 },
		{ label: 'Docs', path: 'docs/', external: true, mark: 'docs', tone: 0 },
		{ label: 'Labs', path: 'lab/small-model-tests/', external: true, mark: 'lab', tone: 7 },
		...(thinkle ? [{ label: 'Thinkle', path: 'lab/thinkle/', mark: 'thinkle' as const }] : [])
	];
}
