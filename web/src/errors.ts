// The text of an error for the page to show: its message when it is an Error, else the value as text.
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// An error's text without the file name a data file's own error starts with ("name: reason" is "reason"), for a message
// whose title names the file already.
export function reasonWithout(name: string, error: unknown): string {
  const message = errorText(error);
  return message.startsWith(`${name}: `) ? message.slice(name.length + 2) : message;
}

// An error's text, named by the file it came from. A message that already starts with the name (a data file's own
// error does) is kept as it is.
export function namedMessage(name: string, error: unknown): string {
  const message = errorText(error);
  return message.startsWith(name) ? message : `${name}: ${message}`;
}
