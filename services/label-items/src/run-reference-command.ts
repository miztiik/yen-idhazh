/** Which operation does one reference command run? */
import { dirname, resolve } from "node:path";
import { cleanReferenceUrls } from "./clean-reference-urls";
import type { ReferenceCommand } from "./declare-reference-command";
import { ReferenceLocalConfigSchema } from "./declare-reference-rows";
import { exportReferenceUrls } from "./export-reference-urls";
import { RefusedError, report } from "./format-report";
import type { Report } from "./format-report";
import { importReferenceUrls } from "./import-reference-urls";
import { applyLabels, labelStatus, planLabels, retireRows } from "./label-reference-rows";
import { planReferenceSet } from "./plan-reference-set";
import { readJson, readReferenceKnobs } from "./read-reference-files";
import { reportFlaggedArticles } from "./report-flagged-articles";
import { selectReferenceUrls } from "./select-reference-urls";
import { splitReferenceSet, verifyReferenceSet } from "./split-reference-set";
import { verifyReferenceUrls } from "./verify-reference-urls";

export async function runReferenceCommand(command: ReferenceCommand, root: string): Promise<Report> {
  const at = (path: string) => resolve(root, path);
  try {
    switch (command.verb) {
      case "plan": return await planReferenceSet({
        root, datasetDir: at(command.dataset_dir), workDir: at(command.work_dir), digestDir: at(command.digest_dir),
        days: command.days, knobs: await readReferenceKnobs(at(command.config_dir)),
      });
      case "split": return await splitReferenceSet({
        root, datasetDir: at(command.dataset_dir), workDir: at(command.work_dir), fetchedOn: command.fetched_on,
        extractor: command.extractor, knobs: await readReferenceKnobs(at(command.config_dir)),
      });
      case "verify": return await verifyReferenceSet({
        root, datasetDir: at(command.dataset_dir), knobs: await readReferenceKnobs(at(command.config_dir)),
      });
      case "scan": return await reportFlaggedArticles(at(command.extraction), command, command.examples);
      case "plan-labels": return await planLabels(at(command.root), command.offset, command.size, command.split);
      case "apply-labels": return await applyLabels(at(command.root), at(command.source));
      case "retire-rows": return await retireRows(at(command.root), at(command.source), command.on);
      case "label-status": return await labelStatus(at(command.root));
      default: {
        // The collection's own config file says where its inputs are; its directory holds the collection.
        const local = ReferenceLocalConfigSchema.parse(await readJson(at(command.local_config)));
        const datasetDir = dirname(at(command.local_config));
        switch (command.verb) {
          case "import-urls":
            return await importReferenceUrls({ root, datasetDir, local, sourcesPath: at(local.sources_file) });
          case "export-urls": return await exportReferenceUrls({ root, datasetDir, local, runId: command.run_id });
          case "verify-urls": return await verifyReferenceUrls({ root, datasetDir, runId: command.run_id });
          case "clean-urls": return await cleanReferenceUrls({
            root, datasetDir, local, runId: command.run_id, cleanId: command.clean_id,
          });
          case "select-urls": return await selectReferenceUrls({
            root, datasetDir, local, runId: command.run_id, selectionId: command.selection_id, cleanId: command.clean_id,
          });
        }
      }
    }
  } catch (error) {
    if (error instanceof RefusedError) return report([`RefusedError: ${error.message}`], 2);
    throw error;
  }
}
