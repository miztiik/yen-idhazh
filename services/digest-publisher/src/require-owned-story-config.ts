/** Does the owned story listener use this execution's private configuration? */
import { realpath } from "node:fs/promises";

export async function requireOwnedStoryConfig(configDir: string | null, configRoot: string): Promise<void> {
  if (configDir !== await realpath(configRoot)) {
    throw new Error("Story listener does not use this execution configuration");
  }
}
