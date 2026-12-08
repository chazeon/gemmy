// The type map form: the home card's prompt for a LAMMPS file whose types have no element (app/tab/read-input.ts). One text
// box takes the elements in type order (app/react/type-list.ts); a chip under it shows what each unresolved type reads as, and
// the problems line says why Apply is off. The saved maps are a menu (type-saved-menu.tsx), and a presets file is
// imported under the box. The box starts from the prompt's draft (a failed apply keeps what was typed), else from the
// first saved map that matches the file. A new prompt is a new form (home.tsx gives each one its own key).

import { CopyIcon } from "lucide-react";
import { type ChangeEvent, type FormEvent, type RefObject, useEffect, useId, useRef, useState } from "react";
import { configText, listText, parseTypeList, type TypeListProblem } from "@/app/react/type-list";
import { Badge } from "@/app/react/ui/badge";
import { Button } from "@/app/react/ui/button";
import { Input } from "@/app/react/ui/input";
import { Label } from "@/app/react/ui/label";
import { type TypePrompt } from "@/app/tab/read-input";
import { importPresetsFile, presetList } from "@/app/tab/type-preset-store";
import { errorText } from "@/core/errors";
import { type TypeMap } from "@/core/model/trajectory";
import { restrictMap } from "@/read/structure/types";
import { HomeCard } from "./home-card";
import { SavedMenu } from "./type-saved-menu";
import { useSignal } from "./use-signal";

// A type's atom count as the prompt's clue: locale-grouped digits, and "atom" for one.
const atomsText = (count: number): string => `${count.toLocaleString()} ${count === 1 ? "atom" : "atoms"}`;

// The elements the placeholder names, in type order: the first ones the file's count takes.
const EXAMPLES = ["Fe", "O", "H", "C", "N"];
const placeholderFor = (count: number): string => {
  const names = EXAMPLES.slice(0, count).join(", ");
  return count > EXAMPLES.length ? `${names}, …` : names;
};

// The message of a problem. The count line is muted; the others say what is wrong with the text.
function problemText(problem: TypeListProblem): string {
  switch (problem.kind) {
    case "syntax":
      return `${problem.text} is not a type and name, such as 1: Fe`;
    case "type":
      return `The file has no type ${problem.type} to name`;
    case "repeat":
      return `Type ${problem.type} is named twice`;
    case "name":
      return `${problem.name} is not an element`;
    case "count":
      return `${problem.types} types, ${problem.named} named`;
  }
}

// Focus moves to the box when the form is drawn, and back to what had it when the form goes.
function useFocusBox(box: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    const returnTo = document.activeElement;
    box.current?.focus();
    return () => {
      if (returnTo instanceof HTMLElement && returnTo.isConnected) returnTo.focus();
    };
  }, [box]);
}

// The box's first text: the draft, else the first saved map that matches the file (prompt.suggested), else empty.
function initialText(prompt: TypePrompt): string {
  const map: TypeMap = prompt.draft ?? prompt.suggested[0]?.types ?? {};
  return listText(restrictMap(map, prompt.unresolved), prompt.unresolved);
}

export function TypeMapForm({ prompt }: { prompt: TypePrompt }) {
  const presets = useSignal(presetList);
  const [text, setText] = useState(() => initialText(prompt));
  const [problem, setProblem] = useState<string | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const importer = useRef<HTMLInputElement>(null);
  const problemId = useId();
  const formId = useId();
  useFocusBox(box);
  const { map, problems } = parseTypeList(text, prompt.unresolved);
  const ready = problems.length === 0;
  const named = Object.keys(map).length > 0;

  const apply = (event: FormEvent) => {
    event.preventDefault();
    if (!ready) return;
    prompt.apply(map);
  };
  const use = (preset: { types: TypeMap }) =>
    setText(listText(restrictMap(preset.types, prompt.unresolved), prompt.unresolved));
  const copy = (value: string) => void navigator.clipboard.writeText(value);
  const importFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    try {
      await importPresetsFile(file);
      setProblem(null);
    } catch (error) {
      setProblem(errorText(error));
    }
  };

  return (
    <HomeCard
      testId="type-map"
      title="Name the LAMMPS types"
      description={`${prompt.fileName} numbers its atom types. Give each one an element, such as Fe or Fe1.`}
      footer={
        // The card has no Cancel (the file row's Change does that), so Apply sits at the right end of the band.
        <Button
          type="submit"
          form={formId}
          className="ml-auto"
          data-testid="type-apply"
          disabled={!ready}
          aria-describedby={ready ? undefined : problemId}
        >
          Apply
        </Button>
      }
    >
      <form id={formId} className="grid gap-4" onSubmit={apply}>
        <div className="grid gap-2">
          <div className="flex items-center justify-between gap-2">
            <Label htmlFor="type-list">Elements, in type order</Label>
            {presets.length > 0 && <SavedMenu presets={presets} onUse={use} />}
          </div>
          <div className="flex gap-2">
            <Input
              id="type-list"
              ref={box}
              data-testid="type-list"
              value={text}
              placeholder={placeholderFor(prompt.unresolved.length)}
              autoComplete="off"
              aria-describedby={ready ? undefined : problemId}
              onChange={(event) => setText(event.target.value)}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label="Copy the list"
              disabled={!named}
              onClick={() => copy(listText(map, prompt.unresolved))}
            >
              <CopyIcon />
            </Button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {prompt.unresolved.map((type) => {
              const name = map[type];
              const bad = problems.some((item) => item.kind === "name" && item.type === type);
              return (
                <Badge key={type} variant={bad ? "destructive" : name === undefined ? "outline" : "secondary"}>
                  {name === undefined ? `${type}` : `${type} ${name}`}
                  <span className="opacity-75">{` · ${atomsText(prompt.counts[type])}`}</span>
                </Badge>
              );
            })}
          </div>
          {prompt.framed && <p className="text-sm text-muted-foreground">Atom counts in the frame shown.</p>}
          {!ready && (
            <div id={problemId} className="grid gap-1">
              {problems.map((item) => (
                <p
                  key={problemText(item)}
                  className={item.kind === "count" ? "text-sm text-muted-foreground" : "text-sm text-destructive"}
                >
                  {problemText(item)}
                </p>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={() => importer.current?.click()}>
            Import file…
          </Button>
          <input ref={importer} type="file" accept=".json,application/json" hidden onChange={importFile} />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!named}
            onClick={() => copy(configText(map, prompt.unresolved))}
          >
            Copy as config
          </Button>
        </div>
        {problem !== null && (
          <p role="alert" className="text-sm break-words whitespace-pre-wrap text-destructive">
            {problem}
          </p>
        )}
        {prompt.error !== undefined && (
          <p role="alert" className="text-sm break-words whitespace-pre-wrap text-destructive">
            {prompt.error}
          </p>
        )}
      </form>
    </HomeCard>
  );
}
