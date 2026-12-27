/** How does a person build, check or sample a reference collection? */
import { parseArgs } from "node:util";
import { fromHere, runFromCommandLine } from "./run-from-command-line";

const text = { type: "string" } as const;
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    "dataset-dir": text, "work-dir": text, "digest-dir": text, config: text, "local-config": text,
    day: { type: "string", multiple: true }, "fetched-on": text, extractor: text,
    "run-id": text, "selection-id": text, "clean-id": text,
  },
});

await runFromCommandLine({
  verb: positionals.join(" "),
  dataset_dir: fromHere(values["dataset-dir"]),
  work_dir: fromHere(values["work-dir"]),
  digest_dir: fromHere(values["digest-dir"]),
  config_dir: fromHere(values.config),
  local_config: fromHere(values["local-config"]),
  days: values.day,
  fetched_on: values["fetched-on"],
  extractor: values.extractor,
  run_id: values["run-id"],
  selection_id: values["selection-id"],
  clean_id: values["clean-id"],
});
