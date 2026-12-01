// The start screen (the home tab): the Open card centered over the stage, and the examples gallery of a hosted site below
// the first screen, where a scroll reveals it. The state and the actions are in ui/home.ts; this draws them. The screen is
// the first item of the overlay's grid (#home in style.css spans the whole window), so the islands drawn after it keep
// their own clicks.
import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { FileBox, FileUp, SquareArrowUpRightExit } from "lucide-react";
import { compilerAvailable } from "../scene/compiler";
import { type Example, type Gallery, thumbnailAddressOf } from "../scene/examples";
import {
  type CardState,
  addressShown,
  card,
  gallery,
  openAddress,
  openExample,
  openFile,
  openServed,
  takeFocusRequest,
} from "../ui/home";
import { allowOpen } from "../ui/open-files";
import { HomeCard } from "./home-card";
import { ICON } from "./icons";
import { FormatForm } from "./format-form";
import { LabelsForm } from "./labels-form";
import { TypeMapForm } from "./type-map-form";
import { useSignal } from "./use-signal";

// The Open card's words: a viewer that can compile a structure says so, one that only shows scenes says that. The
// compiling card lists the formats in groups (a label and the formats it takes); a new format is one line in its group.
const OPEN_COPY = {
  compiles: {
    title: "Open a structure",
    description: "Choose a file or drop it anywhere; add a gemmy config if you have one.",
    dropHint: "or drop files anywhere on the page",
    groups: [
      { label: "Structures", formats: "POSCAR · CIF · extxyz · LAMMPS data · PDB · GRO · TPR" },
      {
        label: "Trajectories",
        formats: "XDATCAR · extxyz · LAMMPS dump · PDB, GRO (many frames) · DCD, XTC, TRR (with their structure)",
      },
      { label: "Scenes", formats: "gemmy scene.json" },
    ],
  },
  viewOnly: {
    title: "Open a scene",
    description: "A gemmy scene.json, from your computer or the web.",
    dropHint: "or drop it anywhere on the page",
  },
} as const;

// Each type map or format prompt is a new form, so its labels never carry over from another prompt. The form's key is the
// prompt's number in the order the prompts were first drawn (a retry of a failed apply is a new prompt object, and its draft
// restores what was typed).
const promptNumbers = new WeakMap<object, number>();
let promptCount = 0;
function formKeyOf(prompt: object): number {
  let key = promptNumbers.get(prompt);
  if (key === undefined) {
    promptCount += 1;
    key = promptCount;
    promptNumbers.set(prompt, key);
  }
  return key;
}

// The fade at the window's bottom edge: its opacity follows the distance still to scroll, so it is full while more of the
// page is below and goes at the end. Set on the scroll, not in React state, so a scroll does not draw the screen again.
const FADE_PX = 64;
// The hook makes the refs the screen draws with: the scrolling window, the content it measures and the fade itself.
function useBottomFade() {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const shade = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = scroller.current;
    const fade = shade.current;
    const body = content.current;
    if (!element || !fade || !body) return;
    const update = () => {
      const below = element.scrollHeight - element.scrollTop - element.clientHeight;
      fade.style.opacity = String(Math.min(1, Math.max(0, below / FADE_PX)));
    };
    update();
    element.addEventListener("scroll", update, { passive: true });
    const resized = new ResizeObserver(update);
    resized.observe(element);
    resized.observe(body);
    return () => {
      element.removeEventListener("scroll", update);
      resized.disconnect();
    };
  }, []);
  return { scroller, content, shade };
}

export function Home() {
  const state = useSignal(card);
  if (!state.shown) return null;
  return <HomeScreen state={state} />;
}

function HomeScreen({ state }: { state: CardState }) {
  const found = useSignal(gallery);
  const { scroller, content, shade } = useBottomFade();
  return (
    <div id="home" ref={scroller} data-testid="home" className="hit">
      <div ref={content}>
        <div className="home-first">
          <div className="home-card grid w-full max-w-[420px] justify-items-stretch gap-6">
            <OpenCard state={state} />
            {state.typePrompt !== null && <TypeMapForm key={formKeyOf(state.typePrompt)} prompt={state.typePrompt} />}
            {state.formatPrompt !== null && (
              <FormatForm key={formKeyOf(state.formatPrompt)} prompt={state.formatPrompt} />
            )}
            {state.labelsPrompt !== null && (
              <LabelsForm key={formKeyOf(state.labelsPrompt)} prompt={state.labelsPrompt} />
            )}
          </div>
          {state.served !== null && (
            <Button variant="secondary" className="home-served" onClick={openServed}>
              Served by gemmy serve: {state.served}
            </Button>
          )}
        </div>
        {found && <ExamplesGallery found={found} />}
      </div>
      <div ref={shade} className="home-fade" aria-hidden="true" />
    </div>
  );
}

// The Open card: a file to choose or drop, or one address box for a scene URL or a gist, with the status and the error
// of the last try. New tab asks for the address box; the request is taken once, after the card is drawn. On a page that
// compiles, the card also takes a structure (with its config).
function OpenCard({ state }: { state: CardState }) {
  const address = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // The address box, or on a page without one (a gemmy serve page) the start screen's first action.
    if (takeFocusRequest())
      (address.current ?? document.querySelector<HTMLElement>("#home button, #home a[href], #home input"))?.focus();
  });
  const copy = OPEN_COPY[compilerAvailable() ? "compiles" : "viewOnly"];
  // The file button and the address box are the page's open-other-files and its address (ui/open-files.ts, ui/home.ts).
  const files = useSignal(allowOpen);
  const addressBox = useSignal(addressShown);
  // A file waiting for its format, its type map or the elements of its labels folds the card into its file row (the card that asks follows it).
  if (state.formatPrompt !== null)
    return <FileRow file={{ ...state.formatPrompt, format: UNKNOWN_FORMAT }} onChange={state.formatPrompt.cancel} />;
  if (state.typePrompt !== null) return <FileRow file={state.typePrompt} onChange={state.typePrompt.cancel} />;
  if (state.labelsPrompt !== null) return <FileRow file={state.labelsPrompt} onChange={state.labelsPrompt.cancel} />;
  return (
    <HomeCard title={copy.title} description={copy.description}>
      {"groups" in copy && <FormatGroups groups={copy.groups} />}
      {files && (
        <Button
          variant="outline"
          onClick={openFile}
          className="h-auto w-full flex-col gap-1 border-dashed py-5 shadow-none"
        >
          <FileUp {...ICON} className="mb-1" />
          <span>Choose a file…</span>
          <span className="font-normal text-muted-foreground">{copy.dropHint}</span>
        </Button>
      )}
      {files && addressBox && (
        <div className="flex items-center gap-3 text-sm text-muted-foreground">
          <Separator className="flex-1" />
          or
          <Separator className="flex-1" />
        </div>
      )}
      {addressBox && (
        <form
          className="flex w-full gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            openAddress(address.current?.value ?? "");
          }}
        >
          <Input
            ref={address}
            id="scene-address"
            type="text"
            inputMode="url"
            autoComplete="off"
            aria-label="Scene URL, or gist address or id"
            placeholder="Paste a scene URL or gist"
          />
          <Button type="submit">Open</Button>
        </form>
      )}
      {state.status !== "" && (
        <p role="status" className="text-sm text-muted-foreground">
          {state.status}
        </p>
      )}
      {state.error !== null && (
        <p role="alert" className="font-mono text-sm break-words whitespace-pre-wrap text-destructive">
          {state.error}
        </p>
      )}
    </HomeCard>
  );
}

// The format groups under the Open card's description: a label column and the formats each kind takes, small and muted.
function FormatGroups({ groups }: { groups: readonly { label: string; formats: string }[] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {groups.map((group) => (
        <div key={group.label} className="contents">
          <dt className="text-right font-medium">{group.label}</dt>
          <dd>{group.formats}</dd>
        </div>
      ))}
    </dl>
  );
}

// What the file row shows of a file: its name, and its format and size on the line under it, as an attachment row does
// ("LAMMPS dump · 1 KB").
interface ReceivedFile {
  fileName: string;
  size?: number;
  format?: string;
}
// The row's format while the format card asks for it.
const UNKNOWN_FORMAT = "Format unknown";

// The file row: the file a structure waits on, its name, format and size, and Change, which goes back to the full card
// as the asking card's Cancel does.
function FileRow({ file, onChange }: { file: ReceivedFile; onChange: () => void }) {
  const details = [file.format, file.size === undefined ? undefined : sizeText(file.size)].filter(
    (part): part is string => part !== undefined,
  );
  return (
    <Card className="w-full" data-testid="file-row">
      <CardContent className="flex items-center gap-3">
        <FileBox {...ICON} className="shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{file.fileName}</p>
          {details.length > 0 && <p className="text-xs text-muted-foreground">{details.join(" · ")}</p>}
        </div>
        <Button variant="ghost" size="sm" aria-label="Choose another file" onClick={onChange}>
          Change
        </Button>
      </CardContent>
    </Card>
  );
}

// A file's size as the row shows it: KB, or MB from a megabyte.
function sizeText(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// The gallery: a card per example, with its picture (a site build's thumbnail, see examples.json). Its columns follow the
// window's width (CSS: .examples), and its top shows at the first screen's bottom edge (CSS: .home-gallery).
function ExamplesGallery({ found }: { found: Gallery }) {
  return (
    <section className="home-gallery" aria-labelledby="examples-title">
      <h2 id="examples-title" className="text-[15px] font-semibold">
        Examples
      </h2>
      <ul id="examples-grid" className="examples">
        {found.examples.map((example) => (
          <ExampleCard key={example.name} found={found} example={example} />
        ))}
      </ul>
    </section>
  );
}

// A card: the picture fills it, and the title stays steady at the bottom left in a soft halo of the card's background.
// On hover or focus a cover comes up under the title, and the description and the open icon show beside it. A touch
// screen has no hover, so it shows the title alone (style.css hides the description there).
function ExampleCard({ found, example }: { found: Gallery; example: Example }) {
  return (
    <li className="flex min-w-0">
      <button
        type="button"
        className="example outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        data-example={example.name}
        onClick={() => openExample(found, example)}
      >
        <span className="thumb">
          <img src={thumbnailAddressOf(found, example)} alt="" loading="lazy" />
        </span>
        <span className="cover" aria-hidden="true" />
        <span className="caption">
          <span className="description">{example.description}</span>
          <span className="title-row">
            <strong className="title">{example.title}</strong>
            <SquareArrowUpRightExit className="go" {...ICON} aria-hidden="true" />
          </span>
        </span>
      </button>
    </li>
  );
}
