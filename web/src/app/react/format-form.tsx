// The format form: the start screen's prompt for a structure file whose name takes no format (app/tab/read-input.ts). A stock
// Select lists the formats gemmy reads (read/structure/readers.ts), with the one the file's head points to preselected. Open
// is disabled with no choice; Cancel is the prompt's. A read that failed is shown with its format chosen, and the card
// stays open to choose again.
import { useId, useState } from "react";
import { Button } from "@/app/react/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/react/ui/select";
import { type FormatPrompt } from "@/app/tab/read-input";
import { formatLabel, OPENABLE_FORMATS } from "@/read/structure/readers";
import { HomeCard } from "./home-card";

// The card's description: the name says nothing, and what the file's first lines point to, when they point anywhere.
function describeGuess(guess: string | null): string {
  if (guess === null) return "Its name does not say, and its first lines do not either.";
  return `Its name does not say. From its first lines, it is likely ${formatLabel(guess)}.`;
}

export function FormatForm({ prompt }: { prompt: FormatPrompt }) {
  const [format, setFormat] = useState<string | null>(prompt.chosen ?? prompt.guess);
  const formId = useId();
  return (
    <HomeCard
      testId="format"
      title="Choose its format"
      description={describeGuess(prompt.guess)}
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            className="shadow-none"
            data-testid="format-cancel"
            onClick={() => prompt.cancel()}
          >
            Cancel
          </Button>
          <Button type="submit" form={formId} data-testid="format-open" disabled={format === null}>
            Open
          </Button>
        </>
      }
    >
      <form
        id={formId}
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (format !== null) prompt.apply(format);
        }}
      >
        <Select value={format ?? ""} onValueChange={setFormat}>
          <SelectTrigger className="w-full" aria-label="File format" data-testid="format-select">
            <SelectValue placeholder="Choose a format" />
          </SelectTrigger>
          <SelectContent>
            {OPENABLE_FORMATS.map((reader) => (
              <SelectItem key={reader.name} value={reader.name}>
                {reader.label}
                <span className="text-muted-foreground">({reader.names.join(", ")})</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {prompt.error !== undefined && (
          <p role="alert" className="text-sm break-words whitespace-pre-wrap text-destructive">
            {prompt.error}
          </p>
        )}
      </form>
    </HomeCard>
  );
}
