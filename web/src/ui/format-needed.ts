// What a structure needs from the card before it can open: its format. FormatNeeded says the file's name takes no format.
// `guess` is the format its head points to (null when the head says nothing), and `chosen` and `reason` are set when a
// format the user chose did not read: the card then shows the reason with that format preselected. FormatPrompt is what
// the card draws (react/format-form.tsx).
export class FormatNeeded extends Error {
  constructor(
    readonly fileName: string,
    readonly guess: string | null,
    readonly chosen: string | null,
    readonly reason: string | null,
  ) {
    super(`${fileName}: its format is not known from its name`);
  }
}

export interface FormatPrompt {
  fileName: string;
  // The file's size in bytes, when the page has the file.
  size?: number;
  guess: string | null;
  chosen: string | null;
  // A message for the card to show while the prompt stays up.
  error?: string;
  apply(format: string): void;
  cancel(): void;
}
