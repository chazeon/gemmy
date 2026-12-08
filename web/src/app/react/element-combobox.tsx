// A searchable element picker, the shadcn Combobox pattern: a Popover holding a search box and the list it filters. (shadcn's
// Command is cmdk, which this repo does not carry, so the list is plain options.) Typing filters by symbol or name ("zn" and
// "zinc" both find Zn); Enter takes the first match, a click takes the one pressed. An element with no pick shows "?".
import { Check, ChevronsUpDown } from "lucide-react";
import { useState } from "react";
import { Button } from "@/app/react/ui/button";
import { Input } from "@/app/react/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/app/react/ui/popover";
import { cn } from "@/core/lib/utils";
import { CHEMICAL_SYMBOLS, DUMMY_ELEMENT, ELEMENT_NAMES } from "@/core/model/elements";

// The elements a label can be given: every one but the dummy.
const PICKABLE = CHEMICAL_SYMBOLS.filter((symbol) => symbol !== DUMMY_ELEMENT);

// The elements whose symbol starts with the search, or whose name contains it, in atomic-number order.
function matching(search: string): string[] {
  const text = search.trim().toLowerCase();
  return PICKABLE.filter(
    (symbol) => symbol.toLowerCase().startsWith(text) || ELEMENT_NAMES[symbol].toLowerCase().includes(text),
  );
}

export function ElementCombobox({
  value,
  label,
  testId,
  onChange,
}: {
  value: string | undefined;
  label: string;
  testId: string;
  onChange(element: string): void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const found = matching(search);
  const pick = (element: string) => {
    onChange(element);
    setOpen(false);
  };
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setSearch("");
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          aria-label={label}
          data-testid={testId}
          className="w-24 justify-between font-normal"
        >
          {value ?? "?"}
          <ChevronsUpDown className="opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 p-2">
        <Input
          autoFocus
          autoComplete="off"
          placeholder="Search elements…"
          aria-label="Search elements"
          data-testid="element-search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && found.length > 0) {
              event.preventDefault();
              pick(found[0]);
            }
          }}
        />
        <div role="listbox" aria-label="Elements" className="mt-2 max-h-56 overflow-y-auto">
          {found.length === 0 && <p className="px-2 py-1.5 text-sm text-muted-foreground">No element found.</p>}
          {found.map((symbol) => (
            <button
              key={symbol}
              type="button"
              role="option"
              aria-selected={symbol === value}
              data-symbol={symbol}
              className={cn(
                "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent",
              )}
              onClick={() => pick(symbol)}
            >
              <span className="w-7 font-medium">{symbol}</span>
              <span className="flex-1 text-muted-foreground">{ELEMENT_NAMES[symbol]}</span>
              {symbol === value && <Check className="size-4" />}
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}
