# The viewer's UI rules

What the page shows, where it sits, and how it behaves. Every UI change follows this file, and a change of rule edits it first. The owner's decisions are written as rules. "Why" lines say what a rule is protecting.

## Principles
- **Library first.** Use stock shadcn/ui (Radix) components on Tailwind v4 for the overlay, Tweakpane for the style dock, and Lucide for icons. Theme them with variables. Restyle only where a rule below says so; no hand-built widgets.
- **Defaults unless a rule says otherwise.** A control takes its component's default size, padding and radius. The exceptions are listed here, each with its reason.
- **Neutral palette.** The page's colors are shadcn's neutral palette, softened a step (a gray page, brighter islands, a darker dock in light and a lighter one in dark), light and dark, as tokens on `:root` in web/style.css (the sidebar's among them). Change a color there, never in a component.
- **Islands.** Every floating group of controls is an `.island`: the same background, radius, shadow and inner padding. Islands sit `--gap` apart, inside the page inset.
- **One center line per row.** Controls on one row share a height (36 px, h-9) and a center line. The browser layout test checks this.
- **One focus style.** A focused control shows shadcn's ring: 3 px, the accent at half (`focus-visible:ring-[3px] focus-visible:ring-ring/50`), with no outline. Stock Buttons have it. A hand-made focusable (a gallery card, a Tweakpane button or input) gets the same ring, with `outline-none`. The page has no global outline rule.
- **Measure, don't guess.** A layout change is checked against the real DOM (getBoundingClientRect) at 1280×800 and 393×852, and the numbers are reported.
- **One popup at a time.** Opening a menu, dropdown or popover closes any other.

## Accent
- **The blue (`--accent`) marks only what must be found first.** A button, link or fill is neutral: shadcn's primary (`--primary`, near-black in light, near-white in dark), as YouTube's red is kept for the one thing that matters. Why: a page of blue buttons has no most-important thing.
- **Blue stays for:** the keyboard focus ring (`ring-ring/50`, and the same in the style dock), which is accessibility; the dock's flash on the style row of the object you picked (`.dock-flash`), which says "this is the one you picked" (the 3D selection itself is a glow in the object's own color, not blue). The flash fires only on a pick (a click that hits an object, a second click on the same object included), never on playback or a live refresh; and the drop outline on the stage while a file is dragged over it (`body.dragging #stage`), the one place a file goes.
- **Neutral:** every `bg-primary` button (Open, Export, Apply, Choose), link text, the slider's thumb border and played range, and the play head's color. Menu and select highlights and the reset dot are already neutral (`--hover`, muted).

## Layers
The z-order is one table of tokens on `:root` (web/style.css). Anything new picks one of these, never a number of its own:

| Token | Value | What |
| --- | --- | --- |
| `--z-home` | 0 | the start screen (`#home`), under the islands |
| `--z-stage` | 1 | the axis triad, over the stage (inside `main`) |
| `--z-island` | 1 | the islands, the toolbar column and the phone's corner island |
| `--z-layer` | 2 | the island layer (`#ui`), over the stage |
| `--z-float` | 2 | the details card and the phone sheets, the edge tab and the scroll chevrons |

The Radix popovers (the menus, the help) take `z-50` from their components, above all of these.

The start screen is a page state, not a view: `html[data-scene="none"]` (set by ui/home.ts, read by the CSS and the `no-scene:hidden` variant). With no scene the toolbar, the lens row, the corner buttons, the details card, the dock, the edge tab and Export are hidden; `html[data-scene="shown"]` is a scene.

The stage goes too: its structure and the axis triad (the arrows and the a, b, c letters) are absent on the start screen from the first paint, and on a New tab, with no fade. The stage is `main`, hidden with `visibility` (style.css), at once. The reason is the reveal: the page fades the overlay and the stage in together, and the start screen's background is translucent during that fade, so an unhidden triad shows through it for a moment and then disappears.

What takes the pointer in the layer, all of it by one rule: the islands, the elements with the `.hit` class (the start screen, the
message line, the edge tab) and the two sheets (`#info`, `#inspector`). The layer and the stage behind it take none, so a drag on
the bare page reaches the stage.

## Top bar (left to right)
There is no main menu. Its jobs live where they belong: New tab is the file island's (+), Choose a file… is on the start screen (and dropping a file works anywhere), and Copy link is in the Export menu.

1. **File island**: which file you are looking at, and a way to switch.

   You see the current file's name on a button: a `FileBox` icon, the name, and a small ⌄. Click it and a list of your open files drops down. The one you are on has a check, and each file you may close has an × at the end of its row. Pick a name to go to that file. Close the one you are on, and you land on its neighbor, the one to its right, or else to its left. The list holds files only, with no icons on its rows, so it reads as a plain list of names. With the list open, the arrow keys move along its rows, and Delete or Backspace on a row closes that file as its × does; the focus then goes to the file button.

   To open something else, there is a narrow (+) after a thin separator. It takes you to the start screen, where you pick an example from the gallery, choose a file, or drop one. While you are there, the file button reads New tab with the `FilePlusCorner` icon. The list still shows only your files, none of them checked, since you are not on any of them.

   The New tab is a place you pass through, not a tab you keep:
   - pick something there, and it becomes that file;
   - go back to a file from the list instead, and the New tab quietly closes;
   - there is never more than one, so the (+) hides while you are on it and comes back once you have left;
   - only when nothing else is open (the front page before you choose, or after you close your last file) does the New tab stay.

   With opening turned off and a single file, there is nothing to switch to or add. The island then just shows the file's icon and name, in the same box and height as the button would have, with no ⌄ and no (+).

   With nothing to list (the New tab alone, and no page links), there is no dropdown: the island shows the New tab's icon and name as text, with no ⌄, and the dropdown comes back as soon as a file or a link exists.

   How it looks:
   - every island in the row has the same height and center line;
   - the (+) is a slim pill (about 20×36, a 14 px Plus);
   - the separator sits midway between the ⌄ and the +, and the + has as much space to its right, to the island's edge, as to its left, from the separator (measured to the icons' visible edges);
   - the separator is the toolbar's divider.
   - the file button's right padding is at most half its default, so the ⌄ sits close to the button's edge.
2. **Toolbar island** (center): view and camera buttons in groups, with the island's own separators between groups. When it is too narrow and its row scrolls, a chevron appears on each edge that has more, for a mouse only, and only while the toolbar is shown.
3. **Export island** (right): the theme button and Export, in one `.island` like the others. Both are stock shadcn buttons at their default sizes (36 px): the theme button a ghost `size="icon"`, Export the default button with its label. The island's 4 px padding makes it the top bar's 44 px height and center line. The Export menu starts with Copy link, then a separator, then the exports, and opens aligned to its button.

## Message line
- Every page message is attached under the toolbar island: the live follow note, live compile and Blender errors, Blender progress, and timed notes such as Undo prompts. There are no separate cards, banners or toasts.
- Shape: the island's width, joined to it, with no gap. The island's bottom corners and the line's top corners are square, with one hairline between. At least 30 px tall: the title on one line, cut off with an ellipsis (the full title is in the element's title attribute), and the detail, when there is one, under it.
- **Two levels (owner, 2026-11-30).** A message has a **title** and, when there is more to say, a **detail**. The data is `note({ title, detail?, kind, action? })`. There is no rich text: both fields are plain text, and the message line draws them in a fixed style. The detail often comes from file contents, the readers, the compiler or chemfiles, so it is never parsed as markup.

  ```
  ┌──────────────────────────────────────────────────────────────┐
  │ ⚠  Could not load cobrotoxin.pdb                        ✕    │   title: normal weight, the kind's icon
  │    atom count '2' needs more coordinate lines                │   detail: muted, smaller, at most 2 lines
  │    More                                                      │   only when the detail is longer than 2 lines
  └──────────────────────────────────────────────────────────────┘
  ```

  - **Title:** says what happened, short, with no reason in it: "Could not load cobrotoxin.pdb", "The change was not applied", "Saved view.svg". Marked `data-part="title"`.
  - **Detail:** the reason or the specifics. Muted and smaller, at most two lines; when it is longer, "More" opens the rest in place. Marked `data-part="detail"`. A detail given as a list is one line per entry.
  - **Several notes from one load:** the title is "Loaded with N notes", and the detail is a list, one note per line, never one joined sentence (`countedNotes` in `ui/message.ts`).
  - **One-level messages** ("Saved view.png (1600 × 1000).", "Copied POSCAR.") have a title only.
  - **Unchanged:** kinds (info, warning, error), timing (info fades; warnings and errors stay until dismissed), the action button (e.g. Undo) and the one-popup rule.
  - **Tests** read the title and the detail separately (`[data-part="title"]`, `[data-part="detail"]`).

  Why: two levels came up everywhere (what happened, then why), and load warnings were glued into one run-on sentence. A fixed two-part style keeps every message alike. It needs no escaping of untrusted text, and it lets tests check the title separately from the reason.
- Kind: info, warning or error. GitHub Primer flash style:
  - a tinted background (the kind at about 10%);
  - the hairline in the kind's stronger tone;
  - a Lucide sign in the kind's color (Info, TriangleAlert, CircleAlert);
  - the text in the normal foreground;
  - the action (Undo) a small text button in the kind's color at the right end.
  Colors are tokens on `:root`, with dark-mode values. Text meets WCAG AA.
- A read's notes show as a warning on load. A structure with partly occupied sites (R12) shows one warning on the message
  line when it loads, worded by `partialNote` (web/src/structure/partial.ts); `gemmy compile` warns with the same text
  (`partial_note` in readers/record.py). It is a timed note like the load's other warnings, so it shows once per load.
- With several messages live, the line shows the most important: error, then warning, then info. A timed note wins a tie. API: `note({title, detail?, kind, action, ms})` for timed notes; `setStanding(name, {title, detail?, kind} | null)` for messages that stay until their owner clears them.

## Right side: the dock and its tab (wide screens, 641 px and up)
- **Dock**: the stock shadcn Sidebar (`components/ui/sidebar.tsx`, default variant), flush at the window's right edge, full height, in the sidebar tokens of the neutral palette. Dock colors (style.css): the dock's frame and the island neutrals it uses (`--hover`, `--rule`) are the islands' values moved by one number in lightness, `--dock-shift` (light -0.035, dark +0.02, the sidebar against the bar), so a control in the dock keeps the contrast it has on an island, and changing `--bar` or the shift moves the whole dock together. The dock has no neutrals of its own: every one is the islands' color for the same shadcn role, moved by the shift (a button is secondary, a hovered row is accent, a line is border, and a field is shadcn's SidebarInput: a window of the page's background in light, input/30 in dark, with a 1px input edge, which Tweakpane's fields get drawn inside them; the window keeps its island colors, so it is not shifted). Never a color written per control. It has no title and no close button. It is for detailed style editing only, and it scrolls up and down, never sideways (the content is `overflow-x-hidden`). Sections, in order:
  1. View, its rows first, then two folders (owner, 2026-11-30). The rows: Outlines (the outlines' checkbox, then a plain number box for the width, 0.25 to 3 in steps of 0.05, default 1 (the automatic width), clamped to that range; while the checkbox is off the number is dimmed and disabled, keeping its value; shown for every file). Then Axes, a checkbox that shows or hides the a b c triad on the page and in the PNG and SVG exports (an export has the triad exactly when the page shows it). Axes, like the rest of View, is not remembered: a page load starts with it on. Then the **Visible boxes** folder, collapsed by default, holding two plain checkbox rows, **Unit cell** and **Display box**, each on its own row with its full words, which show or hide the unit cell and the display box (neither is remembered).
     **Visible objects** is a Tweakpane folder after the Visible boxes folder, collapsed by default, holding three plain checkbox rows, Atoms, Bonds and Shapes, each writing its own signal (showAtoms, showBonds, showShapes). Bonds off hides every bond on the page (the displacement arrows are not bonds and stay on); Shapes off every polyhedron and cluster shape. Both are on show or hidden for the page and the PNG and SVG exports alike (an export has them exactly when the page does), and a hidden object cannot be picked. None is remembered: a page load starts with all three on. The row eyes in the Atoms, Bonds and Shapes sections are unchanged and independent: the Show ticks hide the whole layer, and ticking them back restores what the eyes show. The folder starts collapsed; its open or shut state is kept as other folders' is.
     **Summary.** Each folder's header shows its summary at the right, condensed (the adapter's `summary`, drawn by `data-summary`), and follows the ticks live, open or shut. Visible boxes reads "Unit cell · Display box" when both are on, the one that is on, or "None". Visible objects reads the shown items joined by " · " in their order ("Atoms · Bonds · Shapes" when all are on, "Atoms · Shapes" with Bonds off), or "None". The header's layout (style.css, `.tp-fldv_b[data-summary]`) gives the title its natural width (it truncates only when it alone is wider than the header), then an 8 px gap, then the summary, which fills the rest and is right-aligned; the summary truncates with an ellipsis only when the rest is too short. The summary is in the condensed face. Measured at 1280×800 with the dock open, light and dark, both folders' full summaries fit with no ellipsis, and the title is not cut.
  2. Cell, Atoms, Bonds and Shapes, for a structure (a file compiled in the page), not for a ready-made scene. Motion follows Shapes, and only while a trajectory is on show (more than one frame; see Motion section below).
  On the New tab there is no file, so the dock and its edge tab are hidden.
  There is no Selection section; the details card shows the selection.
- **Push**: with the dock open on a wide screen (with a scene), the island layer ends at the dock's left edge (`right: var(--dock-width)`), and the stage keeps its full size and moves left by half the dock's width (a transform: no resize, no refit, no change of zoom, picking maps through the canvas's rect), which keeps the structure centered in the part the dock leaves. Both slide with the dock over `--slide-duration` (200 ms, linear). The live triad is laid out with an inset of that half width, so it stays in view; exports have none and keep the full canvas. Nothing slides on load: `--slide-duration` is 0 until the first paint is done.
- **Shortcut and rail**: the dock has no keyboard shortcut and no hover rail. The edge tab is its one toggle.
- **Section header**: the chevron hangs 9 px outside the section's text edge, and the title sits exactly in line with the row labels below it. The "+" (add) follows the title, small and muted. The count sits alone at the right edge, so counts line up in one column.
- **Edge tab** (`#inspector-tab`, labeled and tipped "Customize"): opens and shuts the dock. It has no keyboard shortcut.
  - Shut, it is a horizontal tab, `[<][sliders]`, level with the Export island (the islands' height, 44 px), with the islands' radius on the left, square on the edge side, and the islands' shadow. The icons are 16 px with a 6 px gap and 6 px padding.
  - At rest it peeks 4 px past the page's edge. On hover or keyboard focus it slides out whole (over 200 ms; with reduced motion, at once), and its "Customize" tip shows. On touch (`hover: none`) it is always whole.
  - The dock's state is one attribute, `html[data-dock="open|shut"]`, which the CSS and the browser driver read (`waitForDock`). Everything that slides with the dock uses `--slide-duration` (0 until `data-ready`, 200 ms after, 0 for reduced motion), linear.
  - A tooltip takes no pointer events and shuts when the pointer leaves its trigger: the edge tab's tip lies over the Export island and must not swallow a press on Export.
  - Its hit area includes the part at the screen's edge.
  - Open, it is a slim chevron-only tab (`[>]`, 18 px wide) flush at the dock's left edge, at the same height and shadow. The Export island keeps a margin for it.
  - On the New tab it is hidden, with the dock.
  - A phone has no edge tab: its customize button opens the dock.
- **Clicking an object** does two things at once: it opens the details card (see below), and, if the dock is open, it opens and highlights the style folder that draws it, found by label. On a phone only one sheet is open at a time, so there a pick shows the details card and the dock sheet closes.
- **Style rows** use stock Tweakpane, themed only by its variables, keeping the library's edges and folder rail. Every color row takes transparency: its picker has an alpha slider, and its hex is 8-digit (`#rrggbbaa`) at any alpha. Why: the format follows what the color styles, not its current value, so a solid shape can be made transparent.
- **Popups are opaque.** The pane is transparent, so the dock shows through it, but a Tweakpane popup (`.tp-popv`, the color picker) is a surface of its own: the dock's sidebar color, the panel radius and a shadow, never see-through. Why: a picker over the Cell rows or a shape folder must not show the rows behind it.
- **Rows before folders.** A section may mix rows and folders. A single setting is a row (Periodic is a row of ticks), not a folder with one field. A folder holds two or more fields (the display box's From, To and Reset). Rows come before folders in a section.
- **Cell order**: Periodic, then the Display box folder (the window; see "Style panel: the window model"). **Periodic** is one row with a letter and a tick box per axis, `a [✓]  b [✓]  c [✓]`: the letter then the box, right-aligned in a column on the same three-column grid as the display box's From and To boxes (the `checks` node, drawn by field-checks.ts); each tick keeps its own commit.
- **Periodic shows the resolved axes**: a config that leaves `cells.periodic` out shows the flags its structure file's pbc gives (reader contract R25), not unticked boxes. Ticking or unticking an axis writes all three flags into the config, so the file's pbc no longer decides that config's cell.
- **Changed values.** A value that differs from its default in scope shows a reset dot: a neutral (muted gray, not the accent) dot of about 6 px hanging in the row's left gutter, centered on the row. It is absolutely positioned, so it takes no room and no label moves. Its hit area is about 16 px, with the title and aria-label "Reset to default". A press restores the default as one undoable commit, through the same path an edit takes (field-reset.ts). Scope: atom color and radius (label and element), every rule's color (the dot removes it, so the rule follows the scheme), the automatic rules' numeric and size fields, the outline width (1). Not user-added rules, visibility, text or toggles. Fields keep their stock size and widths; nothing reserves room for the dot.
- **Cluster folders** (Shapes): a ring or a molecule is one folder, titled by its atoms and member counts: "C, N 5–6-ring"
  for a ring of sizes 5 to 6, "C, H 4+-molecule" for a molecule with no upper limit (the kind word is the config's). Its rows are
  Kind, Atoms, Size, Window and Color. **Size** is a range: two whole-number boxes with an en dash between them (`[ 5 ] – [ 6 ]`),
  the lower then the upper (min_size, max_size), from 3 up. The boxes are the Window row's number fields and the row fills the
  value column, from its left edge to its right edge. An empty upper box is no limit, a molecule's only. A reversed pair or a
  ring with no limit is refused with the config's message, and nothing changes. The Size of an automatic ring has a reset dot,
  back to what detection chose. Editing a size ends the rule's automatic status, as any edit does.
- **Motion section** (a trajectory only): its header says Motion, and it is the last section of a structure tab, after Shapes. It is shown while the file is known to be a trajectory (its read has started, the player bar's loading state included), and is gone for a single frame or with no file; the player bar and the section come and go together. Its first row is **Loop**, the browser's end mode (see the player bar's End mode). Then the open folder **Bonds over time** holds two controls that write `config.motion` (compile/config-edit-motion.ts): **Hysteresis (%)** is a whole-percent number box from 0 to 20, default 5, written as a fraction (5 is 0.05); it is how far past a bond's form distance the bond must stretch before it breaks. **Ignore blips** is a whole-frame box from 0 to 20, default 3, Both have the reset dot. The two overlap: the debounce alone already hides a one-frame flicker, so a hysteresis of 0 with a debounce of 0 is the only setting that shows every flicker. Why: the panel says what the bake will do, in the units a reader counts (frames and percent), and no more.
- **Drafts land where they will be.** An add row sits where its rule will be saved: a bond draft after the last bond rule, a polyhedron draft after the last polyhedron, a cluster draft after the last cluster. When added, it scrolls into view. On save it closes, and the new rule's folder is expanded, scrolled into view and focused, in its sorted place among the bonds (natural order of its pair name, see Labels). A refused save keeps the draft open.

## Bottom right: the corner island
- **Desktop**: `[details | ?]`.
  - details: Lucide `Info` icon, key `i`; it opens and shuts the details card. (Not `Shapes`: Shapes is a dock section.)
  - ?: the keyboard help popover.
  When the dock is open, the island moves left of it, with the dock's width and no gap (its right edge is the dock's left edge).
- **Details card**: the selection's details (the old info card), floating above the corner island. Its right edge is the island's, open or shut, and it slides with the dock over the same 200 ms. A pick opens it.

## Phone (640 px wide or less)
The phone width is `PHONE_MAX_WIDTH` in web/src/ui/layout-modes.ts; the page's layout is `html[data-mode="phone|wide"]`, which follows it. The CSS literals of the phone and the wide rules are checked against that constant by tests/test_ui_breakpoints.py.

- The bottom-right island sits level with the bottom-left lens row: `[details | customize | ?]`.
  - customize (Lucide `SlidersHorizontal`) opens the dock as a bottom sheet.
  - The edge tab is hidden.
- The details card and the dock are bottom sheets above that row. Only one is open at a time. A tap on an atom opens the details card.
  Both are the `.sheet` class (web/style.css): one box, inset by the gutter, with a drag that pans the sheet and never the stage.
- There is no horizontal page scroll. The lens row (folded or not) and the corner island never overlap.

## Opening files: one switch
- One flag, `allowOpen` (web/src/ui/open-files.ts), turns these on and off together:
  - the (+);
  - the start screen's Choose a file… button and drop hint;
  - accepting dropped files (no drop outline when off).
- It is off by default on `gemmy view` and `gemmy serve` pages and on for the hosted site. `?open=1` turns it on and `?open=0` turns it off. Why: opening other files is a back door, not the page's job.
- On a serve page, the (+) opens the start screen without the address box, since a serve page has no address loader.

## A file whose name does not say its format
- A dropped or chosen file is first sorted by its name: a scene (`.json`, `.json.gz`), a sidecar (`.toml`, `.json`),
  a binary trajectory (`.dcd`, `.xtc`, `.trr`, see below), or a structure whose name a reader takes (structure/readers.ts). A file that is none of these (`traj.atom`,
  `run.out`, `frames.txt`) is **not refused**. The page asks what it is.
- **Where:** the Open card folds into the file row (the section below), reading "Format unknown · 1 KB", and the format
  card follows it, titled "Choose its format". Its description says the name does not say, and what the first lines
  point to ("From its first lines, it is likely LAMMPS dump."), or that they do not either.
- **What:** one stock shadcn `Select` of every format the page opens (the fastatoms formats and PDB, GRO and TPR, which chemfiles reads: structure/readers.ts, `OPENABLE_FORMATS`), each with the file names it takes muted after it
  ("LAMMPS dump (.dump, .lammpstrj, dump.*)"; the same names pick a format from a file's name, structure/readers.ts),
  then a stock `Button`, Open. Cancel works as the types card's Cancel does: the same button style, and the tab stays, saying the file was not opened.
- **The guess:** the select starts on the format the file's first lines point to, read from the head as the
  trajectory detection does: `ITEM:` means LAMMPS dump, and a bare count line means extended XYZ. A PDB is told by its record names (`CRYST1`, `ATOM`, `HETATM`, `HEADER` at a line's start), a GRO by its layout (title, atom count, fixed-column atom lines, box line), and a TPR by its first bytes (an XDR string "VERSION "): structure/chem-sniff.ts. With no guess it
  starts empty and Open is disabled. The guess is only preselected; the file opens when the user presses Open.
- **After Open:** the file reads as that format, and everything after is as if its name had said so (types card,
  trajectory, player). A read that fails names the file and the chosen format, on the card, which stays open to pick
  again.
- The choice is not remembered; the next unknown file asks again.
- Why: real files carry names gemmy cannot know (LAMMPS writes whatever the input script says), and refusing them as
  "not a scene" is wrong. The user knows what the file is, and the content gives a good default.

## A PDB, GRO or TPR on its own
- A `.pdb`, `.ent`, `.gro` or `.tpr` file opens as a structure tab. chemfiles reads it, a 6 MB module loaded only when such a file is opened. A PDB or GRO of unknown name is found by its content and offered on the format card.
- The atoms are at the file's positions in the file's cell (CRYST1, or the GRO box line). A file with no cell opens in a made-up box (next section).
- An atom's element is the PDB element column when it has one. Otherwise (a GROMACS PDB, every GRO) it comes from the atom name: the first letter, so `CA` in a protein is carbon and `OW`, `HW1` are oxygen and hydrogen; a two-letter element only for a single-atom ion (`NA` in residue `NA`, or `NA+`, `CL-`).
- A TPR (GROMACS run input, binary) gives one frame: its atoms with their names, elements (from its atomic numbers), residues and its box, at its own positions.
- A PDB or GRO that holds more than one frame (GRO frames back to back, PDB MODEL blocks) is a trajectory: the tab shows frame 1, the player bar appears, and the frames are read from the file itself, which is its own topology, as an XTC's are ("A binary trajectory" below). Every frame must have frame 1's atoms (R16): a frame with another atom count fails the read, naming the frame and both counts. A file of one frame stays a structure. Dropped with a DCD, XTC or TRR, the PDB or GRO is only that file's topology, and its frames after the first are not read.
- The format card does not list DCD, XTC or TRR: they are found by their first bytes, have no atoms of their own and need a topology dropped with them (next section), so there is no one file to choose a format for.

## A structure with no cell
- A structure file with atoms and no cell whose positions are Cartesian (an XYZ with no `Lattice`, a PDB with no `CRYST1`, a GRO, a DCD with no cell) opens in a made-up box: axis-aligned, around the atoms' extent with 2 Å on every side, periodic on no axis (reader contract R27). There are no periodic images and no bonds across the box.
- A file whose positions are fractions of its cell (a POSCAR, XDATCAR or CIF) with an all-zero cell is refused, since its positions have no place to go (R27); it gets no made-up box.
- The details card says "No cell in the file: shown in a non-periodic box around its atoms." in the notes the page already shows (as it says a cut last frame). No other text changes.
- The Cell box starts hidden when no axis is periodic, and View, Cell box still shows it. Loading a structure with a periodic axis shows it again, unless the user had hidden it.
- A file with no atom and no cell is still refused.

## A binary trajectory (DCD, XTC, TRR)
- A dropped `.dcd`, `.xtc` or `.trr` (its name picks it; its first bytes say its format) needs its topology: the one other structure file dropped with it (POSCAR, XYZ, CIF, LAMMPS data, PDB, GRO or TPR) pairs with it, and is not a tab of its own. Dropped alone, its tab says the file has no atom names or elements, and names the files that give them. A count that differs from the topology's is named with both counts.
- Frame 1 is read by a worker, and the tab compiles the topology's atoms at frame 1's positions. The rest of the file is read as a text trajectory is: the player, the bake, the readout.
- A cut last DCD frame is dropped with the note "kept N frames"; a cut XTC or TRR is not noticed, since the format does not say how many frames it holds. An XTC keeps positions to the writer's precision (0.01 Å above nine atoms).
- A gzipped binary file is not read: its tab says so. Other formats are not read.
- A trajectory with no cell (an all-zero cell) opens in a made-up box around frame 1's atoms, the same box for every frame (next section).
- Why: a binary file has no atoms of its own, so its atoms come from the topology the user already has.

## Start screen: the Open card's words
- On a page that compiles, the Open card is titled "Open a structure", with one sentence: "Choose a file or drop it anywhere; add a gemmy config if you have one." Under it, a list of the formats the page reads, grouped by kind: a small muted label column ("Structures", "Trajectories", "Scenes") and the formats of each kind on the right. The groups are data (the `groups` table in OPEN_COPY, web/src/react/home.tsx): a format is added by one line in its group, and a new kind is one more row.
- A page that only shows scenes keeps its one-line "Open a scene" card, with no list.
- Why: the list tells a user what the card takes before they choose a file, and the grouping keeps the three kinds apart as formats are added.
- The cards' Cancel is shadcn's outline button without its shadow (shadow-none), so it sits flat beside the filled Open.

## Start-screen cards: actions in a footer band (owner, 2026-11-30)

A card that asks something (the format card, the labels card, the LAMMPS type card) puts its actions in shadcn's
CardFooter, a muted band (`bg-muted/50`) under the content with a hairline above it (`border-t`), flush to the card's
bottom edge (the card drops its bottom padding and clips to its corners), with even padding (`py-3`, 12 px top and
bottom). A card with a footer takes a 16 px gap (`gap-4`) between its content and the band, not the stock 24 px. The
secondary action is at the left (Cancel), the primary at the right (Open), as in shadcn's own examples. These classes
(`bg-muted/50`, `py-3`, `[.border-t]:pt-3` which replaces the stock `[.border-t]:pt-6`, the flush bottom, `gap-4`) are
the one deliberate deviation from the stock CardFooter. The
content above holds only the question and its fields.

```
┌───────────────────────────────────────┐
│ Choose its format                     │
│ Its name does not say, and …          │
│ [ VASP POSCAR            ▾ ]          │
├───────────────────────────────────────┤
│ [Cancel]                     [Open]   │
└───────────────────────────────────────┘
```

## Start screen: a dropped file folds the Open card
- While a structure waits for its format or its LAMMPS type map, the Open card is not drawn in full. It folds into one file row (a stock Card): the file's icon (the file island's `FileBox`), its name (truncated), and under it, muted and small (`text-xs`), its format and size as an attachment row writes them ("LAMMPS dump · 1 KB"; "Format unknown · 1 KB" while the format card asks; the format is the one chosen on that card, else the one the name takes), and at the right end a ghost "Change" button (aria-label "Choose another file").
- "Change" does what the asking card's Cancel does: the load stops and the full Open card comes back.
- The type map card follows the row. Focus goes to its one text box.
- A file whose name does not say its format is asked for its format first (the section above), in its own card.

## LAMMPS type map card
- The card names the file's unresolved types in one text box, "Elements, in type order" (`type-list`). Focus goes to it when the card appears. Its placeholder is the file's first types' elements ("Fe, O, H" for three; "Fe, O, H, C, N, …" from six on).
- The box is forgiving (ui/type-list.ts): brackets, braces and quotes are ignored; commas, semicolons, spaces and newlines all separate names; `n:` or `n=` before a name gives that type number (`1: Fe, 2: O`, `1=Fe 2=O`, `{1: 'Fe', 3: 'H'}`); otherwise names fill the unresolved types in order. A Python list such as `['Fe', 'O', 'H']` reads as its names.
- Under the box, one small chip per unresolved type (`1 Fe`, `2 O`), and after its name the type's atom count in the frame read, muted (`1 Fe · 4,096 atoms`, `2 O · 1 atom`; `1 · 2 atoms` while the type has no name; locale digits, "atom" for one). The prompt lists only the types the frame read uses, so no type shows 0. A file that can hold several frames (a dump, extended XYZ, XDATCAR) adds one muted line under the chips, "Atom counts in the frame shown.": the counts are of the frame shown when the prompt appears: a single read of a file that holds several frames counts its last complete frame (reader contract R4), and a dropped trajectory counts its first frame, the frame it opens on. A one-frame data file has no such line. A name that is not an element is a destructive chip, and one `text-sm` line says why ("Qq is not an element"). A count mismatch is one muted line ("3 types, 2 named"). These lines are the Apply button's description: Apply stays disabled until every type has an element, and screen readers hear why.
- A copy icon button (aria-label "Copy the list") copies the list in type order ("Fe, O, H"); "Copy as config" copies the `[types]` table of a gemmy config (`1 = "Fe"`, one line per type). Both are ghost buttons beside the box.
- "Saved" is a dropdown next to the form, shown only when at least one saved map exists. Each saved map is a submenu with Use (fills the box with its list), Rename (a dialog) and Delete; the menu ends with "Export file…".
- "Import file…" is a small ghost button under the box, shown always, so a presets file can be imported with no saved map (the menu would not be there). Its refusal reason is shown under the box.
- The box starts with the prompt's draft (the text of a failed apply), else with the first saved map that matches the file. A mass guess is not made: the repo has no table of atomic masses.
- Apply saves the map under the file's name as before. The card has no Cancel: the file row's "Change" does the same.

## Names and colors of atoms
- An atom's species label as written (`C_dna`, `H1`) is its identity everywhere: styles, bond, shape and ring rules, the Atoms section, the readout, selection and search. A rule for `C` does not match `C_dna`.
- The element is used only for chemistry defaults: default color and radius, and automatic detection (bonds, polyhedra, rings). Detection emits its rules by label, one ring rule per label set with its sizes as a range ("C_dna 6-ring", "C,N 5–6-ring").
- Color scheme: Auto gives crystals (periodic structures) VESTA and molecules Jmol; the Atoms section's "Color scheme" row lists Auto, then every scheme in the registry (`web/src/compile/schemes/registry.ts`) in its order. The tables are the JSON files in `src/gemmy/schemes/`, read by the page, the compile and the Blender render. The choice is the config's `[scheme]` table (see Colors below); the browser only remembers the last choice for the next new tab, and a stored value that names no scheme is Auto.
- Automatic shapes:
  - Polyhedra for crystals, rings for molecules, colored by the center atom (a ring: its first atom label): a shape rule sets no color, so it follows.
  - Solid (alpha 1).
  - The center atom and the bonds the shape covers are hidden.

## Condensed type in the style panel (owner, 2026-11-30)

The style panel's row labels (its left column: "Color scheme", "Metal pairs", "Hysteresis (%)", "Window (mixed)") and
the right-hand summaries in folder headers ("2 labels · 2", "0.4–1.12 Å", "19.4k atoms · 86 labels") are set in IBM
Plex Sans Condensed, so they fit on one line. Values, section titles and the rest of the page stay in IBM Plex Sans.
The family loads with the others from Google Fonts (page.html), as a `--ui-condensed` font variable in style.css.

## Labels and their elements (Atoms section)

- The style panel is Tweakpane: every control inside it is a Tweakpane control (its own text, list, color, number
  and checkbox blades, through pane-model.ts and the adapter), never a React/shadcn input placed among its rows, so
  every row has the panel's height, font and colors. The label filter is a Tweakpane text row.

- A file that names its atoms (PDB, GRO, a DCD/XTC/TRR topology) gives each atom its name as its label, as written:
  `OW`, `HW1`, `HW2`, `CA`. Two names are two labels even when they are the same element (`HW1`, `HW2`). The element is
  mapped once per label; a label's element is never read from its spelling (`CA` in a protein is carbon).
- The element comes from, in order: the config's `labels.elements` map (label → element), else the file's element
  column, else the guess from the atom name (structure/element-guess.ts). `labels.elements` is written when the
  reader changes an element in the panel.
- A pair's name (a bond's, a window's) reads its two labels in natural order, C9–C10, not C10–C9, and the Bonds list is in
  that order too. The stored rule keeps the order it was written in; only the display sorts.

- The Atoms section is one flat list, one folder per label, sorted by element then label. The header is one line: the
  color dot, the label, its element as a short muted tag, the count, the eye. The folder opens to its rows, the first
  being the element picker (a stock Tweakpane list of the elements), then the color and the radius:

```
Atoms                      19.4k atoms · 42 labels
  [Filter]                              only when there are more than 20 labels
  ● OW   O   6,149   👁
  ○ HW1  H   6,149   👁
  ○ HW2  H   6,149   👁
  ▾ ● CA  C    62  👁
      Element   [C ▾]
      Color    ●
      Radius    [0.77]
  ◌ XX9  ?      1  👁          no element: pick one (the atom is drawn as unknown until then)
```

  - The header's count is the atoms with that label, and the eye shows or hides them.
  - The section header carries the summary at its right, "19.4k atoms · 86 labels" (no line under it). An atom count
    below 10,000 is exact with a thousands separator ("4,321"); from 10,000 it has one decimal and "k" ("19.4k", "20k" with no trailing ".0"), from
    100,000 none ("120k"), and from 1,000,000 it is in "M" ("1.2M"). One atom and one label are singular. The header's
    tooltip gives the exact text, "19,385 atoms in 86 labels". Bonds and Shapes headers keep their plain count.
  - The color and the radius style that label alone; the layer below them is its element's style, else the scheme's.
    Their reset dots remove the label's own value.
  - Changing the element writes `labels.elements` and nothing else: the label's color and radius follow the new
    element's style, else the scheme's, and a color or radius the reader set by hand stays the label's own.
  - A file whose labels are their elements (a POSCAR, a CIF) looks as before, with the element row added.
- When a file opens with labels that have no element, a card lists only those labels, each with an element picker,
  above [Cancel] [Open]: "Some atoms have no element: pick one for each, or open and pick later." Open is never
  blocked; an unpicked label is drawn as unknown. A file whose labels all have elements opens directly.

## Atoms section: Elements and Labels tabs

When some element has more than one label (a protein, a GROMACS file), the Atoms section has two tabs, a Tweakpane
tab blade under the summary line: **Elements** and **Labels**. When every label is its own element (a POSCAR, a CIF),
there are no tabs and the section is the label list as before. The tab last chosen is kept per browser.

```
Atoms                      19.4k atoms · 42 labels
  [ Elements | Labels ]
  Color scheme  [Auto ▾]
  [ Reset colors to scheme ]            a button row; each tab page opens with both rows

Elements tab:                           Labels tab:
  ▸ ● O    6 labels · 6,155   👁          Filter  [      ]      (past 20 labels)
  ▾ ○ H   14 labels · 12,560  👁          ▸ ● OW    O · 6,149   👁
      Color   ●  (mixed)                 ▸ ○ HW1   H · 6,149   👁
      Radius   [0.25]                     …
  ▸ ● C    9 labels · 431     👁
```

- **Elements:** one folder per element, sorted by element. Its header shows the element's swatch, the count of its
  labels and of its atoms, and an eye that shows or hides every label of the element. The folder holds Color and
  Radius for the whole element.
- **Labels:** the label list described in the section above (the filter, one folder per label with Element, Color,
  Radius).
- **Precedence:** a label's own style wins over its element's style, which wins over the color scheme (Colors below). A field in an
  element folder whose labels do not all take the element's value (some label sets its own) reads "mixed" next to
  it; setting it there sets the element's style and leaves the labels' own styles alone. Opening a structure writes no `element_styles`: a scheme switch changes the `[scheme]` table, and every label with no style of its own follows. The element folder's reset dots (Color, Radius) remove its own value, so the field follows the scheme again.
- **Reset colors to scheme** (a button row under the scheme row): removes every color from `element_styles`, `elements`, the bond rules and the shape rules (polyhedra and clusters) in one edit, so atoms, bonds and shapes follow the scheme again. One undo restores them.
- **Config:** element styles live in their own table, apart from label styles (a label may be spelled like an
  element):

```toml
[element_styles.H]     # every label whose element is H, unless the label has its own style
radius = 0.25
[elements.HW1]         # a label's own style (unchanged)
color = [0.2, 0.4, 1.0, 1.0]
```

## Bonds and Shapes: Elements and Labels tabs

Bonds and Shapes have the same two tabs as Atoms, under the same condition (some element has more than one label), and
the same tab choice per browser.

```
Bonds                                   3
  [ Elements | Labels ]
Elements tab:                           Labels tab:
  ▾ ● H–O   0.4–1.2 Å   👁              ▸ ● HW1–OW   0.4–1.0 Å  👁
      Min       [0.40]                  ▸ ● HW2–OW   0.4–1.2 Å  👁
      Max       [1.20]  (mixed)
      Color    ●
  ▸ ● C–N   0.4–1.6 Å   👁
```

- **Color:** a bond rule's, polyhedron's and cluster's Color row shows the color the rule takes when it sets none (a bond: its material's gray, as a bond by atoms has two colors; a shape: its center label's) and its reset dot removes the rule's own color. The Bonds section opens with the row "Color scheme [By atoms ▾]" (By atoms, Gray, White), on each tab. A bond rule's folder dot shows what is drawn: its own color; else, under By atoms, split down the middle, the first atom's resolved color on the left and the second's on the right; else, under Gray, the gray; under White, white. A pair with several rules on a tab (a hydrogen bond O···H beside the detected O–H) titles them with their windows ("H–O 0.4–1.12 Å", "H–O 1.5–2.2 Å"); a single rule keeps the bare pair name. A pair's rules stay in config order, so the newest is last of its pair. Each bond folder is keyed by its config index (so the rules of one pair never share an open state), and a saved Add bond opens, scrolls to and flashes the new rule's folder, not the old one. Polyhedron and cluster folders are keyed by index the same way.
- **Elements:** one folder per element-matching rule (a bond's two elements, a polyhedron's center and ligand
  elements), with the same fields as a label rule. Editing it changes the bonds or shapes of every label pair of those
  elements.
- **Labels:** today's label rules, for exceptions.
- **Precedence:** for a pair of atoms, a label rule that matches wins over an element rule that matches; among rules
  of one kind, the first in the list wins, as before. An element folder whose pairs are not all drawn by it (a label
  rule overrides one) shows "mixed" next to the fields the override changes. A label rule that names a pair wins
  whatever its distance window (so an exception with a smaller max cuts the pair the element rule would draw).
- **Tabs:** the Atoms, Bonds and Shapes sections show the same tab, and choosing it in one switches the others. With no
  tabs (every label its own element) each section is one flat list of all its rules. A pick that opens a rule's
  folder switches the sections to the tab that holds it, then opens and scrolls to it.
- **Config:** a rule's names are labels unless the rule says `match = "elements"`; then they are element symbols. One
  list of rules, one shape:
- **The tab you click stays put.** The three sections switch tabs together, so a switch in Bonds also changes Atoms
  above it. The dock's scroll is adjusted after the switch so that the tab bar you clicked is where it was on
  screen; the sections above may grow or shrink out of view (owner, 2026-11-30).


```toml
[[bonds]]
a = "O"
b = "H"
match = "elements"   # every label pair whose elements are O and H
min = 0.4
max = 1.2
[[bonds]]
a = "OW"
b = "HW1"            # a label rule (the default): wins over the element rule for this pair
min = 0.4
max = 1.0
[[polyhedra]]
center = "Al"
ligands = ["O"]
match = "elements"
min = 1.5            # the Al-O window: every O within 1.5 to 2.2 Å of an Al
max = 2.2
```

- **Detection** (Detect from radii, Detect shapes, rings) writes element rules for every element that has more than
  one label, and label rules otherwise, so a protein gets a handful of rows (H–O, C–N, C–C) and a crystal is as before.

## Colors: the config holds only choices (decided 2026-11-30)

The config stores what the reader chose and nothing derived. One resolver, `resolveStyle(config, label, element)`,
exists in Python and TS, reads the same scheme tables, and is used by the page, the compile and the Blender render.

- **Atoms**, per field (color, radius, visibility, material): the label's own style (`elements.<label>`), else its
  element's style (`element_styles.<element>`), else the scheme's table (`scheme`), else `elements.default`, else the
  built-in style.
- **Shapes** (polyhedra, rings, clusters): a rule without `color` takes the resolved color of its center label (a
  ring: its first ligand label).
- **Bonds** have their own color scheme, as atoms do: `scheme.bonds = "atoms" | "gray" | "white"` (absent: "atoms", owner
  2026-11-30). "atoms" draws each bond as two halves meeting at its midpoint, each half in the resolved color of the
  atom at its end (dashed and dotted bonds split the same way); "gray" draws it in the bond material's gray, "white" in white (1, 1, 1). A rule
  with its own `color` is drawn in that color; its reset dot removes the color, so the bond follows the scheme again.
  The Bonds section's first row is "Color scheme [By atoms ▾]", like the Atoms section's; it is per tab and undo,
  export and import carry it, as the whole `[scheme]` table is.
- **Detection** writes rules (pairs, centers, windows, ligands, sizes), never colors.
- **The schemes** live in one config table, `[scheme]`: `atoms = "auto" | "vesta" | "jmol" | "modern" | …` (absent:
  "auto": VESTA for crystals, Jmol for molecules) and `bonds = "atoms" | "gray" | "white"` (absent: "atoms"). The table is per tab, and undo, export and import carry
  it. The per-browser choice only sets the scheme
  of a new tab whose config has none.
- **Reset dots** remove the reader's value, so the field follows the layer below again. There is no "automatic" set
  and no recoloring step: a scheme change only writes the `[scheme]` table.
- **The scene** carries a bond colored by its atoms as one primitive with two materials: `material_id` is the half at a and `b_material_id` the half at b (null: one piece), scene version 5. Dashes that cross the midpoint are cut there and each dot takes the half it is in, on the page and in the Blender render.
- **Decisions (owner, 2026-11-30).** There is no config undo yet. A config without `[scheme]` opens in Auto. The dummy X
  atom is the built-in gray 0.8. `elements.default` does not override a known element's scheme radius. Reset colors to
  scheme clears the bond and shape rule colors too. A bond rule's row dot is split in its two atoms' colors while the
  rule follows them (Bonds section).
- **Old configs** with written colors keep them as choices. "Reset colors to scheme" (Atoms section) removes every
  color from `element_styles`, `elements`, the bond and shape rules, once, for configs exported before this change.

## Style panel: the window model (Cell and Motion)

The panel's sections run View, Cell, Atoms, Bonds, Shapes, Motion: the Cell decides which atoms exist (what repeats and
what the window shows) before they are styled, so it comes right after View (owner, 2026-11-30).

The unit cell and the display box are two outlines, two View ticks, in the Visible boxes folder of View (owner, 2026-11-30): **Unit cell** (on by default; off
for a made-up box) draws one cell from the origin as today's cell box does; **Display box** (off by default) draws
the display box as a solid, lighter line (transparency, no dash), always, even when it is the unit cell (owner, 2026-11-30). The Blender render draws the same two, from the render settings.
The made-up box's default hide happens when its structure first opens; a tab shown again keeps the tick as the user left it.

One rule decides which atoms appear where, for a structure and for every frame of a trajectory: **the box is a window,
and each frame shows what lies inside it.** Along a periodic axis the structure repeats forever, so the window shows
whichever copies fall inside it (a window of [0, 2] shows two periods; there is no separate supercell). Along a
non-periodic axis nothing repeats, so the window only cuts. An atom that walks out of one face of the window is no
longer shown, and its copy coming in at the opposite face is. The one exception: bonds and polyhedra still pull in
their neighbors just outside the window (one hop, as before), so nothing is cut in half.

One choice changes where a copy sits: **Keep molecules whole.** Off, each atom is placed on its own, so a molecule on a
face may show its parts on both sides. On, each molecule is placed by its center, so it shows whole on the side its
center is on. A molecule is a residue when the file gives residues (PDB, GRO, a DCD/XTC/TRR topology), else a group of
atoms joined by the scene's bonds, else a single atom.

```
Cell
  Periodic               a ☑   b ☑   c ☐        from the file (a made-up box: all off); ticking re-runs the compile
                         No cell in the file: the box is made up around the atoms.   (muted; a made-up box only)
  ▾ Display box                                  a Tweakpane folder, open
      From               [0.00] [0.00] [0.00]   fractions of the cell; may go below 0 or above 1 on a periodic axis
      To                 [1.00] [1.00] [1.00]   on a non-periodic axis it cuts; tooltip "c is not periodic: the display box cuts"
      [Reset box]
  Whole molecules        ☐                      cells.whole_molecules ("Keep molecules whole")

Motion                                         (a trajectory only)
  Loop                   ☐                      a per-browser preference, not config (added on branch end-mode; first row)
  Bonds over time
    Hysteresis (%)       [5]
    Ignore blips         [3] frames
```

As built: Display box is an open Tweakpane folder holding From, To (the tooltip is on a non-periodic axis's box) and Reset box, so
every Cell row label ("Periodic", "From", "To", "Whole molecules") is one line in the 272 px dock; the checkbox is "Whole molecules".
Its checkbox ends flush with the right edge of Periodic's a checkbox, the first of the Periodic row's three boxes.
The made-up-box line is Tweakpane's read-only text blade, muted; "Ignore blips" has "frames" after its box; Bonds over time is an
open folder. The scene holds the unit cell as `cell` and the
window as `display_box` (always set, even when the window is the unit cell); the render settings `cell_box` (unit cell) and
`display_box` (solid, lighter, off by default) draw them in Blender. The label column keeps 2 px after its text (Tweakpane leaves 16), so
"Color scheme" and "Hysteresis (%)" fit one line in the 272 px dock; "Keep molecules whole" is longer than the column and wraps.

Removed, because the window covers them: Supercell, Periodic images, Keep leaving atoms. The config says the same
(a contract change, done once on the Python side and the page):

```toml
[cells]
periodic = [true, true, false]   # optional; default the file's periodicity (a made-up box: all false)
box = { a = [0, 2], b = [0, 2] } # the window, in fractions of the cell; a periodic axis left out is [0, 1], an open one is not cut
whole_molecules = false

[motion]
hysteresis = 0.05
debounce = 3
```

`cells.supercell`, `motion.images` and `motion.leaving` are gone (an unknown key is an error, as for any key).

## Behavior rules from the UI audit (owner chose 1–7)
1. **Escape order.** Escape first lets a focused editor handle it. Then it closes the open popup (there is at most one: the file list, the Export menu or the help), else the focused phone sheet. A further unhandled press clears the selection and pivot.
2. **Files remember their view.** Each open file keeps its own camera, selection and pivot. Switching back to it restores them, and picking the current file again changes nothing.

3. **Keep the selection after an edit.** After a live refresh or a style edit, the selected object is restored by its identity if it still exists. If it was removed, the selection and pivot are cleared.


4. **Phone sheets.** Both phone sheets (details and customize) have a visible close button and are non-modal. On a phone they start closed. Panel choices are remembered separately for desktop and phone.


5. **Copy link on the start screen** copies the page URL without a camera pose. On a scene, Copy link includes that scene's current view.
6. **Last file.** Closing a file never strands you. With opening on, closing the last file leaves the New tab (see File island). With opening off, the last file cannot be closed.
7. **Touch targets, on touch only.** On a touch device (`@media (pointer: coarse)`, which covers phones and tablets), every visible action is at least 24×24 CSS px. The extra area may be invisible, so the controls look the same. Desktop sizes stay as designed.

## Deferred (not now)
8. **Keyboard access**, for another day:
   - tabs as a WAI-ARIA tablist and the view controls as a toolbar, with arrow navigation within each;
   - a keyboard object finder that picks by species label or reference;
   - scene shortcut keys scoped to the focused scene.

## Capture mode

`?capture=1` (read once, in `web/src/ui/capture.ts`) shows the stage alone, for scripts and tests. The overlay is not mounted, so
there is no top bar, file island, toolbar, message line, dock, edge tab, corner island, details card, lens row or start screen;
the page's keyboard, picking and file openers are off; `data-dock` is always `shut`, so the stage is never moved for a dock; the axis triad is not drawn (the page or the PNG); and a scene shows no
selection highlight. The page still loads a scene the usual ways (embedded, `?scene=`, a structure with config). In this mode
`window.gemmy` exists (`web/src/ui/capture-api.ts`, a facade over the view signals and `ui/export.ts`; not installed otherwise):

- `ready()`: resolves when the first scene is shown, the page has revealed itself and one frame is drawn.
- `openExample(name)`: opens a gallery example as its card does and resolves once it is drawn (a hosted site's page).
- `set({ atoms, unitCell, displayBox, axes, outlines, outlineWidth, theme, transparent, view })`: sets what is given and requests a render. `theme` is
  `"light"` or `"dark"`, `outlineWidth` is a number from 0.25 to 3 (clamped), `transparent` removes the page background, `view` is the `#view` string.
- `rendered()`: asks for a frame and resolves after it is drawn.
- `export("png" | "svg", options)`: the picture, not downloaded: a `Blob` (PNG, 2x the stage; `options.transparent`, default true)
  or the SVG text. The config and settings exports are not in the API.
- `state()`: `{ atoms, unitCell, displayBox, axes, outlines, outlineWidth, theme, transparent, view, size }`.

## Player bar (a trajectory)
A file with more than one frame (docs/plans/motion.md) gets a player bar. A file with one frame has none, and nothing else on the page changes for a trajectory.

- **Where**: an `.island` at the bottom center, level with the lens row and the corner island, between them, `--gap` from each, and never overlapping either. It keeps its center in the part of the page the dock leaves (it is in the island layer, which ends at the dock), so it slides with the dock. It grows to fill the room between them, up to 560 px, and the slider takes what the other controls leave. Why: a run of thousands of frames needs a long slider to scrub. When that room is under 320 px (a narrow window, or the dock open on a small screen), the bar moves above the bottom row, as on a phone.
- **What, left to right**: play/pause, the speed, the slider, and a frame stepper on the right. Play goes first, as in every player, and it is the heavy control: a filled Lucide `Play` / `Pause` at 18 px in the text color, in a 36 px box. A divider, the islands' own `Divider` (the lens row's, a 1 px `bg-border` rule that stretches to the row less its `my-1.5`, with the island's gap and its `mx-0.5` on each side), sets play apart from the rest: play is the main action, apart from the settings and the run. Speed sits next to the divider, as a setting of play: a ghost button with the speed (`1×`) in a 36 px box, opening a stock `DropdownMenu` upward (0.05×, 0.1×, 0.25×, 0.5×, 1×, 2×, 4×). The slider (stock shadcn `Slider`) takes the room that is left, with the bar's gap on each side. The stepper is one compact control: a frame back (Lucide `UndoDot`), the readout `k / N`, and a frame forward (Lucide `RedoDot`), with the frame number between the two, since stepping changes that number. The step buttons hug the readout: 24 px boxes with 13 px outline glyphs in the muted text color, the full text color on hover and focus, and 36 px on a coarse pointer (`pointer-coarse:`). They are disabled at the first frame and at the last frame that has arrived, and held they repeat after 400 ms, every 80 ms, as a held key does, with the tips showing `,` and `.`. One row, one center line, as every island; the bar is 44 px tall.
  - The readout's width is its text, with no reserved room: the buttons hug the number (see Readout).
  - Tightened (before → after): the speed box 44 → 36 px (its `0.25×` label is 32 px, so the box is fixed and does not jitter); the slider's margin 8 → 4 px each side; the step boxes 36 → 28 → 24 px, glyphs 15 → 14 → 13 px; the readout reserves no room (its width is its text), so the buttons hug the number; the stepper's width, from the step boxes and the readout, is 103 → 80 px at N = 5 and 146 → 123 px at N = 4001 (the readout 43 → 32 px and 86 → 75 px).
  - Why speed is at the edge and not in the stepper: it is set once and then left, while the frame number changes at every step, so the frame number sits with the steps.
- **Slider**: the whole run, from the first frame to the last. The play head is a thin vertical line across the track in the text color (a timeline's playhead, not a round knob), 3 px wide and 16 px tall, with the slider's own focus ring. It is hidden (opacity 0) until the pointer is over the bar or the slider, while the slider is pressed, when the thumb has keyboard focus, and always on a touch screen; it fades in and out over 150 ms, and not at all under reduced motion. Why: the played range already shows the position, and the handle appears when you reach for it. The pressable area is the bar's row, 36 px tall, not just the thin track: a press above or below the track, within the bar, seeks there, with the pointer cursor over the whole area; presses past the ends clamp to the first and last frame. The play head's grab area is 19 px wide (37 px on a coarse pointer) and 36 px tall; a press on it grabs the thumb and never jumps the head; while the pointer is down on the slider the line is 4 px wide and 20 px tall, with the stronger halo, and the cursor is a grabbing hand (a 100 ms transition, none under reduced motion). Its ends sit on the track's ends (the slider's margin, not its padding, is the bar's inset). It moves continuously (the play head is a time, not a frame number), so dragging is smooth. The part played so far is the range, in the primary color (neutral, see Accent), and the play head, in the same color, has a 1 px ring of the bar's surface and a thin, diffuse shadow (`0 0 4px` at about 18% black in light and 38% in dark, `--playhead-shadow`), with no hard edge, so it stands out on the range, the buffered part and the track; while the pointer is down it gets a touch more (`--playhead-halo-strong`, still soft); the part read but not yet played is the buffered color, and the part still loading is the track's (like a video player's buffered bar). Dragging past what is loaded holds the play head short of the loaded end until more arrives (see Streaming). Scrubbing pauses a playing head while the pointer is down, and release resumes it, as a video player does.
- **Readout**: `k / N`, counting from 1, the frame zero-padded to the digits of N (`0972 / 4001`, `1 / 5`; while reading, to the estimate's digits), the leading zeros dim, in the muted color of the total, so the number reads as 972 at a glance; in tabular figures. Its width is its text: the padded label is the run's width, so the stepper hugs the number and never jumps. No word "frame": the bar is a player, and the number beside its slider reads as the frame. Its screen-reader name and its title (hover) say `Frame k of N` (unpadded), plus `timestep t` when the file gives timesteps. While the file is still being read, N is the estimate and shows as a plain number (`0972 / 4001`, no tilde or other mark), and the name says `Frame 972 of about 4001`; once the file's exact count is known (its frame index, or the read's end) the name says `of 4001`. Percent is not shown: the slider already shows the share. While playing, the shown frame changes at most every 160 ms (about six times a second), so a number that changes thirty times a second can be read; paused, stepped, seeked or dragged, it shows the exact frame at once. The number and the details card (while something is picked) read one shown frame (playback/presenter.ts): the card is described from the drawn positions on the same tick the number changes, so they never disagree. While playing, the fast digits are muted: the last one at 1×, the last two at 2× and faster, counted among the significant digits (none for a run under ten frames). A digit that changed while playing keeps its old glyph in its slot, fading out over 140 ms, as a CRT's phosphor does (the afterglow softens the change; none under reduced motion, and no width change). Why the throttle and the afterglow: the frame should be readable while the head moves, as a video clock's is.
- **Opening**: the file opens paused on frame 1, like a video. Nothing plays by itself. A file shown again (a revisited tab)
  starts again from frame 1: its frames are not kept per tab.
- **Loading**: the bar appears as soon as the page knows the file is a trajectory: when its read starts (a binary file's
  source is open, or the scanner has found more than one frame). It does not wait for the frame count or for the first
  batch. Frame 1, the structure the page compiled, is already on the stage. Until the frames past frame 1 arrive (for a
  binary file, until its frame count is known), the bar is loading, `html[data-motion="loading"]`: the play button is
  disabled, with a turning Lucide `Loader2` in place of the play icon, the same size, and no turn under reduced motion
  (the spinner stays still); it has `aria-busy="true"`, and its tip and name say "Loading frames…". The slider is disabled,
  and its track shows neither range nor buffered part. The readout reads "1 / …". The speed menu works as normal. The step
  buttons and the keys (Space, `,`, `.`) do nothing. When the frames arrive the bar goes on to Streaming, with no layout
  jump: the same size and the same places. A read that fails while loading is a read error (below). Why: an XTC or TRR
  file is read whole before its frame count is known, which can take a while, and the bar should say the file is being
  read rather than show nothing.
- **Streaming**: while the file is still being read, the run's end is an estimate: the file's size divided by the bytes
  per frame so far, where the bytes are those the frames read so far end at (the worker reports them with each batch,
  and they trail the read, since frames come in batches). Frames are parsed a little behind the bytes read, so the share
  of the file read runs ahead of the frames; the bytes per frame do not, so the estimate stays steady. A gzip file has no
  byte count to set against its size, so there the frames read so far divided by the share of the file read stands in.
  The estimate is never below the frames read. The slider and the readout span that estimate, and the part read so far
  is the buffered range. The readout shows the estimate as a plain number, with no mark, and the name says "about". A plain
  file's frame index (motion.md §11.3) gives the exact count within a second or two of the drop: the estimate is then
  replaced by it, the slider and the readout show it, and the name drops "about". A gzip file keeps the estimate until the
  read ends. Playing never loops until the read has ended. The buffer holds only the head's clock and its seeks; it is
  measured from the arrivals, never a time or a speed. Once the arrivals span half a second, a batch is the frames that
  landed at once (their mean over the kept arrivals), and the buffer is two batches, never less than 2 frames. The head is
  held that far behind the frames the arrivals say are here by now: the last batch's count, carried on at the arrival
  rate since it landed, less the buffer. The head plays on at its own clock, never faster than the playback speed and as
  far as that limit allows, and never back, so a batch that lands moves nothing. Where frames arrive slower than the
  playback speed, the head settles two batches behind the loaded end and follows the arrivals at their rate; where they
  arrive faster, it plays at its speed and never reaches the buffer. A seek or a drag lands on the frame asked, or on the
  limit when the frame asked is past it (a limit that has fallen behind the head pulls the head back to it). The head
  then stays where it landed as frames arrive, so the playhead does not creep with the tail: a paused head stays
  paused there, and a playing head plays on from the limit under the clock rule above. Pausing keeps the head where it
  is, so resuming never jumps ahead of the buffer. Previous and Next move one frame from the head, within the frames
  that have arrived, and the stepper's ends are the same ones. Before the rate is known the head may go to the loaded
  end. When the read ends the count is the true
  one, the hold lifts, and the loop resumes. Why: frames come in batches, so a head at the very end stops and lurches
  forward with each batch; a video player keeps a buffer ahead of its head for the same reason. A buffer measured from
  the arrivals gives the same behavior on a slow machine, on a big file, and with a faster neighbor search. A stall is
  the head waiting while the arrivals refill two batches after the frames ran out, and it never lasts longer than that.
  The measured arrivals behind these numbers are in docs/plans/motion.md §11.7.
- **Bonds and shapes arrive**: when the whole-run scene replaces frame 0's, the view does not change: the camera, zoom, framing, cell box and axis triad stay exactly as they are, because the structure is the same and only bonds, shapes and images are added. The new scene takes the old scene's center and size (ui/stage.ts `swapScene`); only a file's first showing and the user's own fit or reset refit. Why: a view that jumps when the bake lands looks like a fault. Browser test: `test_the_whole_run_scene_moves_nothing_the_eye_sees`.
- **Read error**: a read that fails (or a motion that cannot be built) keeps frame 1 on the stage, with the player gone, and
  says so on the message line, naming the file.
- **Keys**: Space plays and pauses, and `,` and `.` step one frame back or forward (as in video players; the step buttons do the same, with the tips showing these keys). The keys work while the focus is not in a text field or on a control that takes Space. They are listed in the keyboard help. At the first frame going back, or the last loaded frame going forward, a step does nothing, as the disabled step button does, and a playing head keeps playing. Why the step buttons: trajectories are inspected frame by frame, as in OVITO and VMD. The arrows keep turning the view. Why: a trajectory is still a structure to turn, and the arrows are the turn keys everywhere else.
- **End mode** (owner, 2026-11-30): **Loop** (Motion section, first row): a checkbox, on by default; off stops on the last
  frame and pauses; kept per browser. On, playing past the last frame starts again at the first; off, Play then starts
  again at the first frame. While the file is still being read, both hold at the loaded edge (see Streaming); the setting
  acts only once the read has ended. It is a preference of the browser, not a config key: it is not in the config, the
  export or the undo. Playback runs forward only.
- **Phone**: the bar sits above the bottom row (the lens row and the corner island), the page's width inset by the gutter, and a sheet opens above the bar, so it never covers it. There is no horizontal page scroll.
- **Popups**: the speed menu follows the one-popup rule both ways. Opening it closes any other popup, and opening any other popup closes it.
- **State**: `html[data-motion="none|loading|paused|playing"]` says what the bar shows, for the CSS and the browser driver.
Why: a trajectory should feel like a video, and the bar must not cover the structure or the other islands.
