/** Which settings and model ladder does the committed chat config make? */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildChatSettings } from "@idhazh/curious-chat/build-chat-settings";
import type { ChatPageSettings } from "@idhazh/curious-chat/chat-config";

export function readChatSettings(root: string): ChatPageSettings {
  return buildChatSettings(file => JSON.parse(readFileSync(join(root, "config", "curious-chat", file), "utf8")));
}
