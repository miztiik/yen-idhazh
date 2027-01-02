/** Where under config/ does one council judge's committed declaration sit? */
import { RelPathSchema } from "./schemas/primitives";

type Roster = {
  judge_names: readonly string[];
  declaration_paths?: Readonly<Record<string, string>> | undefined;
};

export function resolveJudgeDeclarationPath(roster: Roster, name: string): string {
  const named = roster.declaration_paths ?? {};
  if (!roster.judge_names.includes(name) || Object.keys(named).some(key => !roster.judge_names.includes(key))) {
    throw new Error("Only a judge in judge_names has a declaration path");
  }
  const path = Object.hasOwn(named, name) ? named[name]! : `judges/${name}.json`;
  if (!path.startsWith("judges/") || !RelPathSchema.safeParse(path).success) {
    throw new Error("A judge declaration must be a relative path under judges/");
  }
  return path;
}
