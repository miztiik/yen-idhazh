/** Which repositories do the main-history squash tests build, and how do they pin every date and identity? */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

// The wake every history case runs at, and the cut its 60-day window gives: 00:00 UTC on 2026-04-16. The
// dates sit in the first half of 2026, so the commits the run makes with its own clock, pinned below, are
// always younger than any cut a case asks for.
export const HISTORY_TODAY = "2026-06-15";
export const HISTORY_NOW_MS = Date.parse("2026-06-15T12:00:00Z");
export const AT_THE_CUT = "2026-04-16T00:00:00Z";
export const JUST_AFTER_THE_CUT = "2026-04-16T00:00:01Z";

export const DATASET = "corpus/test-history";
export const CHECKPOINT = `${DATASET}/squash-main-history.meta.json`;
export const MANIFEST = `${DATASET}/corpus.meta.json`;

// Each case that runs the rewrite spawns a few dozen git processes. The budget is for a machine where
// starting one takes a second; on a quiet one a case takes a few seconds.
export const REAL_GIT_TIMEOUT_MS = 120_000;

// `safe.bareRepository = explicit` makes git refuse to find a bare repository by itself, so a command that is not
// told where origin is fails. The rewrite runs in the checkout only and must work when it is set.
const QUIET_SETTINGS = "[core]\n\tlongpaths = true\n\tautocrlf = false\n[commit]\n\tgpgsign = false\n[safe]\n\tbareRepository = explicit\n";

export type Identity = { readonly name: string; readonly email: string };
export const SEED_IDENTITY: Identity = { name: "Scripted Origin", email: "origin@example.invalid" };
export const PUBLICATION_IDENTITY: Identity = { name: "Publisher Fixture", email: "publisher@example.test" };

export const FIRST_COMMIT_FILES: Readonly<Record<string, string>> = {
  "config/data-delivery.json": JSON.stringify(PUBLICATION_IDENTITY),
  "config/corpus-harvester/harvest-corpus.json": JSON.stringify({ dataset_root: DATASET }),
  [CHECKPOINT]: `${JSON.stringify({ last_run: null, version: "2026-12-06" }, null, 2)}\n`,
  [MANIFEST]: "{}\n",
};

export type Step = {
  readonly subject: string;
  // The author date, and the committer date when it differs: ISO instants in UTC.
  readonly at: string;
  readonly committedAt?: string;
  readonly files?: Readonly<Record<string, string>>;
  readonly author?: Identity;
  readonly committer?: Identity;
  readonly branch?: string;
  // Subjects of the parents, when the commit is not the next one on its branch.
  readonly from?: string;
  readonly merge?: readonly string[];
  // A ref the branch already holds in the repository being imported into, to continue from.
  readonly fromRef?: string;
};

const epoch = (instant: string): string => `${Math.floor(Date.parse(instant) / 1000)} +0000`;
const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}\n`;

/** One `git fast-import` stream for these commits: every date, identity and tree exactly as given, in one process. */
export function buildImportStream(steps: readonly Step[]): string {
  const marks = new Map(steps.map((step, index) => [step.subject, index + 1]));
  const mark = (subject: string): number => {
    const found = marks.get(subject);
    if (found === undefined) throw new Error(`no commit is called ${subject}`);
    return found;
  };
  return steps.map((step, index) => {
    const author = step.author ?? SEED_IDENTITY;
    const committer = step.committer ?? author;
    const files = Object.entries(step.files ?? { [`docs/${step.subject.replaceAll(" ", "-")}.md`]: `${step.subject}\n` });
    return [
      `commit refs/heads/${step.branch ?? "main"}\nmark :${index + 1}\n`,
      `author ${author.name} <${author.email}> ${epoch(step.at)}\n`,
      `committer ${committer.name} <${committer.email}> ${epoch(step.committedAt ?? step.at)}\n`,
      data(`${step.subject}\n`),
      step.from === undefined ? "" : `from :${mark(step.from)}\n`,
      step.fromRef === undefined ? "" : `from ${step.fromRef}\n`,
      ...(step.merge ?? []).map(parent => `merge :${mark(parent)}\n`),
      ...files.map(([path, text]) => `M 100644 inline ${path}\n${data(text)}`),
      "\n",
    ].join("");
  }).join("");
}

export type GitOptions = {
  readonly env?: Readonly<Record<string, string>>;
  readonly input?: string | Uint8Array;
  readonly allowFailure?: boolean;
};

/** A bare origin and the clones taken from it, in one temporary folder that is removed with `close`. */
export class HistoryFixture {
  readonly shas = new Map<string, string>();
  // The variables that keep every git command, the program's and the fixture's, off the machine's own configuration.
  readonly isolation: Readonly<Record<string, string>>;
  private imports = 0;

  private constructor(readonly root: string, readonly origin: string) {
    this.isolation = { GIT_CONFIG_GLOBAL: join(root, "gitconfig"), GIT_CONFIG_NOSYSTEM: "1" };
  }

  static async create(): Promise<HistoryFixture> {
    const root = await mkdtemp(join(tmpdir(), "gd7a-"));
    const fixture = new HistoryFixture(root, join(root, "origin.git"));
    await writeFile(fixture.isolation.GIT_CONFIG_GLOBAL!, QUIET_SETTINGS, "utf8");
    await fixture.git(root, ["init", "--quiet", "--bare", "-b", "main", fixture.origin]);
    return fixture;
  }

  /**
   * The variables that give git a home folder holding these settings. The program under test passes git the machine's
   * HOME and none of the fixture's variables, so a test gives it these to keep the machine's own configuration out.
   */
  async quietHome(): Promise<Record<string, string>> {
    const home = join(this.root, "home");
    await mkdir(home, { recursive: true });
    await writeFile(join(home, ".gitconfig"), QUIET_SETTINGS, "utf8");
    return { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home };
  }

  /** One git command with only the variables the fixture means it to have, so nothing the shell set can leak in. */
  async git(cwd: string, args: readonly string[], options: GitOptions = {}): Promise<string> {
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(process.env)) {
      if (value !== undefined && !name.toUpperCase().startsWith("GIT_")) env[name] = value;
    }
    Object.assign(env, this.isolation, { GIT_TERMINAL_PROMPT: "0" }, options.env);
    const child = Bun.spawn(["git", ...args], { cwd, env, stdin: options.input === undefined ? "ignore" : "pipe", stdout: "pipe", stderr: "pipe" });
    if (options.input !== undefined && child.stdin !== undefined && child.stdin !== null) {
      child.stdin.write(options.input);
      child.stdin.end();
    }
    const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
    if (code !== 0 && options.allowFailure !== true) throw new Error(`fixture git ${args[0]} failed (${code}): ${err}`);
    return out;
  }

  /** A command in the bare origin, addressed explicitly because git will not guess a bare repository. */
  onOrigin(args: readonly string[], options: GitOptions = {}): Promise<string> {
    return this.git(this.root, ["--git-dir", this.origin, ...args], options);
  }

  /** Import these commits into origin and remember each one's id by its subject in `shas`. */
  async publish(steps: readonly Step[]): Promise<void> {
    await this.importInto(this.root, ["--git-dir", this.origin], steps);
  }

  /** Import commits into a clone's own main, continuing from the tip it holds, without touching its working tree. */
  async importIntoClone(clone: string, steps: readonly Step[]): Promise<void> {
    const [first, ...rest] = steps;
    if (first === undefined) return;
    await this.importInto(clone, [], [{ ...first, fromRef: "refs/heads/main^0" }, ...rest]);
  }

  private async importInto(cwd: string, repoArgs: readonly string[], steps: readonly Step[]): Promise<void> {
    this.imports += 1;
    const marks = join(this.root, `marks-${this.imports}.txt`);
    await this.git(cwd, [...repoArgs, "fast-import", "--quiet", `--export-marks=${marks}`], { input: buildImportStream(steps) });
    const byMark = new Map((await readFile(marks, "utf8")).split("\n").filter(Boolean).map(line => {
      const [id, sha] = line.split(" ");
      return [Number(id!.slice(1)), sha!] as const;
    }));
    steps.forEach((step, index) => this.shas.set(step.subject, byMark.get(index + 1)!));
  }

  async clone(name: string): Promise<string> {
    const checkout = join(this.root, name);
    await this.git(this.root, ["clone", "--quiet", pathToFileURL(this.origin).href, checkout]);
    return checkout;
  }

  /** `sha|tree|subject` for every commit on main along first parents, oldest first. */
  async chainOf(gitDirArgs: readonly string[], ref = "main"): Promise<readonly { sha: string; tree: string; subject: string }[]> {
    const text = await this.git(this.root, [...gitDirArgs, "log", "--first-parent", "--reverse", "--format=%H|%T|%s", ref]);
    return text.split("\n").filter(Boolean).map(line => {
      const [sha, tree, ...subject] = line.split("|");
      return { sha: sha!, tree: tree!, subject: subject.join("|") };
    });
  }

  async writeHook(directory: string, name: string, body: string): Promise<void> {
    const path = join(directory, "hooks", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `#!/bin/sh\n${body}\n`, { encoding: "ascii", mode: 0o755 });
  }

  close(): Promise<void> {
    return rm(this.root, { recursive: true, force: true });
  }
}

/** A path as a shell script inside a hook can use it: forward slashes, which both git for Windows and POSIX read. */
export function shellPath(path: string): string {
  return path.replaceAll("\\", "/");
}
