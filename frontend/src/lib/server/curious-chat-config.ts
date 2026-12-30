/** Which settings for asking the digest does the site build read? */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildChatSettings } from '../../../../packages/curious-chat/src/build-chat-settings';
import type { ChatPageSettings } from '../../../../packages/curious-chat/src/declare-chat-config';
import { REPO_ROOT } from './payload';

/** The chat settings of `config/curious-chat/` and the model ladder it names; a refused value fails the build. */
export function curiousChatConfig(): ChatPageSettings {
	return buildChatSettings((file) => JSON.parse(readFileSync(join(REPO_ROOT, 'config', file), 'utf8')));
}
