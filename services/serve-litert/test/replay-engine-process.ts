// Stands in for the engine process at its message boundary: it replays a recorded answer, or stalls on "stall".
import { EngineCommandSchema } from "../src/declare-engine-messages";
import { CUT_ANSWER } from "./recorded-engine-answers";

process.on("message", message => {
  const command = EngineCommandSchema.parse(message);
  if (command.type === "load") process.send!({ type: "loaded" });
  else if (command.request.messages.at(-1)!.content !== "stall") process.send!(CUT_ANSWER);
});
process.on("disconnect", () => process.exit(0));
