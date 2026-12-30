// Stands in for the engine process at its message boundary: it replays recorded answers.
import { EngineCommandSchema } from "../src/declare-engine-messages";
import { GENERATED, LOADED } from "./recorded-engine-answers";

process.on("message", message => {
  const command = EngineCommandSchema.parse(message);
  if (command.type === "load") process.send!(LOADED);
  else if (command.type === "generate") {
    process.send!(command.request.messages.at(-1)!.content === "refuse"
      ? { type: "failed", code: "MODEL_REFUSED", message: "" } : GENERATED);
  }
});
process.on("disconnect", () => process.exit(0));
