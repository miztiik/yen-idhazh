/** Which file holds one task's declaration, and which refusal names it? */
import { GardenerDeclarationRefusal } from "./declare-gardener-refusals";
import type { HandWrittenRule } from "./declare-gardener-refusals";

/** The declaration of task `name`, under the `config` folder: the repository's layout. */
export const declarationFileOf = (name: string): string => `gardener/${name}.json`;

export function refuseTask(name: string, rule: HandWrittenRule): GardenerDeclarationRefusal {
  return new GardenerDeclarationRefusal(`config/${declarationFileOf(name)}`, rule);
}
