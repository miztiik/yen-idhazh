/** How does a Gardener pass delete a collection's members one at a time, safely, resumably, under a ceiling? */
import { stopFor } from "@idhazh/common-contracts";
import type { GardenerFault, Recovery, StopReason } from "@idhazh/common-contracts";
import { classifyError, faultOf } from "./classify-task-error";
import type { EmitGardenerEvent } from "./declare-gardener-event-sink";
import { TaskInputError } from "./declare-task-errors";
import { PruneInterruptedError, createPass } from "./declare-task-pass";
import type { Pass } from "./declare-task-pass";
import { addUtcDays, isUtcDay } from "./name-utc-periods";
import { readMemberId } from "./read-member-id";

// Nothing here knows what a member is. A caller hands in a collection - a listing, a way to read one member and
// a way to remove one - a window and a ceiling, and gets back a record of what the pass took and where the next
// pass starts. That is what lets one piece of code prune a ledger's day files, GitHub's workflow artifacts and
// anything added later.
//
// Atomic means per member: member 1 is deleted, then member 2, then member 3. An interruption after member N
// leaves members 1 to N deleted and N+1 onward untouched, and a record naming where the next pass starts. There
// is no rollback, on purpose: a rollback is a second write path, it can fail while it is undoing, and it holds
// every earlier member hostage to the last one.
//
// The ceiling is the point, not a safety valve. One pass deletes at most `ceiling` members and then stops
// cleanly, saying where to resume, so a backlog of 612 is cleared in bites nobody has to size.
//
// The listing is never held. It is walked once and dropped, so the memory a pass costs is its ceiling and not
// its collection. A listing that pages an API yields one page at a time.
//
// A walk from a mark resumes the day after it. A caller whose listing yields members oldest day first, and only
// those created after a day every earlier member was handled through, hands that day in as `mark`. The pass says
// on its record the newest day it handled whole, and the next pass starts after that. A dry run never stops part
// way through a day: it deletes nothing, so it would report the same members again on every wake. A listing that
// can see it may have missed a member says so, and the mark stays where it was.
//
// An error part way is read for what it means, once (`classifyError`), and never relabelled: a code defect stops
// the pass `failed`, an API that did not answer stops it `deferred`, and on a delete a member its collection will
// not let go of is recorded by its id, counted against the ceiling, and passed.

/** One member, described the one way this module can compare two: an id, the day it was created, a size and a label. */
export type Member = Readonly<{
  // The member's own id, as its collection spells it. It becomes `resume_from`, so it round-trips through JSON as text.
  id: string;
  // `YYYY-MM-DD`, the day the member was created.
  day: string;
  // What deleting this member frees. 0 is honest where the collection does not publish a size.
  size_bytes: number;
  // What a person would call it. Printed, never matched on.
  label: string;
}>;

/** Which members qualify, by the day they were created. Both ends are inclusive, and either may be absent but not both. */
export type MemberWindow = Readonly<{ since: string | null; until: string | null; holds: (day: string) => boolean }>;

function checkWindowEnd(end: string | null | undefined, name: string): string | null {
  if (end === null || end === undefined) return null;
  if (!isUtcDay(end)) throw new TaskInputError(`${name} takes a YYYY-MM-DD day, not ${JSON.stringify(end)}`);
  return end;
}

export function createMemberWindow(ends: { since?: string | null; until?: string | null }): MemberWindow {
  const since = checkWindowEnd(ends.since, "since");
  const until = checkWindowEnd(ends.until, "until");
  if (since === null && until === null) {
    throw new TaskInputError(
      "a window with neither end named holds every member, which is not a window. Name an age with createAgeWindow, or name both days",
    );
  }
  if (since !== null && until !== null && since > until) throw new TaskInputError(`since ${since} is after until ${until}, so the window names no day`);
  return { since, until, holds: day => !(since !== null && day < since) && !(until !== null && day > until) };
}

/**
 * Everything created more than `days` ago, however old. The upper end is `today - days` and it is inclusive,
 * so 30 days on the 17th holds the 18th of last month and everything before it. There is no lower end: an age
 * policy has no floor, and inventing one would quietly strand whatever fell under it.
 */
export function createAgeWindow(age: { today: string; days: number }): MemberWindow {
  if (!isUtcDay(age.today)) throw new TaskInputError(`today takes a YYYY-MM-DD day, not ${JSON.stringify(age.today)}`);
  if (!Number.isInteger(age.days) || age.days < 1) {
    throw new TaskInputError(
      `an age window is at least one whole day, not ${age.days}. A window that includes today would delete what the running job just wrote`,
    );
  }
  return createMemberWindow({ until: addUtcDays(age.today, -age.days) });
}

/**
 * One collection: a name, a listing walked once and lazily, a way to read one raw member into a `Member`, and a
 * way to remove exactly one. `remove` takes the raw member rather than the description, so a driver deletes the
 * thing it listed rather than rebuilding it from an id. `listingIntact` says whether the listing, as far as it
 * was walked, has yielded every member of each day it reached in day order; a listing that checks nothing
 * leaves the default, always true. `pagesRead` counts the pages an API listing read, null for one with none.
 */
export type Collection<Raw> = Readonly<{
  name: string;
  listing: () => Iterable<Raw> | AsyncIterable<Raw>;
  describe: (raw: Raw) => Member | Promise<Member>;
  remove: (raw: Raw) => void | Promise<void>;
  listingIntact?: () => boolean;
  pagesRead?: () => number | null;
}>;

export type TakeOptions = Readonly<{
  window: MemberWindow;
  // The most members the pass takes. Null is no ceiling at all, and 0 is a survey.
  ceiling: number | null;
  // A dry run names every member and deletes none; it is the default, so a caller deletes only by saying so.
  dryRun?: boolean;
  // The UTC day an earlier pass handled every member through, for a walk from a mark.
  mark?: string | null;
  emit: EmitGardenerEvent;
}>;

// A member's day and size are what the window and the record read, so they are checked once, where they enter.
function checkMember(member: Member): Member {
  readMemberId(member.id);
  if (!isUtcDay(member.day)) throw new TaskInputError(`a member's day is a YYYY-MM-DD day, not ${JSON.stringify(member.day)}`);
  if (!Number.isInteger(member.size_bytes) || member.size_bytes < 0) throw new TaskInputError("a member's size is a whole number of bytes");
  return member;
}

function openListing<Raw>(source: Iterable<Raw> | AsyncIterable<Raw>): AsyncIterator<Raw> | Iterator<Raw> {
  return Symbol.asyncIterator in source ? source[Symbol.asyncIterator]() : (source as Iterable<Raw>)[Symbol.iterator]();
}

/**
 * Delete up to `ceiling` members the window holds, one at a time, in listing order. This walks what it is given
 * and does not sort, because sorting is holding the collection. The window is tested before the ceiling, which
 * is what makes the resume point honest: tested the other way round, a pass that had filled its ceiling would
 * name the next member it saw, and that member might be one the window never held.
 *
 * Anything that raises part way is carried, not just a delete: a listing that fails on its third page, or a
 * member `describe` cannot read, can come after members are already gone, so it is thrown as a
 * `PruneInterruptedError` holding the pass so far. With a `mark`, the listing is a walk of whole days, oldest
 * first; `handled_through` is the day before the newest day a member arrived from, and the window's last day
 * once the listing ends. A member from an earlier day than one before it means the listing is out of order: the
 * pass goes on, every member still held to the window, but the mark stays where the pass started.
 */
export async function takeMembers<Raw>(collection: Collection<Raw>, options: TakeOptions): Promise<Pass> {
  const { window, ceiling, emit } = options;
  const dryRun = options.dryRun ?? true;
  const mark = options.mark ?? null;
  if (ceiling !== null && (!Number.isInteger(ceiling) || ceiling < 0)) throw new TaskInputError(`a ceiling is a count of members, not ${ceiling}`);
  const line = window.until;
  if (mark !== null) {
    if (!isUtcDay(mark)) throw new TaskInputError(`a mark takes a YYYY-MM-DD day, not ${JSON.stringify(mark)}`);
    if (line === null) throw new TaskInputError("a walk from a mark ends at the window's last day, and it has none");
  }
  emit("WindowChosen", { severity: "info", collection: collection.name, since: window.since, until: window.until, ceiling, dry_run: dryRun, mark });

  let seen = 0;
  let selected = 0;
  const taken: string[] = [];
  // The members the collection would not delete, by id, in the order met.
  const kept: string[] = [];
  let freed = 0;
  let through: string | null = mark;
  let newest = null as string | null;
  let inOrder = true;
  // On a dry run past its ceiling, the first member it did not name: the rest of that member's day is counted,
  // and the pass stops at the next day.
  let over = null as Member | null;

  // The record, built in one place so every exit describes a pass the same way.
  const stopped = (because: StopReason, resumeFrom: string | null, fault: GardenerFault | null = null): Pass => createPass({
    collection: collection.name, since: window.since, until: window.until, ceiling, dry_run: dryRun, seen, selected,
    taken: [...taken], bytes_freed: freed, stopped_because: because, resume_from: resumeFrom,
    handled_through: (collection.listingIntact?.() ?? true) ? through : mark,
    fault, recovered: kept.map((subject): Recovery => ({ note: "not-deletable", subject })), pages_read: collection.pagesRead?.() ?? null,
  });
  // The pass so far, stopped by `failure` for what it means and never for less.
  const interrupted = (failure: unknown, resumeFrom: string | null): PruneInterruptedError => {
    const fault = faultOf(classifyError(failure));
    return new PruneInterruptedError(stopped(stopFor(fault), resumeFrom, fault), failure);
  };

  if (mark !== null && line !== null && mark >= line) return stopped("exhausted", null);
  let members: AsyncIterator<Raw> | Iterator<Raw>;
  try {
    members = openListing(collection.listing());
  } catch (failure) {
    throw interrupted(failure, null);
  }
  for (;;) {
    let member: Member;
    let raw: Raw;
    try {
      const step = await members.next();
      if (step.done === true) break;
      raw = step.value;
      seen += 1;
      member = checkMember(await collection.describe(raw));
    } catch (failure) {
      throw interrupted(failure, null);
    }
    if (!window.holds(member.day)) continue;
    if (mark !== null) {
      if (member.day <= mark) continue;
      if (inOrder && newest !== null && member.day < newest) {
        emit("MemberOutOfOrder", { severity: "warning", collection: collection.name, day: member.day, after: newest });
        inOrder = false;
        through = mark;
      }
      newest = newest === null || member.day > newest ? member.day : newest;
      if (inOrder) through = addUtcDays(member.day, -1);
    }
    selected += 1;

    if (over !== null) {
      if (member.day === over.day) continue;
      return stopped("ceiling", over.id);
    }
    if (ceiling !== null && taken.length + kept.length >= ceiling) {
      if (mark !== null && dryRun) {
        over = member;
        continue;
      }
      return stopped("ceiling", member.id);
    }
    if (!dryRun) {
      try {
        await collection.remove(raw);
      } catch (failure) {
        if (classifyError(failure) === "not-deletable") {
          kept.push(member.id);
          continue;
        }
        throw interrupted(failure, member.id);
      }
    }
    taken.push(member.id);
    freed += member.size_bytes;
  }
  if (mark !== null && inOrder) through = line;
  if (over !== null) return stopped("ceiling", over.id);
  return stopped("exhausted", null);
}

/**
 * The collection this name points at, or a refusal that says why. One place a vocabulary is checked, so a parser,
 * a body and any later caller cannot disagree about which words are collections. A word outside the vocabulary
 * and a word refused by name are different answers: collapsing both into "invalid choice" loses the reason,
 * which is the only useful half of a refusal. `noun` is what the caller's vocabulary is made of.
 */
export function refuseByName(
  name: string, vocabulary: { allowed: readonly string[]; refused: Readonly<Record<string, string>>; noun?: string },
): string {
  if (vocabulary.allowed.includes(name)) return name;
  if (Object.hasOwn(vocabulary.refused, name)) {
    throw new TaskInputError(`${name} is refused: ${vocabulary.refused[name]}. This prunes ${vocabulary.allowed.join(", ")}`);
  }
  const refusedNames = Object.keys(vocabulary.refused);
  throw new TaskInputError(
    `a prune takes the name of a ${vocabulary.noun ?? "collection"}, not ${JSON.stringify(name)}. A path is never a name here, because a deletion primitive that `
    + `resolved its argument against the file system is the one accident nobody can undo. This prunes ${vocabulary.allowed.join(", ")}`
    + (refusedNames.length > 0 ? `; ${refusedNames.join(", ")} are refused by name` : ""),
  );
}
