/** Which of some UTC day, month or year stamps of one grain is the oldest, and which the newest? */

// A stamp is zero-padded ASCII, so comparing stamps of one grain as text orders them in time, as Python's `min` and `max` did.

/** The oldest stamp, or null when there is none. */
export function oldestOf(stamps: Iterable<string>): string | null {
  let held: string | null = null;
  for (const stamp of stamps) if (held === null || stamp < held) held = stamp;
  return held;
}

/** The newest stamp, or null when there is none. */
export function newestOf(stamps: Iterable<string>): string | null {
  let held: string | null = null;
  for (const stamp of stamps) if (held === null || stamp > held) held = stamp;
  return held;
}
