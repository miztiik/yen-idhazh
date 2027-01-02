/** Does the council's roster name every knob, host only loadable judges, and keep its schedule and bounds? */
import { readCouncilRouting } from "../../../council-caller/src/load-council-tenants";
import { readCouncilPlanningTimeout } from "../../../council-caller/src/read-council-job-inputs";
import { RosterSchema, readCouncilRoster } from "../../../council-caller/src/read-council-roster";
import { type ConfigCheck, holdValue, requireThat } from "../declare-config-check";
import { findUnnamedKnobs } from "../find-unnamed-knobs";

const ROSTER = "llm_council.json";
// The Python council loader derives a package name from each judge, so a Python keyword cannot name one.
const PYTHON_KEYWORDS = new Set(("and as assert async await break class continue def del elif else except finally for "
  + "from global if import in is lambda nonlocal not or pass raise return try while with yield").split(" "));
/** A night repairs one older date from the last week, never before the first night the council existed. */
const SCHEDULE_PINS = ["repair_window_nights", "first_night", "repair_dates_a_night"] as const;

export const councilCheck: ConfigCheck = {
  name: "council",
  files: () => [ROSTER, "llm_council_job_timeouts.json", "council-worker-routing.json"],
  async run(tree) {
    const written = await tree.json(ROSTER);
    const roster = holdValue(ROSTER, RosterSchema, written);
    // A judge with no entry keeps judges/<name>.json, so the file need not name the map.
    const unnamed = findUnnamedKnobs(RosterSchema, written, new Set(["declaration_paths"]));
    requireThat(unnamed.length === 0, ROSTER, `does not name ${unnamed.join(", ")}`);
    for (const name of roster.judge_names) {
      requireThat(!PYTHON_KEYWORDS.has(name), ROSTER, `judge_names: '${name}' cannot name a judge package`);
    }
    const defaults = RosterSchema.parse({});
    for (const knob of SCHEDULE_PINS) {
      requireThat(roster[knob] === defaults[knob], ROSTER, `${knob} must stay ${defaults[knob]}, the documented schedule`);
    }
    await readCouncilRoster(tree.configRoot);
    await readCouncilPlanningTimeout(tree.configRoot);
    await readCouncilRouting(tree.configRoot);
  },
};
