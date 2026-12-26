/** Which settings for asking the digest does the site build read? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ChatConfigSchema, type ChatConfig } from '../../../../packages/digest-chat/src/declare-chat-config';
import { REPO_ROOT } from './payload';

/** The browser block of `config/digest-chat.json`; a value the contract refuses fails the build. */
export function digestChatConfig(): ChatConfig['browser'] {
	const file = join(REPO_ROOT, 'config', 'digest-chat.json');
	return ChatConfigSchema.parse(JSON.parse(readFileSync(file, 'utf8'))).browser;
}
