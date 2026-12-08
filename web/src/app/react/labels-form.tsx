// The labels form: the home card's prompt for a structure whose labels have no element (app/tab/read-input.ts). It lists only
// those labels, each with its atom count and a searchable element picker, above Cancel and Open. Open is never blocked:
// a label left without a pick is drawn as unknown, and can be picked later in the Atoms list.
import { useId, useState } from "react";
import { Button } from "@/app/react/ui/button";
import { type LabelsPrompt } from "@/app/tab/read-input";
import { ElementCombobox } from "./element-combobox";
import { HomeCard } from "./home-card";

// A label's atom count as the card shows it: locale-grouped digits, and "atom" for one.
const atomsText = (count: number): string => `${count.toLocaleString()} ${count === 1 ? "atom" : "atoms"}`;

export function LabelsForm({ prompt }: { prompt: LabelsPrompt }) {
  const [picks, setPicks] = useState<Record<string, string>>({});
  const formId = useId();
  return (
    <HomeCard
      testId="labels"
      title="Some atoms have no element"
      description="Pick one for each, or open and pick later."
      footer={
        <>
          <Button
            type="button"
            variant="outline"
            className="shadow-none"
            data-testid="labels-cancel"
            onClick={() => prompt.cancel()}
          >
            Cancel
          </Button>
          <Button type="submit" form={formId} data-testid="labels-open">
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
          prompt.apply(picks);
        }}
      >
        <ul className="grid gap-2">
          {prompt.labels.map(({ label, count }) => (
            <li key={label} className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <span className="font-medium">{label}</span>
                <span className="text-sm text-muted-foreground">{` · ${atomsText(count)}`}</span>
              </div>
              <ElementCombobox
                value={picks[label]}
                label={`Element of ${label}`}
                testId={`labels-pick-${label}`}
                onChange={(element) => setPicks({ ...picks, [label]: element })}
              />
            </li>
          ))}
        </ul>
      </form>
    </HomeCard>
  );
}
