/** How does the engine process load the library and answer the server's commands? */
import { bindLibrary, LibraryFailure } from "./bind-litert-library";
import type { Handle, LiteRtLm } from "./bind-litert-library";
import { EngineCommandSchema } from "./declare-engine-messages";
import type { EngineAnswer } from "./declare-engine-messages";
import { generateReply, loadEngine } from "./drive-litert-library";

let loaded: { library: LiteRtLm; engine: Handle } | null = null;

function answer(message: unknown): EngineAnswer {
  const command = EngineCommandSchema.parse(message);
  if (command.type === "load") {
    const library = bindLibrary(command.library);
    loaded = { library, engine: loadEngine(library, command) };
    return { type: "loaded" };
  }
  if (loaded === null) throw new Error("No model is loaded");
  return generateReply(loaded.library, loaded.engine, command.request);
}

process.on("message", message => {
  try {
    process.send!(answer(message));
  } catch (error) {
    process.send!({
      type: "failed",
      status: error instanceof LibraryFailure ? error.status : 2,
      message: error instanceof Error ? error.message : String(error),
    } satisfies EngineAnswer);
  }
});
// The server owns this process: when it goes, so does the engine.
process.on("disconnect", () => process.exit(0));
