/** How does the reader keep this visit's conversation as a file? */
import {
	CHAT_EXPORT_VERSION,
	ChatExportSchema,
	type ChatExport
} from '../../../../packages/curious-chat/src/declare-chat-export';

export function saveChatExport(visit: Omit<ChatExport, 'version'>): void {
	const exported = ChatExportSchema.parse({ version: CHAT_EXPORT_VERSION, ...visit });
	const url = URL.createObjectURL(new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' }));
	const link = document.createElement('a');
	link.href = url;
	link.download = `curious-chat-${new Date().toISOString().replaceAll(':', '-')}.json`;
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
