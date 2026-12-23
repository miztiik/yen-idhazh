/** How does one decide command gather its evidence and answer? */
import { createPublishedCodeComparer } from "./compare-published-code";
import type { GitRun } from "./compare-published-code";
import type { PagesCommand } from "./answer-command";
import { createGhEvidenceSource } from "./create-gh-evidence-source";
import type { GhRun } from "./create-gh-evidence-source";
import { createPagesEvent } from "./create-pages-event";
import { decidePublication } from "./decide-publication";
import { DecidePublicationResultSchema } from "./declare-publication-contracts";
import type { DecidePublicationRequest, DecidePublicationResult } from "./declare-publication-contracts";
import { findPublicationEvidence } from "./find-ci-evidence";
import type { PagesConfig } from "./load-pages-config";

export function answerDecidePublication(input: { config: PagesConfig; gh: GhRun; git: GitRun }) {
  return async (request: DecidePublicationRequest, command: PagesCommand): Promise<DecidePublicationResult> => {
    const source = createGhEvidenceSource({ run: input.gh, repository: request.repository, settings: input.config.ci_evidence });
    const sameCode = createPublishedCodeComparer({
      git: input.git, dataOnly: input.config.data_only,
      unusable: (reason, commit) => command.emit(
        createPagesEvent("pages_publication_evidence_unusable", command.operation, { reason, commit })),
    });
    const result = DecidePublicationResultSchema.parse(await decidePublication({
      request, sameCode, readEvidence: () => findPublicationEvidence(source, request.default_branch),
    }));
    command.emit(createPagesEvent("pages_publication_decided", command.operation, {
      publish: result.publish, ref: result.ref, reason_code: result.reason_code,
      evidence_conclusion: result.evidence?.conclusion ?? null,
      checked: result.evidence?.checked ?? null, deployed: result.evidence?.deployed ?? null,
      duration_ms: command.elapsed_ms(),
    }));
    return result;
  };
}
