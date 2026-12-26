/** Which settings for asking the digest does the site build read? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ChatConfigSchema, type ChatConfig } from '../../../../packages/curious-chat/src/declare-chat-config';
import { REPO_ROOT } from './payload';

/** The browser block of `config/curious-chat/settings.json`; a value the contract refuses fails the build. */
export function curiousChatConfig(): ChatConfig['browser'] {
	const file = join(REPO_ROOT, 'config', 'curious-chat', 'settings.json');
	return ChatConfigSchema.parse(JSON.parse(readFileSync(file, 'utf8'))).browser;
}
