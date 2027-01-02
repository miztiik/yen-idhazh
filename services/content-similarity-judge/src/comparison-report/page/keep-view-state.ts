/** Which part of the report is open and filtered, and how does the address hold it? */
import type { PageClaimFilter, VerdictFilter } from "../declare-report-page";

export const TABS = ["verdict", "prompts", "reasons", "speed", "line", "rules"] as const;
export type Tab = (typeof TABS)[number];
const OUTCOMES = ["right", "missed_repeat", "wrong_merge", "unread"] as const;

export type ReasonMode = VerdictFilter | "wrong";

export type ViewState = {
  tab: Tab;
  judge: string | null;
  outcome: PageClaimFilter["outcome"];
  arm: string | null;
  mode: ReasonMode;
  bucket: string | null;
  cpu: "shared" | null;
  line: number | null;
  by: "rules" | "one_line";
  claim: string | null;
  pair: string | null;
  /** Chart settings the address does not hold. */
  mergeCost: number;
  weighted: boolean;
};

const DEFAULTS: ViewState = {
  tab: "verdict", judge: null, outcome: null, arm: null, mode: "wrong", bucket: null, cpu: null, line: null,
  by: "rules", claim: null, pair: null, mergeCost: 1, weighted: false,
};

function parseHash(hash: string): Partial<ViewState> {
  const found = new URLSearchParams(hash.replace(/^#/u, ""));
  const one = <T extends string>(name: string, allowed: readonly T[]) => {
    const value = found.get(name) as T | null;
    return value !== null && allowed.includes(value) ? value : null;
  };
  const line = Number(found.get("line") ?? "");
  return {
    tab: one("tab", TABS) ?? "verdict", judge: found.get("judge"), outcome: one("outcome", OUTCOMES),
    arm: found.get("arm"), mode: one("mode", ["wrong", "NO", "YES", "changed"] as const) ?? "wrong", bucket: found.get("bucket"),
    cpu: one("cpu", ["shared"] as const), line: found.has("line") && Number.isFinite(line) ? line : null,
    by: one("by", ["rules", "one_line"] as const) ?? "rules", claim: found.get("claim"), pair: found.get("pair"),
  };
}

function writeHash(state: ViewState) {
  const out = new URLSearchParams({ tab: state.tab });
  for (const name of ["judge", "outcome", "arm", "bucket", "cpu", "line", "claim", "pair"] as const) {
    if (state[name] !== null) out.set(name, String(state[name]));
  }
  if (state.mode !== DEFAULTS.mode) out.set("mode", state.mode);
  if (state.by !== DEFAULTS.by) out.set("by", state.by);
  return `#${out.toString()}`;
}

export type ViewStore = ReturnType<typeof createViewStore>;

export function createViewStore() {
  let state: ViewState = { ...DEFAULTS, ...parseHash(window.location.hash) };
  const listeners: ((changed: Set<keyof ViewState>) => void)[] = [];
  function apply(next: ViewState) {
    const changed = new Set((Object.keys(next) as (keyof ViewState)[]).filter(name => next[name] !== state[name]));
    state = next;
    if (changed.size > 0) for (const listener of listeners) listener(changed);
  }
  window.addEventListener("hashchange", () => apply({
    ...state, ...parseHash(window.location.hash), mergeCost: state.mergeCost, weighted: state.weighted,
  }));
  return {
    get: () => state,
    set(patch: Partial<ViewState>) {
      const next = { ...state, ...patch };
      window.history.replaceState(null, "", writeHash(next));
      apply(next);
    },
    subscribe(listener: (changed: Set<keyof ViewState>) => void) {
      listeners.push(listener);
    },
  };
}
