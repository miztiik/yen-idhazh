/** How are verified local scorer assets checked against configured model repositories? */
import { EVALUATE_VERSION } from "./declare-faithfulness-api";
import type { VerifiedAssetReceipt } from "./declare-faithfulness-api";
import { FaithfulnessModelIdentitySchema } from "./declare-faithfulness-evaluation";
import type { FaithfulnessModelIdentity } from "./declare-faithfulness-evaluation";
import { readScoringRuntime } from "./load-faithfulness-model";
import type { FaithfulnessSettings } from "./load-faithfulness-settings";

export function resolveFaithfulnessModelIdentity(
  settings: FaithfulnessSettings,
  assets: VerifiedAssetReceipt,
  runtime = readScoringRuntime(),
): FaithfulnessModelIdentity {
  if (
    assets.version === EVALUATE_VERSION
    && (
      assets.checkpoint !== settings.checkpoint
      || assets.conversion !== settings.conversion
      || assets.foundation !== settings.foundation
    )
  ) {
    throw new Error("Prepared faithfulness assets do not match configured model repositories");
  }
  return FaithfulnessModelIdentitySchema.parse({
    checkpoint: settings.checkpoint,
    conversion: settings.conversion,
    foundation: settings.foundation,
    revision: assets.revision,
    weights_sha256: assets.weights_sha256,
    graph_sha256: assets.graph_sha256,
    tokenizer_sha256: assets.tokenizer_sha256,
    runtime_versions: runtime,
  });
}
