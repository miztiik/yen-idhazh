/** Is one page of GitHub's REST answer the shape its documentation gives, and which count and members does it hold? */
import { TaskInputError } from "./declare-task-errors";
import { isUtcDay } from "./name-utc-periods";

// A page comes from outside, so it is checked before any member of it reaches a window, a sort or an address. A
// page that is not the documented shape refuses by one of these words and says nothing it read: the pass then
// stops as a defect, and a person looks at what GitHub changed.
export const GITHUB_PAGE_REFUSALS = [
  "not-an-object", "count-invalid", "members-missing", "member-not-an-object", "id-invalid", "date-invalid", "size-invalid",
  "path-invalid", "status-invalid", "branch-invalid", "repository-invalid",
] as const;
export type GithubPageRefusal = (typeof GITHUB_PAGE_REFUSALS)[number];

/** Which answer a refusal is about, in this code's own words. */
export type GithubPageKind = "artifacts" | "runs" | "repository" | "workflows" | "files" | "branches";

export class GithubPageRefused extends TaskInputError {
  readonly reason: GithubPageRefusal;
  readonly kind: GithubPageKind;

  constructor(kind: GithubPageKind, reason: GithubPageRefusal) {
    super(`GitHub's ${kind} answer is not the shape its documentation gives (${reason})`);
    this.reason = reason;
    this.kind = kind;
  }
}

/** One artifact as a page lists it: the four cells a pass reads, validated. */
export type ArtifactRecord = Readonly<{ id: string; created_at: string; size_bytes: number; label: string }>;

/** One workflow run as a page lists it. The API publishes no size for a run's logs, so there is none here. */
export type RunRecord = Readonly<{ id: string; created_at: string; label: string }>;

/** A run as the leftover walk reads it: whether it has ended, and the branch of this repository it ran on, null for a fork's. */
export type BranchRunRecord = RunRecord & Readonly<{ completed: boolean; branch: string | null }>;

/** One workflow GitHub lists, with the path of its file. */
export type WorkflowRecord = Readonly<{ id: string; path: string }>;

const INSTANT = /^(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function readObject(answer: unknown, kind: GithubPageKind): Record<string, unknown> {
  if (!isRecord(answer)) throw new GithubPageRefused(kind, "not-an-object");
  return answer;
}

// A UTC instant spelled the way the API spells one, which names a real day: an offset, a bare date or an hour 24
// would let a text day and the instant disagree about the day.
function readInstant(value: unknown, kind: GithubPageKind): string {
  const found = typeof value === "string" ? INSTANT.exec(value) : null;
  if (typeof value !== "string" || found === null) throw new GithubPageRefused(kind, "date-invalid");
  const day = found[1] ?? "";
  const instant = Date.parse(value);
  if (!isUtcDay(day) || !Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== day) {
    throw new GithubPageRefused(kind, "date-invalid");
  }
  return value;
}

// A member's id is a counting number, and it is the only part of a member that ever enters an address.
function readId(value: unknown, kind: GithubPageKind): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw new GithubPageRefused(kind, "id-invalid");
  return String(value);
}

// The text a person calls a member by. It is printed and never matched on, so a member without one is still a member.
const readLabel = (value: unknown): string => (typeof value === "string" ? value : "");

// Text that is compared and never enters an address, checked only to be text.
function readText(value: unknown, kind: GithubPageKind, reason: GithubPageRefusal): string {
  if (typeof value !== "string" || value === "") throw new GithubPageRefused(kind, reason);
  return value;
}

function readList(answer: unknown, kind: GithubPageKind): unknown[] {
  if (!Array.isArray(answer)) throw new GithubPageRefused(kind, "members-missing");
  return answer;
}

function readMembers(answer: unknown, key: string, kind: GithubPageKind): unknown[] {
  return readList(readObject(answer, kind)[key], kind);
}

function readMember(member: unknown, kind: GithubPageKind): Record<string, unknown> {
  if (!isRecord(member)) throw new GithubPageRefused(kind, "member-not-an-object");
  return member;
}

/** How many members a search holds, as GitHub counted them when it answered. */
export function readPageCount(answer: unknown, kind: GithubPageKind): number {
  const count = readObject(answer, kind).total_count;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < 0) throw new GithubPageRefused(kind, "count-invalid");
  return count;
}

/** The artifacts of one page, each validated, in the order the page lists them. */
export function readArtifactPage(answer: unknown): ArtifactRecord[] {
  return readMembers(answer, "artifacts", "artifacts").map(member => {
    const cells = readMember(member, "artifacts");
    const size = cells.size_in_bytes;
    if (typeof size !== "number" || !Number.isSafeInteger(size) || size < 0) throw new GithubPageRefused("artifacts", "size-invalid");
    return {
      id: readId(cells.id, "artifacts"), created_at: readInstant(cells.created_at, "artifacts"), size_bytes: size, label: readLabel(cells.name),
    };
  });
}

function readRun(cells: Record<string, unknown>): RunRecord {
  return { id: readId(cells.id, "runs"), created_at: readInstant(cells.created_at, "runs"), label: readLabel(cells.name) };
}

/** The runs of one page, each validated, in the order the page lists them. */
export function readRunPage(answer: unknown): RunRecord[] {
  return readMembers(answer, "workflow_runs", "runs").map(member => readRun(readMember(member, "runs")));
}

function readRepositoryId(value: unknown): string {
  if (!isRecord(value)) throw new GithubPageRefused("runs", "repository-invalid");
  return readId(value.id, "runs");
}

/**
 * The runs of one page with what the leftover rule asks of each. A run whose head repository is not the one the
 * run belongs to came from a fork, and one whose head repository is gone cannot be shown to be ours: both name no
 * branch.
 */
export function readBranchRunPage(answer: unknown): BranchRunRecord[] {
  return readMembers(answer, "workflow_runs", "runs").map(member => {
    const cells = readMember(member, "runs");
    const own = readRepositoryId(cells.repository);
    const head = cells.head_repository === null ? null : readRepositoryId(cells.head_repository);
    const branch = cells.head_branch === null ? null : readText(cells.head_branch, "runs", "branch-invalid");
    return { ...readRun(cells), completed: readText(cells.status, "runs", "status-invalid") === "completed", branch: head === own ? branch : null };
  });
}

/** The workflows of one page, each validated. */
export function readWorkflowPage(answer: unknown): WorkflowRecord[] {
  return readMembers(answer, "workflows", "workflows").map(member => {
    const cells = readMember(member, "workflows");
    return { id: readId(cells.id, "workflows"), path: readText(cells.path, "workflows", "path-invalid") };
  });
}

/** The paths of the files of one folder, as the contents answer lists them. */
export function readFolderPaths(answer: unknown): string[] {
  return readList(answer, "files").map(member => readText(readMember(member, "files").path, "files", "path-invalid"));
}

/** The names of the branches of one page. */
export function readBranchPage(answer: unknown): string[] {
  return readList(answer, "branches").map(member => readText(readMember(member, "branches").name, "branches", "branch-invalid"));
}

/** How many artifacts a page lists, without reading any of them: for a page whose members are never handed on. */
export function readArtifactsListed(answer: unknown): number {
  return readMembers(answer, "artifacts", "artifacts").length;
}

/** The instant GitHub says the repository was created, as its own text. */
export function readRepositoryCreatedAt(answer: unknown): string {
  return readInstant(readObject(answer, "repository").created_at, "repository");
}

/** The `YYYY-MM-DD` an API timestamp falls on, read off its own text: the window compares days as text, so no `Date` is built to disagree about a boundary. */
export function dayOf(createdAt: string): string {
  return createdAt.slice(0, 10);
}
