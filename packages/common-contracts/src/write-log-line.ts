/** How does a line reach this process's log, the error stream? */

export function writeLogLine(line: string): void {
  console.error(line);
}

/** Text a child or a tool already wrote, passed on as it is. */
export function writeLogText(text: string | Uint8Array): void {
  process.stderr.write(text);
}
