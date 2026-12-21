/** How is text escaped so it cannot end its line or start a workflow command of its own? */

// GitHub reads a workflow command from any output line that starts with `::`. The escapes are the ones GitHub's
// own toolkit uses, and `%` goes first so a later escape is never escaped again.
export function escapeWorkflowData(text: string): string {
  return text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

// A property value also escapes `:` and `,`, which would end the property.
export function escapeWorkflowProperty(text: string): string {
  return escapeWorkflowData(text).replaceAll(":", "%3A").replaceAll(",", "%2C");
}
