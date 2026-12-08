# The viewer's UI rules

What the page shows, where it sits, and how it behaves. Every UI change follows this file, and a change of rule edits it first. The owner's decisions are written as rules. "Why" lines say what a rule is protecting.

**Contents, by panel.** Sections are named here as headings, in file order. Read the part for the panel you change, and Principles
and Accent for any change.

- Everywhere: Principles, Accent, Layers, Behavior rules from the UI audit, Deferred (not now), Capture mode.
- Page frame: Top bar, Message line, Load progress, Right side: the dock and its tab, Bottom right: the corner island, Phone.
- Opening files and the start screen: Opening files: one switch, A file whose name does not say its format, A PDB, GRO or
  TPR on its own, A structure with no cell, A binary trajectory, Start screen: the Open card's words, Start-screen cards,
  Start screen: a dropped file folds the Open card, LAMMPS type map card.
- Style panel (the dock): Names and colors of atoms, Condensed type in the style panel, Labels and their elements, Atoms
  section: Elements and Labels tabs, Bonds and Shapes: Elements and Labels tabs, Colors: the config holds only choices,
  Style panel: the window model (Cell and Motion).
- Player bar: Player bar (a trajectory).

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
- **Neutral:** every `bg-primary` button (Open, Export, Apply, Choose), link text, the slider's thumb border and played range, and the play head's color. Menu and select highlights and the reset dot are already neutral: highlights use `--hover`, and the reset dot uses `--dock-muted`.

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

The start screen is a page state, not a view: `html[data-scene="none"]` (set by `setScene` in `web/src/view/page/layout-modes.ts`, called from `web/src/app/shell/home.ts`; read by the CSS and the `no-scene:hidden` variant). With no scene the toolbar, the lens row, the corner buttons, the details card, the dock, the edge tab and Export are hidden; `html[data-scene="shown"]` is a scene.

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
- **Two levels.** A message has a **title** and, when there is more to say, a **detail**. The data is `note({ title, detail?, kind, action? })`. There is no rich text: both fields are plain text, and the message line draws them in a fixed style. The detail often comes from file contents, the readers, the compiler or chemfiles, so it is never parsed as markup.

  ```
  ┌──────────────────────────────────────────────────────────────┐
  │ ⚠  Could not load cobrotoxin.pdb                             │   title: normal weight, the kind's icon
  │    atom count '2' needs more coordinate lines                │   detail: muted, smaller, at most 2 lines
  │    More                                                      │   only when the detail is longer than 2 lines
  └──────────────────────────────────────────────────────────────┘
  ```

  - **Title:** says what happened, short, with no reason in it: "Could not load cobrotoxin.pdb", "The change was not applied", "Saved view.svg". Marked `data-part="title"`.
  - **Detail:** the reason or the specifics. Muted and smaller, at most two lines; when it is longer, "More" opens the rest in place. Marked `data-part="detail"`. A detail given as a list is one line per entry.
  - **Several notes from one load:** the title is "Loaded with N notes", and the detail is a list, one note per line, never one joined sentence (`countedNotes` in `view/page/message.ts`).
  - **One-level messages** ("Saved view.png (1600 × 1000).", "Copied the TOML settings.") have a title only.
  - **Unchanged:** kinds (info, warning, error), the action button (e.g. Undo) and the one-popup rule. Info notes fade after six seconds of visible time by default. Warnings and errors stay until replaced or cleared, unless the caller supplies a duration.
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
  line when it loads, worded by `partialNote` (web/src/read/structure/partial.ts); `gemmy compile` warns with the same text
  (`partial_note` in readers/record.py). It is a timed note like the load's other warnings, so it shows once per load.
  An atom far outside the cell on a structure's first frame is not drawn, and the load's warning says how many (`farNote`).
  A trajectory's read notes come with the read's end: an atom that becomes far outside the cell on a later frame is left out of
  that frame's bond search (it stays drawn), and one warning lists them (title "An atom is far outside the cell" or "N atoms are
  far outside the cell", one detail line each: "Atom 3 is far outside the cell from frame 12."). A cut last frame also raises a warning at read completion; if both warnings occur, the far-atom warning is the one shown.
- With several messages live, the line shows the most important: error, then warning, then info. A timed note wins a tie. API: `note({ title, detail?, kind?, action?, ms? })` sets the current timed note, and `ms` takes a duration in milliseconds or `STAY`. `setStanding(name, { title, detail?, kind? } | null)` sets or clears a message that stays until its owner clears it.

## Load progress
- **Where.** A new tab's load shows its progress inside the Open card. When the tab already on the stage reloads, it shows as a thin bar under the toolbar island, as every page message does.
- **When.** From 150 ms after the load starts until its first frame is drawn, then it goes away. A quicker load shows nothing, as before.
- **What.** Real progress only:
  - *Reading the file*: a determinate bar of bytes read over the file's size. For a gzip file, the compressed bytes read over the compressed size. A binary trajectory's first frame shows a spinner, since the Blob reader supplies no byte progress.
  - Every later stage, until the first frame: a spinner with the stage's name. The stages are *Reading atoms*, *Finding neighbors*, *Building the scene* and *Drawing*. A scene file (a URL, a gist, a live scene, a file that is a scene) has one stage, *Reading the scene*, with the spinner, and then *Drawing*.
  - Once known, the atom count shows beside the stage ("Reading atoms · 1.2 M atoms"), and the file's size beside *Reading the file*.
  - After 2 s in one stage, its elapsed seconds follow the name ("Finding neighbors… 4 s").
  - Never a made-up percentage.
- **On failure.** The indicator gives way to the error note.
- **Live reload.** A new version from gemmy serve reloads the live tab in place, through its read like any load: the progress shows under the toolbar, and the new scene goes on the stage only when the read succeeds and the tab is still the one shown (a stale reload shows nothing). The version is recorded on the stage only on that success. A failed reload leaves the scene on the stage and shows the error note "The live scene could not be reloaded" with a Retry action that reloads the latest version; the note stays until the next note or the Retry. A status with a version other than the one on the stage retries too. No timers and no backoff.
- **Accessibility.** The bar has `role="progressbar"` with `aria-valuenow`, `aria-valuemin` and `aria-valuemax`. A spinner stage has `aria-busy="true"` and the stage's name as its text. Under reduced motion the spinner does not spin, as the player bar's does not.
- **Why.** A large file takes seconds before its first frame. The user should see that it is working and roughly where it is, without an invented percentage.

## Right side: the dock and its tab (wide screens, 641 px and up)
- **Dock**: the stock shadcn Sidebar (`app/react/ui/sidebar.tsx`, default variant), flush at the window's right edge, full height, in the sidebar tokens of the neutral palette. Dock colors (style.css): the dock's frame and the island neutrals it uses (`--hover`, `--rule`) are the islands' values moved by one number in lightness, `--dock-shift` (light -0.035, dark +0.02, the sidebar against the bar), so a control in the dock keeps the contrast it has on an island, and changing `--bar` or the shift moves the whole dock together. The dock has no neutrals of its own: every one is the islands' color for the same shadcn role, moved by the shift (a button is secondary, a hovered row is accent, a line is border, and a field is shadcn's SidebarInput: a window of the page's background in light, input/30 in dark, with a 1px input edge, which Tweakpane's fields get drawn inside them; the window keeps its island colors, so it is not shifted). Never a color written per control. It has no title and no close button. It is for detailed style editing only, and it scrolls up and down, never sideways (the content is `overflow-x-hidden`). Sections, in order:
  1. View, its rows first, then two folders. The rows: Outlines (the outlines' checkbox, then a plain number box for the width, 0.25 to 3 in steps of 0.05, default 1 (the automatic width), clamped to that range; while the checkbox is off the number is dimmed and disabled, keeping its value; shown for every file). Then Axes, a checkbox that shows or hides the a b c triad on the page and in the PNG and SVG exports (an export has the triad exactly when the page shows it). Axes, like the rest of View, is not remembered: a page load starts with it on. Then the **Visible boxes** folder, collapsed by default, holding two plain checkbox rows, **Unit cell** and **Display box**, each on its own row with its full words, which show or hide the unit cell and the display box (neither is remembered).
     **Visible objects** is a Tweakpane folder after the Visible boxes folder, collapsed by default, holding three plain checkbox rows, Atoms, Bonds and Shapes, each writing its own signal (showAtoms, showBonds, showShapes). Bonds off hides every bond on the page (the displacement arrows are not bonds and stay on); Shapes off every polyhedron and cluster shape. Both are on show or hidden for the page and the PNG and SVG exports alike (an export has them exactly when the page does), and a hidden object cannot be picked. None is remembered: a page load starts with all three on. The row eyes in the Atoms, Bonds and Shapes sections are unchanged and independent: the Show ticks hide the whole layer, and ticking them back restores what the eyes show. The folder starts collapsed; its open or shut state is kept as other folders' is.
     **Summary.** Each folder's header shows its summary at the right, condensed (the adapter's `summary`, drawn by `data-summary`), and follows the ticks live, open or shut. Visible boxes reads "Unit cell · Display box" when both are on, the one that is on, or "None". Visible objects reads the shown items joined by " · " in their order ("Atoms · Bonds · Shapes" when all are on, "Atoms · Shapes" with Bonds off), or "None". The header's layout (style.css, `.tp-fldv_b[data-summary]`) gives the title its natural width (it truncates only when it alone is wider than the header), then an 8 px gap, then the summary, which fills the rest and is right-aligned; the summary truncates with an ellipsis only when the rest is too short. The summary is in the condensed face. Measured at 1280×800 with the dock open, light and dark, both folders' full summaries fit with no ellipsis, and the title is not cut.
  2. Cell, Atoms, Bonds and Shapes, for a structure (a file compiled in the page), not for a ready-made scene. Motion follows Shapes, and only while a trajectory is on show (more than one frame; see Motion section below).
  On the New tab there is no file, so the dock and its edge tab are hidden.
  There is no Selection section; the details card shows the selection.
- **Push**: with the dock open on a wide screen (with a scene), the island layer ends at the dock's left edge (`inset: 0 var(--dock-reserved) 0 0`, where `--dock-reserved` is `var(--dock-width)` while the wide-screen dock is open with a scene), and the stage keeps its full size and moves left by half the dock's width (a transform: no resize, no refit, no change of zoom, picking maps through the canvas's rect), which keeps the structure centered in the part the dock leaves. Both slide with the dock over `--slide-duration` (200 ms, linear). The live triad is laid out with an inset of that half width, so it stays in view; exports have none and keep the full canvas. Nothing slides on load: `--slide-duration` is 0 until the first paint is done.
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
- **Clicking an object** does two things at once: it opens the details card (see below), and, if the dock is open, it opens and highlights the style folder that draws it, found by label for an atom and by rule index for a bond or polyhedron. On a phone only one sheet is open at a time, so there a pick shows the details card and the dock sheet closes.
- **Style rows** use stock Tweakpane, themed only by its variables, keeping the library's edges and folder rail. Every color row takes transparency: its picker has an alpha slider, and its hex is 8-digit (`#rrggbbaa`) at any alpha. Why: the format follows what the color styles, not its current value, so a solid shape can be made transparent.
- **Popups are opaque.** The pane is transparent, so the dock shows through it, but a Tweakpane popup (`.tp-popv`, the color picker) is a surface of its own: the dock's sidebar color, the panel radius and a shadow, never see-through. Why: a picker over the Cell rows or a shape folder must not show the rows behind it.
- **Rows before folders.** A section may mix rows and folders. A single setting is a row (Periodic is a row of ticks), not a folder with one field. A folder holds two or more fields (the display box's From, To and Reset). Rows come before folders in a section.
- **Cell order**: Periodic, then the Display box folder (the window; see "Style panel: the window model"). **Periodic** is one row with a letter and a tick box per axis, `a [✓]  b [✓]  c [✓]`: the letter then the box, right-aligned in a column on the same three-column grid as the display box's From and To boxes (the `checks` node, drawn by field-checks.ts); each tick keeps its own commit.
- **Periodic shows the resolved axes**: a config that leaves `cells.periodic` out shows the flags its structure file's pbc gives (reader contract R25), not unticked boxes. Ticking or unticking an axis writes all three flags into the config, so the file's pbc no longer decides that config's cell.
- **Changed values.** A value that differs from its default in scope shows a reset dot: a neutral (muted gray, not the accent) dot of about 6 px hanging in the row's left gutter, centered on the row. It is absolutely positioned, so it takes no room and no label moves. Its hit area is about 16 px, with the title and aria-label "Reset to default". A press restores the default as one undoable commit, through the same path an edit takes (field-reset.ts). Scope: atom color and radius (label and element), every rule's color (the dot removes it, so the rule follows the scheme), the outline width (1). Not user-added rules, visibility, text or toggles. Fields keep their stock size and widths; nothing reserves room for the dot.
- **Cluster folders** (Shapes): a ring or a molecule is one folder, titled by its atoms and member counts: "C, N 5–6-ring"
  for a ring of sizes 5 to 6, "C, H 4+-molecule" for a molecule with no upper limit (the kind word is the config's). Its rows are
  Kind, Atoms, Size, Window, Except, Color and Remove. **Size** is a range: two whole-number boxes with an en dash between them (`[ 5 ] – [ 6 ]`),
  the lower then the upper (min_size, max_size), from 3 up. The boxes are the Window row's number fields and the row fills the
  value column, from its left edge to its right edge. An empty upper box is no limit, a molecule's only. A reversed pair or a
  ring with no limit is refused with the config's message, and nothing changes.
- **Motion section** (a trajectory only): its header says Motion, and it is the last section of a structure tab, after Shapes. It is shown while the file is known to be a trajectory (its read has started, the player bar's loading state included), and is gone for a single frame or with no file; the player bar and the section come and go together. Its first row is **Loop**, the browser's end mode (see the player bar's End mode). The second is **Smooth playback**, also this browser's choice (see "Frames, not in-betweens"). The third is **Keep centered** (`motion.keep_centered`, build/config/config-edit-motion.ts): each frame is moved as a whole so that the reference group's center sits at the display box's center, so a molecule that drifts through a periodic box stays whole and in view (see "Keep centered" below). Then the open folder **Bonds over time** holds two controls that write `config.motion` (build/config/config-edit-motion.ts): **Hysteresis (%)** is a whole-percent number box from 0 to 20, default 5, written as a fraction (5 is 0.05); it is how far past a bond's form distance the bond must stretch before it breaks. **Ignore blips** is a whole-frame box from 0 to 20, default 3, Both have the reset dot. The two overlap: the debounce alone already hides a one-frame flicker, so a hysteresis of 0 with a debounce of 0 is the only setting that shows every flicker. Why: the panel says what the bake will do, in the units a reader counts (frames and percent), and no more.
- **Drafts land where they will be.** An add row sits where its rule will be saved: a bond draft after the last bond rule, a polyhedron draft after the last polyhedron, a cluster draft after the last cluster. When added, it scrolls into view. On save (Add bond, Add polyhedron, Add cluster or Add style rule) it closes, and the new rule's folder is expanded, scrolled into view and focused, in its sorted place among the bonds (natural order of its pair name, see Labels). A refused save keeps the draft open.
- **Panel state belongs to its tab.** A fold (a folder open or shut), an unsent draft (the Add bond or Add shape row) and the Atoms filter are kept per tab (app/tab/panel-state.ts). A fold or a draft made on one tab is not on another; switching back restores the first tab's folds, draft and filter as they were. Closing a tab drops its state. Section open state is browser-wide, not per tab (a preference).

## Undo and redo
- **Keys.** Ctrl+Z, or Cmd+Z on a Mac, undoes the shown tab's last config change. Shift with it, or Ctrl+Y, redoes it. There is no toolbar button for now. The keys do nothing while the focus is in a text field, a textarea or an editable area: the field's own undo works there. Why: a field's undo edits its text, and a config step under it would be a second change. The keys are listed in the keyboard help.
- **A step is one user commit.** Each change the style panel commits is one step: a color picked, a number or a choice entered, a rule added, removed or edited, Detect, and each Reset dot or Reset colors to scheme. A drag is one step, at its end, never one per frame (the panel commits a drag when it ends). Panel drafts (an unsent Add bond row, the Atoms filter) are not steps and are not undone.
- **The first step.** The history starts at the config as the file opened, with the detection lists it opened with. Undo cannot go before it.
- **Answers are inputs.** An answer that re-reads the file (a type map, a format, label elements) is not undone: the history starts again at the config the new load opens with. The saved type map's own Undo (the message line's action) stays as it is.
- **Routing.** An undo or redo is an edit like any other: it recompiles by its class (docs/design/session.md), so the changed inputs decide what reruns: a color change keeps the baked bond pairs, and a window change that alters the bake rules requests a new bake. A revisited tab keeps its history; a closed tab drops it.

## Bottom right: the corner island
- **Desktop**: `[details | ?]`.
  - details: Lucide `Info` icon, key `i`; it opens and shuts the details card. (Not `Shapes`: Shapes is a dock section.)
  - ?: the keyboard help popover.
  When the dock is open, the island moves left of it, with the dock's width and no gap (its right edge is the dock's left edge).
- **Details card**: the selection's details (the old info card), floating above the corner island. Its right edge is the island's, open or shut, and it slides with the dock over the same 200 ms. A pick opens it.

## Phone (640 px wide or less)
The phone width is `PHONE_MAX_WIDTH` in web/src/view/page/layout-modes.ts; the page's layout is `html[data-mode="phone|wide"]`, which follows it. The CSS literals of the phone and the wide rules are checked against that constant by tests/react/test_ui_breakpoints.py.

- The bottom-right island sits level with the bottom-left lens row: `[details | customize | ?]`.
  - customize (Lucide `SlidersHorizontal`) opens the dock as a bottom sheet.
  - The edge tab is hidden.
- The details card and the dock are bottom sheets above that row. Only one is open at a time. A tap on an atom opens the details card.
  Both are the `.sheet` class (web/style.css): one box, inset by the gutter, with a drag that pans the sheet and never the stage.
- There is no horizontal page scroll. The lens row (folded or not) and the corner island never overlap.

## Opening files: one switch
- One flag, `allowOpen` (web/src/app/shell/open-files.ts), turns these on and off together:
  - the (+);
  - the start screen's Choose a file… button and drop hint;
  - accepting dropped files (no drop outline when off).
- It is off by default on `gemmy view` and `gemmy serve` pages and on for the hosted site. `?open=1` turns it on and `?open=0` turns it off. Why: opening other files is a back door, not the page's job.
- On a serve page, the (+) opens the start screen without the address box, since a serve page has no address loader.

## A file whose name does not say its format
- A dropped or chosen file is first sorted by its name: a sidecar (`.toml` or `.json`, gzipped or not),
  a binary trajectory (`.dcd`, `.xtc`, `.trr`, see below), or a structure whose name a reader takes (read/structure/readers.ts). With no structure in the batch, its sidecars open as scene tabs. A file that is none of these (`traj.atom`,
  `run.out`, `frames.txt`) is **not refused**. The page asks what it is.
- **Where:** the Open card folds into the file row (the section below), reading "Format unknown · 1 KB", and the format
  card follows it, titled "Choose its format". Its description says the name does not say, and what the first lines
  point to ("From its first lines, it is likely LAMMPS dump."), or that they do not either.
- **What:** one stock shadcn `Select` of every format the page opens (the fastatoms formats and PDB, GRO and TPR, which chemfiles reads: read/structure/readers.ts, `OPENABLE_FORMATS`), each with the file names it takes muted after it
  ("LAMMPS dump (.dump, .lammpstrj, dump.*)"; the same names pick a format from a file's name, read/structure/readers.ts),
  then a stock `Button`, Open. Cancel is the card's own button, in the cards' Cancel style (no shadow), and the tab stays, saying the file was not opened.
- **The guess:** the select starts on the format the file's first lines point to, read from the head as the
  trajectory detection does: `ITEM:` means LAMMPS dump, and a bare count line means extended XYZ. A PDB is told by its record names (`CRYST1`, `ATOM`, `HETATM`, `HEADER` at a line's start), a GRO by its layout (title, atom count, fixed-column atom lines, box line), and a TPR by its first bytes (an XDR string "VERSION "): read/structure/chem-sniff.ts. With no guess it
  starts empty and Open is disabled. The guess is only preselected; the file opens when the user presses Open.
- **After Open:** the file reads as that format, and everything after is as if its name had said so (types card,
  trajectory, player). If the chosen reader fails to read the structure, the format card stays open, naming the file, the chosen format and the reason, so the user can pick again. Scene and config errors go to the Open card.
- The choice is not remembered; the next unknown file asks again.
- Why: real files carry names gemmy cannot know (LAMMPS writes whatever the input script says), and refusing them as
  "not a scene" is wrong. The user knows what the file is, and the content gives a good default.

## A PDB, GRO or TPR on its own
- A `.pdb`, `.ent`, `.gro` or `.tpr` file opens as a structure tab. chemfiles reads it, a roughly 1.94 MB module, loaded on first use by a chemfiles read. A PDB or GRO of unknown name is found by its content and offered on the format card.
- The atoms are at the file's positions in the file's cell (CRYST1, or the GRO box line). A file with no cell opens in a made-up box (next section).
- An atom's element is the PDB element column when it has one. Otherwise (a GROMACS PDB, every GRO) it comes from the atom name: the first letter, so `CA` in a protein is carbon and `OW`, `HW1` are oxygen and hydrogen; a two-letter element only for a single-atom ion (`NA` in residue `NA`, or `NA+`, `CL-`).
- A TPR (GROMACS run input, binary) gives one frame: its atoms with their names, elements (from its atomic numbers), residues and its box, at its own positions.
- A PDB or GRO that holds more than one frame (GRO frames back to back, PDB MODEL blocks) is a trajectory: the tab shows frame 1, the player bar appears, and the frames are read from the file itself, which is its own topology, as an XTC's are ("A binary trajectory" below). Every frame must have frame 1's atoms (R16): a frame with another atom count fails the read, naming the frame and both counts. A file of one frame stays a structure. Dropped with a DCD, XTC or TRR, the PDB or GRO is only that file's topology, and its frames after the first are not read.
- The format card does not list DCD, XTC or TRR: they are found by their first bytes, have no atoms of their own and need a topology dropped with them (next section), so there is no one file to choose a format for.

## A structure with no cell
- A structure file with atoms and no cell whose positions are Cartesian (an XYZ with no `Lattice`, a PDB with no `CRYST1`, a GRO, a DCD with no cell) opens in a made-up box: axis-aligned, around the atoms' extent with 2 Å on every side, periodic on no axis (reader contract R27). There are no periodic images and no bonds across the box.
- A file whose positions are fractions of its cell (a POSCAR, XDATCAR or CIF) with an all-zero cell is refused, since its positions have no place to go (R27); it gets no made-up box.
- The details card says "No cell in the file: shown in a non-periodic box around its atoms." in the notes the page already shows (as it says a cut last frame). No other text changes.
- The unit cell starts hidden when no axis is periodic, and View → Visible boxes → Unit cell still shows it. Loading a structure with a periodic axis shows it again, unless the user had hidden it.
- A file with no atom and no cell is still refused.

## A binary trajectory (DCD, XTC, TRR)
- A dropped `.dcd`, `.xtc` or `.trr` (its name picks it; its first bytes say its format) needs its topology: the one other structure file dropped with it (POSCAR, XYZ, CIF, LAMMPS data, PDB, GRO or TPR) pairs with it, and is not a tab of its own. Dropped alone, its tab says the file has no atom names or elements, and names the files that give them. A count that differs from the topology's is named with both counts.
- Frame 1 is read by a worker, and the tab compiles the topology's atoms at frame 1's positions. The rest of the file is read as a text trajectory is: the player, the bake, the readout.
- A cut last DCD frame is dropped with the note "N frames kept"; a cut XTC or TRR is not noticed, since the format does not say how many frames it holds. An XTC keeps positions to the writer's precision (0.01 Å above nine atoms).
- A gzipped binary file is not read: its tab says so. Other formats are not read.
- A trajectory with no cell (an all-zero cell) opens in a made-up box around frame 1's atoms, the same box for every frame (next section).
- Why: a binary file has no atoms of its own, so its atoms come from the topology the user already has.

## Start screen: the Open card's words
- On a page that compiles, the Open card is titled "Open a structure", with one sentence: "Choose a file or drop it anywhere; add a gemmy config if you have one." Under it, a list of the formats the page reads, grouped by kind: a small muted label column ("Structures", "Trajectories", "Scenes") and the formats of each kind on the right. The groups are data (the `groups` table in OPEN_COPY, web/src/app/react/home.tsx): a format is added by one line in its group, and a new kind is one more row.
- A page that only shows scenes keeps its one-line "Open a scene" card, with no list.
- Why: the list tells a user what the card takes before they choose a file, and the grouping keeps the three kinds apart as formats are added.
- The cards' Cancel is shadcn's outline button without its shadow (shadow-none), so it sits flat beside the filled Open.

## Start-screen cards: actions in a footer band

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
- While a structure waits for its format, its LAMMPS type map or its label elements, the Open card is not drawn in full. It folds into one file row (a stock Card): the file's icon (the file island's `FileBox`), its name (truncated), and under it, muted and small (`text-xs`), its format and size as an attachment row writes them ("LAMMPS dump · 1 KB"; "Format unknown · 1 KB" while the format card asks; the format is the one chosen on that card, else the one the name takes), and at the right end a ghost "Change" button (aria-label "Choose another file").
- "Change" does what the asking card's Cancel does: the load stops and the full Open card comes back.
- The prompt appears below the row. The type map prompt focuses its one text box.
- A file whose name does not say its format is asked for its format first (the section above), in its own card.

## LAMMPS type map card
- The card names the file's unresolved types in one text box, "Elements, in type order" (`type-list`). Focus goes to it when the card appears. Its placeholder is the file's first types' elements ("Fe, O, H" for three; "Fe, O, H, C, N, …" from six on).
- The box is forgiving (app/react/type-list.ts): brackets, braces and quotes are ignored; commas, semicolons, spaces and newlines all separate names; `n:` or `n=` before a name gives that type number (`1: Fe, 2: O`, `1=Fe 2=O`, `{1: 'Fe', 3: 'H'}`); otherwise names fill the unresolved types in order. A Python list such as `['Fe', 'O', 'H']` reads as its names.
- Under the box, one small chip per unresolved type (`1 Fe`, `2 O`), and after its name the type's atom count in the frame read, muted (`1 Fe · 4,096 atoms`, `2 O · 1 atom`; `1 · 2 atoms` while the type has no name; locale digits, "atom" for one). The prompt lists only the types the frame read uses, so no type shows 0. A file that can hold several frames (a dump, extended XYZ, XDATCAR) adds one muted line under the chips, "Atom counts in the frame shown.": the counts are of the frame shown when the prompt appears: a single read of a file that holds several frames counts its last complete frame (reader contract R4), and a dropped trajectory counts its first frame, the frame it opens on. A one-frame data file has no such line. A name that is not an element is a destructive chip, and one `text-sm` line says why ("Qq is not an element"). A count mismatch is one muted line ("3 types, 2 named"). These lines are the Apply button's description: Apply stays disabled until every type has an element, and screen readers hear why.
- A copy icon button (aria-label "Copy the list") copies the list in type order ("Fe, O, H"); "Copy as config" copies the `[types]` table of a gemmy config (`1 = "Fe"`, one line per type). Both are ghost buttons. Copy the list sits beside the text box; Copy as config sits under the chips and validation messages, next to Import file.
- "Saved" is a dropdown next to the form, shown only when at least one saved map exists. Each saved map is a submenu with Use (fills the box with its list), Rename (a dialog) and Delete; the menu ends with "Export file…".
- "Import file…" is a small ghost button under the box, shown always, so a presets file can be imported with no saved map (the menu would not be there). Its refusal reason is shown under the box.
- The box starts with the prompt's draft (the text of a failed apply), else with the first saved map that matches the file. A mass guess is not made: the repo has no table of atomic masses.
- Apply saves the map under the file's name as before. The card has no Cancel: the file row's "Change" does the same.

## Names and colors of atoms
- An atom's species label as written (`C_dna`, `H1`) is its identity everywhere: styles, bond, shape and ring rules, the Atoms section, the readout, selection and search. A rule for `C` does not match `C_dna`.
- The element is used only for chemistry defaults: default color and radius, and automatic detection (bonds, polyhedra, rings). Detection emits its rules by label (by element where an element has several labels), and a ring rule's sizes are written as a range ("C_dna 6-ring", "C,N 5–6-ring").
- Color scheme: Auto gives crystals (periodic structures with no residues) VESTA and molecules (no periodic axis, or residues, as a PDB or GRO has even with a box) Jmol; the Atoms section's "Color scheme" row lists Auto, then every scheme in the registry (`web/src/build/schemes/registry.ts`) in its order. The tables are the JSON files in `src/gemmy/schemes/`, read by the page, the compile and the Blender render. The choice is the config's `[scheme]` table (see Colors below); the browser only remembers the last choice for the next new tab, and a stored value that names no scheme is Auto.
- Automatic shapes:
  - Polyhedra for crystals, rings for molecules, colored by the center atom (a ring: its first atom label): a shape rule sets no color, so it follows.
  - Solid (alpha 1).
  - A detected polyhedron sets `hide_covered_bonds`, so the center atom and the bonds the shape covers are hidden while it draws.

## Condensed type in the style panel

The style panel's row labels (its left column: "Color scheme", "Metal pairs", "Hysteresis (%)", "Hide covered bonds") and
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
  column, else the guess from the atom name (read/binary/element-guess.ts). `labels.elements` is written when the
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
    99,950 whole ("120k"), and from 999,500 it is in "M" ("1.2M"), with one decimal below 99.95M. One atom and one label are singular. The header's
    tooltip gives the exact text, "19,385 atoms in 86 labels". Bonds and Shapes headers keep their plain count. The panel counts every atom
    of the file, an atom far outside the cell (not drawn, left out of the neighbor search) included, and the atom count the page
    reports while loading is the file's.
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
Bonds                                   4
  [ Elements | Labels ]
Elements tab:                           Labels tab:
  ▾ ● H–O   0.4–1.2 Å   👁              ▸ ● HW1–OW   0.4–1.0 Å  👁
      Window   [0.40 — 1.20]            ▸ ● HW2–OW   0.4–1.2 Å  👁
      Except    [HW1]
      Color    ●
  ▸ ● C–N   0.4–1.6 Å   👁
  ▸ ● Fe1–O · style     👁
```

- **Rules are additive.** Every geometry rule (a bond, a polyhedron, a cluster) draws what it matches inside its own window.
  An element rule and a label rule that match one pair both draw it, and so do two element rules whose windows overlap:
  there is no precedence, no first-rule-wins and no "mixed" mark. A label rule is a rule for specific labels, not an
  exception to an element rule; to leave an atom out of a rule, the rule's **Except** row says so.
- **Color:** a bond rule's, polyhedron's and cluster's Color row shows the color the rule takes when it sets none (a bond: its material's gray, as a bond by atoms has two colors; a shape: its center label's) and its reset dot removes the rule's own color. The Bonds section opens with the row "Color scheme [By atoms ▾]" (By atoms, Gray, White), on each tab. A bond rule's folder dot shows what is drawn: its own color; else, under By atoms, split down the middle, the first atom's resolved color on the left and the second's on the right; else, under Gray, the gray; under White, white. A pair with several rules on a tab (a hydrogen bond O···H beside the detected O–H) titles them with their windows ("H–O 0.4–1.12 Å", "H–O 1.5–2.2 Å"); a single rule keeps the bare pair name. A pair's rules stay in config order, so the newest is last of its pair. Each bond folder is keyed by its config index (so the rules of one pair never share an open state), and a saved Add bond opens, scrolls to and flashes the new rule's folder, not the old one. Polyhedron and cluster folders are keyed by index the same way.
- **Elements:** one folder per element-matching rule (a bond's two elements, a polyhedron's center and ligand
  elements), with the same fields as a label rule. It draws the pairs of every label of those elements.
- **Labels:** one folder per label-matching rule.
- **Except:** every geometry rule folder (bond, polyhedron, cluster) has an **Except** row, a text list of names
  (`HW1, Fe2`: labels or element symbols, as the config's `except` reads them), the atoms the rule leaves out. An empty row
  writes no `except`. An unknown name is refused with the config's message, and nothing changes.
- **Hide covered bonds:** a polyhedron folder has a **Hide covered bonds** checkbox (`hide_covered_bonds`). Ticked, the
  bonds between the polyhedron's center and its ligands, and the center atom, are hidden while it draws. Nothing is written
  to the bonds' own Visible.
- **Style rules:** a bond or polyhedron rule without a window is a style rule: it draws nothing and styles what the geometry
  rules draw (docs/design/cascade.md). It is in the same list as its family and tab, titled by its pair (a polyhedron's
  center) with "style" in place of the window ("Fe1–O · style"). Its rows are Radius, Color, Material, Style and Remove for a bond (Color, Material, Hide covered bonds and Remove for a polyhedron), and the eye on its folder row is its Visible; it has no Min, Max or Except
  rows. The draft folder, "New bond" or "New shape" with Polyhedron chosen, has an **Add style rule** button beside Add
  bond and Add polyhedron: it adds a style rule for the chosen names (a polyhedron's ligands are optional there). A
  cluster has no style rules. A style rule's folder is keyed by its config index, which follows the geometry rules' (the
  file writes geometry rules first, then style rules).
- **Tabs:** the Atoms, Bonds and Shapes sections show the same tab, and choosing it in one switches the others. With no
  tabs (every label its own element) each section is one flat list of all its rules. A pick that opens a rule's
  folder switches the sections to the tab that holds it, then opens and scrolls to it.
- **Config:** a rule's names are labels unless the rule says `match = "elements"`; then they are element symbols. One
  list of rules, one shape:
- **The tab you click stays put.** The three sections switch tabs together, so a switch in Bonds also changes Atoms
  above it. The dock's scroll is adjusted after the switch so that the tab bar you clicked is where it was on
  screen; the sections above may grow or shrink out of view.


```toml
[[bonds]]
a = "O"
b = "H"
match = "elements"   # every label pair whose elements are O and H
min = 0.4
max = 1.2
except = ["HW1"]     # the atoms this rule leaves out
[[bonds]]
a = "OW"
b = "HW1"            # a label rule (the default): draws beside the element rule, it does not replace it
min = 0.4
max = 1.0
[[bonds]]
a = "OW"
b = "HW1"            # no window: a style rule, every bond drawn on this pair is red
color = [1, 0, 0]
[[polyhedra]]
center = "Al"
ligands = ["O"]
match = "elements"
min = 1.5            # the Al-O window: every O within 1.5 to 2.2 Å of an Al
max = 2.2
hide_covered_bonds = true   # the Al-O bonds and the Al atoms are hidden while the polyhedron draws
```

- **Detection** fills empty lists, once. When a file opens and a kind's list (`bonds`, `polyhedra`, `clusters`) is absent
  from the config (no config at all, or a config that leaves the key out; an explicit empty list is the author's choice),
  the detected rules are pushed into it as ordinary rules: they are edited, removed and exported like any other, and have
  no automatic status, no origin icon and no reset dot of their own. Bonds are one rule per label pair (or element pair, for
  an element with more than one label); polyhedra, for a crystal, have `hide_covered_bonds = true`; rings, for a molecule,
  come as one rule per retained set, with its sizes as a range. A ring whose element has several labels matches by element instead of by label.
- **Detect:** the Bonds section's **Detect from radii** group has a **Tolerance** and a **Metal pairs** control, which read
  and write the config's `[detection]` table (`tolerance`, `metal_pairs`), and a **Re-detect** button; the Shapes section's
  **Detect shapes** group has the button alone. A press runs the detection again for that kind and replaces its list
  (the geometry rules of the bonds, or of the polyhedra and the rings) as one undoable edit, edited rules included;
  style rules stay (detection writes no style), and so does a cluster that is a molecule. There is no Clear: remove the rules, or undo.

## Colors: the config holds only choices

The config stores what the reader chose and nothing derived. One resolver exists in two forms: `styleOf(config, label, element, table)` in TS and `resolve_style(config, label, element, table)` in Python. Both read the same scheme tables and are used by the page, the compile and the Blender render.

- **Atoms**, per field (color, radius, visibility, representation, material): the label's own style (`elements.<label>`), else its
  element's style (`element_styles.<element>`), else the scheme's table (`scheme`), else `elements.default`, else the
  built-in style.
- **Shapes** (polyhedra, rings, clusters): a rule without `color` takes the resolved color of its center label (a cluster or ring: its first listed atom name, read as an element symbol for an element-matching rule).
- **Bonds** have their own color scheme, as atoms do: `scheme.bonds = "atoms" | "gray" | "white"` (absent: "atoms"). "atoms" draws each bond as two halves meeting at its midpoint, each half in the resolved color of the
  atom at its end (dashed and dotted bonds split the same way); "gray" draws it in the bond material's gray, "white" in white (1, 1, 1). A rule
  with its own `color` is drawn in that color; its reset dot removes the color, so the bond follows the scheme again.
  The Bonds section's first row is "Color scheme [By atoms ▾]", like the Atoms section's; it is per tab and undo,
  export and import carry it, as the `[scheme]` table is (export writes only its non-default keys).
- **Detection** writes rules (pairs, centers, windows, ligands, sizes), never colors.
- **The schemes** live in one config table, `[scheme]`: `atoms = "auto" | "vesta" | "jmol" | "modern" | …` (absent:
  "auto": VESTA for crystals, Jmol for molecules) and `bonds = "atoms" | "gray" | "white"` (absent: "atoms"). The table is per tab, and undo, export and import carry
  it. The per-browser choice only sets the scheme
  of a new tab whose config has none.
- **Reset dots** remove the reader's value, so the field follows the layer below again. There is no "automatic" set
  and no recoloring step: a scheme change only writes the `[scheme]` table.
- **The scene** carries a bond colored by its atoms as one primitive with two materials: `material_id` is the half at a and `b_material_id` the half at b (null: one piece), scene version 5. Dashes that cross the midpoint are cut there and each dot takes the half it is in, on the page and in the Blender render.
- **Decisions.** Undo covers the scheme like any edit (see "Undo and redo"). A config without `[scheme]` opens in Auto. The dummy X
  atom is the built-in gray 0.8. `elements.default` does not override a known element's scheme radius. Reset colors to
  scheme clears the bond and shape rule colors too. A bond rule's row dot is split in its two atoms' colors while the
  rule follows them (Bonds section).
- **Old configs** with written colors keep them as choices. "Reset colors to scheme" (Atoms section) removes every
  color from `element_styles`, `elements`, the bond and shape rules, once, for configs exported before this change.

## Style panel: the window model (Cell and Motion)

The panel's sections run View, Cell, Atoms, Bonds, Shapes, Motion: the Cell decides which atoms exist (what repeats and
what the window shows) before they are styled, so it comes right after View.

The unit cell and the display box are two outlines, two View ticks, in the Visible boxes folder of View: **Unit cell** (on by default; off
for a made-up box) draws one cell from the origin as today's cell box does; **Display box** (off by default) draws
the display box as a solid, lighter line (transparency, no dash), always, even when it is the unit cell. The Blender render draws the same two, from the render settings.
The made-up box's default hide happens when its structure first opens; a tab shown again keeps the tick as the user left it.

One rule decides which atoms appear where, for a structure and for every frame of a trajectory: **the box is a window,
and each frame shows what lies inside it.** Along a periodic axis the structure repeats forever, so the window shows
whichever copies fall inside it (a window of [0, 2] shows two periods; there is no separate supercell). Along a
non-periodic axis nothing repeats, so the window only cuts. An atom that walks out of one face of the window is no
longer shown, and its copy coming in at the opposite face is. The one exception: bonds and polyhedra still pull in
their neighbors just outside the window (one hop, as before), so nothing is cut in half. In a trajectory, the neighbors
pulled in are those frame 1 needs, plus the copies that wander into the window later, plus the atoms the window cut on
frame 1 along a non-periodic axis that walk in (shown while inside, with their bonds and polyhedra); a bond or polyhedron
that would need a neighbor no frame put there is left out on the frames that need it (the ragged edge).

One choice changes where a copy sits: **Keep molecules whole.** Off, each atom is placed on its own, so a molecule on a
face may show its parts on both sides. On, each molecule is placed by its center, so it shows whole on the side its
center is on. A molecule is a group of atoms joined by the scene's bonds (a protein chain is one molecule, not one
residue), else, when no bond joins any atoms, a residue the file gives (PDB, GRO, a DCD/XTC/TRR topology), else a single
atom. Whole molecules is on by default for a molecule (a file with no periodic axis, or with residues, the kind rule Auto colors use) and off
for a crystal; a config that sets it always wins.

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
  Loop                   ☑                      a per-browser preference, on by default; first row
  Smooth playback        ☑                      a per-browser preference, on by default; second row
  Keep centered          ☑                      motion.keep_centered; on by default for a molecule, off for a crystal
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
`display_box` (solid, lighter, off by default) draw them in Blender. The label column keeps no space after its text (Tweakpane leaves 16 px, which the CSS cuts to 0), so
"Color scheme" and "Hysteresis (%)" fit one line in the 272 px dock; "Whole molecules" is longer than the column and wraps.

Removed, because the window covers them: Supercell, Periodic images, Keep leaving atoms. The config says the same
(a contract change, done once on the Python side and the page):

**Keep centered** (a trajectory). A drifting molecule crosses the display box's faces, and under the window
rule its atoms then leave view or show as pieces at the opposite face. With Keep centered on, every frame is first moved so
that the reference group's center sits at the box's center, in fractional terms at (From + To) / 2 on each axis, and the
window then decides what is inside. The reference group is the largest molecule: the largest bonded component of the
scene's bonds (a protein chain is one molecule, not one residue), else the largest residue when no bond joins any atoms,
else every atom. In a solvated system that is normally the protein, and the water and ions move relative to it. The center
is the mean of the group's atoms with equal weights (no masses are used). The translation is a number per
frame (a three-component fractional vector, `FrameArrays.shift`, set by build/motion-compile/frame-shifts.ts from the center in build/compile/centering.ts), read by every use of the frame (point positions, the window scans); the
frame-1 scene is compiled from the moved frame 1. Toggling it recompiles like any Cell edit. The default follows the kind
rule Auto colors use: on when the structure has residues or no periodic axis, off otherwise. A PDB or GRO with residues defaults on even when its box is periodic. Whole molecules has the same default.

```toml
[cells]
periodic = [true, true, false]   # optional; default the file's periodicity (a made-up box: all false)
box = { a = [0, 2], b = [0, 2] } # the window, in fractions of the cell; a periodic axis left out is [0, 1], an open one is not cut
# whole_molecules left out: on for a molecule, off for a crystal

[motion]
hysteresis = 0.05
debounce = 3
# keep_centered left out: on for a molecule, off for a crystal
```

`cells.supercell`, `motion.images` and `motion.leaving` are gone (an unknown key is an error, as for any key).

## Behavior rules from the UI audit (owner chose 1–7)
1. **Escape order.** Escape first lets a focused editor handle it. Then it closes the open popup (there is at most one: the file list, the Export menu, the help or the playback speed menu), else the focused phone sheet. A further unhandled press clears the selection and pivot.
2. **Files remember their view.** Each open file keeps its own camera, selection and pivot. Switching back to it restores them, and picking the current file again changes nothing.

3. **Keep the selection after an edit.** After a live refresh or a style edit, the selected object is restored by its identity if it still exists. If it was removed, the selection and pivot are cleared.


4. **Phone sheets.** Both phone sheets (details and customize) have a visible close button and are non-modal. On a phone they start closed. Panel choices are remembered separately for desktop and phone.


5. **Copy link** is in the Export menu, so it exists only on a scene (the start screen hides Export); it includes that scene's current view and selection (see "Selection in the address" below).
6. **Last file.** Closing a file never strands you. With opening on, closing the last file leaves the New tab (see File island). With opening off, the last file cannot be closed.
7. **Touch targets, on touch only.** On a touch device (`@media (pointer: coarse)`, which covers phones and tablets), every visible action is at least 24×24 CSS px. The extra area may be invisible, so the controls look the same. Desktop sizes stay as designed.

**Selection in the address.** The page's address carries the selection beside the view, as `sel=`, after the view and a `&`: `#view=…&sel=<key>`. It is written only for a scene that has an address (its Copy link carries one: a `?scene=` or gist scene, a live page, a served structure), never for an embedded, dropped or local file, nor the start screen; those keep the view alone. The key names the picked instance by the stored refs of its points (`build/selection/address.ts`), and its format is frozen, because links depend on it: `atom <ref>`, `bond <ref> <ref>`, or `polyhedron <center ref> <name>`, where a ref is the point's stored `ref` as the user writes it (`5`, or `5+1_0_0`, the unit-cell atom and its image shift in whole cells). A bond's refs are written in the stored order of its two points, so a link written in the other order names nothing. A cluster (a ring or a molecule) and an arrow have no address: selecting one writes no `sel=`, and the address keeps what it had. The key is percent-encoded as a whole (`encodeURIComponent`: a space is `%20`, a `+` is `%2B`), so `atom 5+1_0_0` is written `sel=atom%205%2B1_0_0`. The address is written with the view by the same settle writer (`app/stage/share.ts`, about 200 ms after the camera and the selection stop changing), and Copy link includes the selection. Opening an address with `sel=` selects that instance once its scene is shown, as the view is applied (`app/stage/stage.ts` openScene). The decoder takes the first record in pickable order whose stored refs match, so a link to a periodic copy (`5+1_0_0`) reopens on that copy and not on the atom's first image. A key that matches nothing in the scene (the atom was removed or renamed, never there, or an image that is not drawn) selects nothing, silently: no error, and no nearest polyhedron either. Two rules on one pair give two bonds with the same refs; such a key resolves to the first of them, so a link to the second one opens on the first, and the second cannot be selected from its link.

**A selection that is not drawn.** The selection is a live entity (its collection, its entity and the instance the user picked), not a drawn object. It stays through frames, edits and a new scene. When the entity is not drawn (a trajectory frame without that bond, a rule hidden, the atom filtered out), the card stays open and says so ("Not drawn on this frame. It is selected, and shows again where it is drawn."), with no View buttons, and nothing is highlighted. When the entity is drawn again the card and the highlight come back; when only another image of it is drawn, the selection moves to the first of those, and the address is written for that image. The last address written stays while the selection is not drawn.

## Deferred (not now)
8. **Keyboard access**, for another day:
   - tabs as a WAI-ARIA tablist and the view controls as a toolbar, with arrow navigation within each;
   - a keyboard object finder that picks by species label or reference;
   - scene shortcut keys scoped to the focused scene.

## Capture mode

`?capture=1` (read once, in `web/src/view/page/capture.ts`) shows the stage alone, for scripts and tests. The overlay is not mounted, so
there is no top bar, file island, toolbar, message line, dock, edge tab, corner island, details card, lens row or start screen;
the page's keyboard, picking and file openers are off; `data-dock` is always `shut`, so the stage is never moved for a dock; the axis triad is not drawn (the page or the PNG); and a scene shows no
selection highlight. The page still loads a scene the usual ways (embedded, `?scene=`, a structure with config). In this mode
`window.gemmy` exists (`web/src/app/shell/capture-api.ts`, a facade over the view signals and `app/shell/export.ts`; not installed otherwise):

- `ready()`: resolves when the first scene is shown, the page has revealed itself and one frame is drawn.
- `openExample(name)`: opens a gallery example as its card does and resolves once it is drawn (a hosted site's page).
- `set({ atoms, unitCell, displayBox, axes, outlines, outlineWidth, theme, transparent, view })`: sets what is given and requests a render. `theme` is
  `"light"` or `"dark"`, `outlineWidth` is a number from 0.25 to 3 (clamped), `transparent` removes the page background, `view` is the encoded pose text that `state().view` returns, without the `#view=` prefix.
- `rendered()`: asks for a frame and resolves after it is drawn.
- `export("png" | "svg", options)`: the picture, not downloaded: a `Blob` (PNG, 2x the stage; `options.transparent`, default true)
  or the SVG text. The config and settings exports are not in the API.
- `state()`: `{ atoms, unitCell, displayBox, axes, outlines, outlineWidth, theme, transparent, view, size }`.

## Drawing atoms and bonds

The viewer draws atoms and bond dots as ray-cast spheres and solid or dashed bond pieces as ray-cast cylinders.
These impostors are the default in perspective and orthographic views, for still structures and trajectories.
They keep smooth silhouettes at every draw level. The Outlines control also applies to atoms and bonds. Moving
quality hides outlines and can lower the pixel ratio. Polyhedra, clusters, and arrows use mesh geometry.

## Turning, panning and zooming a large structure
The view follows the hand however many atoms there are, with the same *moving* quality as a scrub (Player bar,
"Scrubbing a large structure"): no outlines, a further step down after
5 frames over 50 ms, full quality 150 ms after the last move. A structure changes quality only while its full frames miss the
screen's pace: a median interval of at least 1.5 screen frames (25 ms at 60 Hz), and never under 16 ms, decided again from each
new measure. Why: the old 16 ms test equaled one 60 Hz frame, so every structure counted as slow.
- **What counts as a move**: the user's own hand only: a drag that turns or pans, the wheel or a pinch that zooms, and
  any held key or button that moves the camera (the fly keys WASD and Q/E, the arrows, `[` and `]`, the toolbar's turn,
  pan and zoom buttons). A drag counts from its press to its release, like a held slider; a click on the stage counts
  too, so the first 150 ms of a double-click's glide draw moving.
- **What does not**: motion the page makes by itself. A glide (a view button, a double-click, a fit or reset) and a
  playing trajectory use the full draw level. Atoms and bonds use the same ray-cast surfaces at every quality level, in both projections.
- **Turning while a trajectory plays**: the hand wins. While the user drags, zooms or flies during playback, the stage
  draws in moving quality and the play head keeps playing at its clock; 150 ms after the hand stops, playback is full
  quality again. The details card follows the Readout rule, as without the drag.
- The page shows the level as `html[data-quality="full|moving|moving-low"]`, for the tests.

## Player bar (a trajectory)
A file with more than one frame (docs/plans/motion.md) gets a player bar. A file with one frame has none, and nothing else on the page changes for a trajectory.

- **Where**: an `.island` at the bottom center, level with the lens row and the corner island, between them, `--gap` from each, and never overlapping either. It keeps its center in the part of the page the dock leaves (it is in the island layer, which ends at the dock), so it slides with the dock. It grows to fill the room between them, up to 560 px, and the slider takes what the other controls leave. Why: a run of thousands of frames needs a long slider to scrub. When that room is under 320 px (a narrow window, or the dock open on a small screen), the bar moves above the bottom row, as on a phone.
- **What, left to right**: play/pause, the speed, the slider, and a frame stepper on the right. Play goes first, as in every player, and it is the heavy control: a filled Lucide `Play` / `Pause` at 18 px in the text color, in a 36 px box. A divider, the islands' own `Divider` (the lens row's, a 1 px `bg-border` rule that stretches to the row less its `my-1.5`, with the island's gap and its `mx-0.5` on each side), sets play apart from the rest: play is the main action, apart from the settings and the run. Speed sits next to the divider, as a setting of play: a ghost button with the speed (`1×`) in a 36 px box, opening a stock `DropdownMenu` upward (0.05×, 0.1×, 0.25×, 0.5×, 1×, 2×, 4×). The slider (stock shadcn `Slider`) takes the room that is left, with the bar's gap on each side. The stepper is one compact control: a frame back (Lucide `UndoDot`), the readout `k / N`, and a frame forward (Lucide `RedoDot`), with the frame number between the two, since stepping changes that number. The step buttons hug the readout: 24 px boxes with 13 px outline glyphs in the muted text color, the full text color on hover and focus, and 36 px on a coarse pointer (`pointer-coarse:`). They are disabled at the first frame and at the last frame that has arrived, and held they repeat after 400 ms, every 80 ms, as a held key does, with the tips showing `,` and `.`. One row, one center line, as every island; the bar is 44 px tall.
  - The readout's width is its text, with no reserved room: the buttons hug the number (see Readout).
  - Tightened (before → after): the speed box 44 → 36 px (its `0.25×` label is 32 px, so the box is fixed and does not jitter); the slider's margin 8 → 4 px each side; the step boxes 36 → 28 → 24 px, glyphs 15 → 14 → 13 px; the readout reserves no room (its width is its text), so the buttons hug the number; the stepper's width, from the step boxes and the readout, is 103 → 80 px at N = 5 and 146 → 123 px at N = 4001 (the readout 43 → 32 px and 86 → 75 px).
  - Why speed is at the edge and not in the stepper: it is set once and then left, while the frame number changes at every step, so the frame number sits with the steps.
- **Slider**: the whole run, from the first frame to the last. The play head is a thin vertical line across the track in the text color (a timeline's playhead, not a round knob), 3 px wide and 16 px tall, with the slider's own focus ring. It is hidden (opacity 0) until the pointer is over the bar or the slider, while the slider is pressed, when the thumb has keyboard focus, and always on a touch screen; it fades in and out over 150 ms, and not at all under reduced motion. Why: the played range already shows the position, and the handle appears when you reach for it. The pressable area is the bar's row, 36 px tall, not just the thin track: a press above or below the track, within the bar, seeks there, with the pointer cursor over the whole area; presses past the ends clamp to the first and last frame. The play head's grab area is 19 px wide (37 px on a coarse pointer) and 36 px tall; a press on it grabs the thumb and never jumps the head: a drag moves the head by the pointer's movement from the press, and a press with no drag leaves it where it is; while the pointer is down on the slider the line is 4 px wide and 20 px tall, with the stronger halo, and the cursor is a grabbing hand (a 100 ms transition, none under reduced motion). Its ends sit on the track's ends (the slider's margin, not its padding, is the bar's inset). The play head is a time, not a frame number, so the thumb moves continuously while playing; a press or drag puts it on the nearest whole frame, so it steps from frame to frame under the pointer. While dragging, the stage draws the frame nearest the head, the one a release lands on, so letting go never moves the atoms; only playback with Smooth on draws between frames. A release or a click lands on the nearest frame, so a paused head always sits on a frame (see "Frames, not in-betweens"). The part played so far is the range, in the primary color (neutral, see Accent), and the play head, in the same color, has a 1 px ring of the bar's surface and a thin, diffuse shadow (`0 0 4px` at about 18% black in light and 38% in dark, `--playhead-shadow`), with no hard edge, so it stands out on the range, the buffered part and the track; while the pointer is down it gets a touch more (`--playhead-halo-strong`, still soft); the part read but not yet played is the buffered color, and the part still loading is the track's (like a video player's buffered bar). Dragging past what is loaded holds the play head short of the loaded end until more arrives (see Streaming). Scrubbing pauses a playing head while the pointer is down, and release resumes it, as a video player does; a release on the last frame with Loop off stays paused, since playing on would stop at once.
- **Scrubbing a large structure**: the play head follows the pointer however many atoms there are. While the slider is
  pressed, or the head moved by a seek, a step key or a drag within the last 150 ms, the stage draws in its *moving*
  quality: no outlines. Colors, sizes, which pieces show, and the
  frame drawn stay exactly those of full quality: only the drawing is simpler. 150 ms after the last move the full
  quality comes back in one frame. If moving frames still take longer than 50 ms each for 5 frames in a row, the stage
  steps down once more (pixel ratio 1) for the rest of that scrub, and the structure remembers it,
  so its next scrub starts there. Each scrub draws the frame the head is at when a frame starts, never the ones it
  passed. Work that only matters at rest waits for it: while the slider is held, the details card stays as it was and
  is brought up to date when the slider is let go; the polyhedra's bounds wait for full quality. A seek, a step or a
  pause shows its card at once, as the Readout rule says. A structure changes moving quality only while its full frames miss the screen's pace (a median interval of at least 1.5 screen frames, and never under 16 ms), decided again from each new measure. Why: the old 16 ms test equaled one 60 Hz frame, so every structure counted as slow. Playback uses the full draw level.
- **Readout**: `k / N`, counting from 1, the frame zero-padded to the digits of N (`0972 / 4001`, `1 / 5`; while reading, to the estimate's digits), the leading zeros dim, in the muted color of the total, so the number reads as 972 at a glance; in tabular figures. Its width is its text: the padded label is the run's width, so the stepper hugs the number and never jumps. No word "frame": the bar is a player, and the number beside its slider reads as the frame. Its screen-reader name and its title (hover) say `Frame k of N` (unpadded), plus `timestep t` when the file gives timesteps. While the file is still being read, N is the estimate and shows as a plain number (`0972 / 4001`, no tilde or other mark), and the name says `Frame 972 of about 4001`; once the file's exact count is known (its frame index, or the read's end) the name says `of 4001`. Percent is not shown: the slider already shows the share. While playing, the shown frame changes at most every 160 ms (about six times a second), so a number that changes thirty times a second can be read; paused, stepped, seeked or dragged, it shows the exact frame at once. While the frame is still being decoded, the readout keeps the head's frame and mutes its digits and timestep, and the details card shows a muted waiting message in place of measurements. The readout returns to normal on the tick that draws the head's frame. The card refreshes on that tick if the slider is free, or waits for release. While playing, the fast digits are muted: the last one at 1×, the last two at 2× and faster, counted among the significant digits (none for a run under ten frames). A digit that changed while playing keeps its old glyph in its slot, fading out over 140 ms, as a CRT's phosphor does (the afterglow softens the change; none under reduced motion, and no width change). Why the throttle and the afterglow: the frame should be readable while the head moves, as a video clock's is.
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
  file's frame count is not known until the binary reader opens it, which can take a while, and the bar should say the file is being
  read rather than show nothing.
- **Streaming**: while the file is still being read, the run's end is an estimate: the file's size divided by the bytes
  per frame so far, where the bytes are those the frames read so far end at (the worker reports them with each batch,
  and they trail the read, since frames come in batches). Frames are parsed a little behind the bytes read, so the share
  of the file read runs ahead of the frames; the bytes per frame do not, so the estimate stays steady. A gzip file has no
  byte count to set against its size, so there the frames read so far divided by the share of the file read stands in.
  The estimate is never below the frames read. The slider and the readout span that estimate, and the part read so far
  is the buffered range. Read frames are playable and seekable while their exact blocks compile. The readout shows the estimate as a plain number, with no mark, and the name says "about". A plain
  file's frame index (docs/archive/motion-log.md §11.3) gives the exact count within a second or two of the drop: the estimate is then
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
  the head waiting while the arrivals refill two batches after the frames ran out; how long that takes is the read's pace,
  so a stall has no fixed bound.
  The measured arrivals behind these numbers are in docs/archive/motion-log.md §11.7.
- **Exact blocks** ([R61.13](plans/phase-4-contract.md#r6113-play-and-seek-before-exact-compilation)): the rail shows
  unread frames in the track color, read frames in the buffered color, and installed exact blocks in a stronger shade.
  Workers compile fragments in parallel, so several exact blocks can grow at once anywhere within the buffered range.
  The primary played fill overlays these shades. Play and seek follow the Streaming limit as soon as frames are
  available. Previous and Next step through read frames. On a seek or scrub, the next animation frame draws the
  requested positions with the layout and records already on stage. The destination's exact layout takes over after
  the draw when its records and layout are ready. When the
  coordinate window has evicted the target, the nearest retained positions draw until the window decodes it. In ordinary
  playback outside exact blocks, bonds and shape corners follow atom references from the preceding exact frame, or frame 1
  if no exact block precedes it. Keep centered uses the borrowed record frame's centering translation. The worker
  prioritizes the fragment under a seek or just past the head. An edit keeps the old exact block playable until its
  replacement arrives.
- **Edit preview** ([R61.12](plans/phase-4-contract.md#r6112-provisional-edit-frames) and
  [R61.14](plans/phase-4-contract.md#r6114-provisional-frames-keep-compatible-held-decisions)): a geometry edit can
  show a provisional picture of the current frame while its exact replacement compiles. It keeps the earlier
  frame's compatible held decisions when available. The preview adds no exact shading and is discarded if the
  head leaves the frame.
- **Bonds and shapes arrive**: installing exact blocks preserves the camera, zoom, and framing. As records arrive,
  bonds, shapes, and images update in place without moving the cell box or axis triad for the same frame.
  The first showing of a file and the user's fit or reset can refit the view. Browser test:
  `web/e2e/trajectory.spec.ts`, "the whole-run scene moves nothing the eye sees".
- **Read error**: a read that fails before its first frame (or a motion that cannot be built) keeps frame 1 on the stage, with
  the player gone, and says so on the message line, naming the file. A read that fails after frames were accepted keeps those
  frames loaded and playable (the run settles at its published count), and the message line says the file could not be read
  in full, with the reason (phase-4 contract R25.2).
- **Keys**: Space plays and pauses, and `,` and `.` step one frame back or forward (as in video players; the step buttons do the same, with the tips showing these keys). The keys work while the focus is not in a text field or on a control that takes Space. They are listed in the keyboard help. At the first frame going back, or the last loaded frame going forward, a step does nothing, as the disabled step button does, and a playing head keeps playing. Why the step buttons: trajectories are inspected frame by frame, as in OVITO and VMD. The arrows keep turning the view. Why: a trajectory is still a structure to turn, and the arrows are the turn keys everywhere else.
- **End mode**: **Loop** (Motion section, first row): a checkbox, on by default; off stops on the last
  frame and pauses; kept per browser. On, playing past the last frame starts again at the first; off, Play then starts
  again at the first frame. While the file is still being read, both hold at the loaded edge (see Streaming); the setting
  acts only once the read has ended. It is a preference of the browser, not a config key: it is not in the config, the
  export or the undo. Playback runs forward only.
- **Phone**: the bar sits above the bottom row (the lens row and the corner island), the page's width inset by the gutter, and a sheet opens above the bar, so it never covers it. There is no horizontal page scroll.
- **Frames, not in-betweens**: two questions are kept apart: which frame is current, and how the stage is drawn
  between frames.
  - **The current frame is always a file frame.** During playback and at rest it is the frame at or before the play head.
    During a drag it is the nearest frame the streaming hold allows. The readout `k / N` follows the head. Previous and Next,
    the details card, picking and the exports use the view's committed sample. Bonds, polyhedra,
    clusters and images change at frame boundaries. Before exact coverage arrives, the displayed records can come
    from an earlier file frame.
  - **A paused head lands on a file frame.** Pausing, stepping, a release or a click on the track all land the
    head on a frame without interpolation. If exact records or target coordinates are pending, the stage uses the
    fallbacks above. A pause draws the next frame while the thumb settles **forward**, up to the last frame the
    hold allows. A release or click settles on the **nearest** permitted frame. A head exactly halfway goes forward.
    A press and release without moving the thumb does not settle. Pressing the slider interrupts a settle.
    The thumb eases to the destination over 120 ms (at once under reduced motion). The stage, readout and card
    use the destination frame while it eases. A step goes from that frame.
  - **Smooth playback draws between frames.** While playing with Smooth playback on, positions interpolate between frames
    k and k+1 at the head's time (the effective sample; where the cell changes between the two frames, the stage holds frame
    k). During playback, the renderer draws at an even division of the screen refresh rate that it can sustain
    (on a 120 Hz screen at 1×, 120, 60, 40, or 30 Hz). Every draw interpolates from the running play clock.
    Five consecutive draws over budget step down one rate. Thirty consecutive draws using less than 80% of the
    faster rate's budget step back up. The rate stays at or above the content rate when the screen supports it.
    The draw rate holds its current setting after three reversals within eight seconds. A change to the view or
    playback speed unlocks it. Camera and other view changes can still request an immediate draw.
  - The Motion section's checkbox **Smooth playback** (its second row, after Loop) is on by default and remembered by
    this browser, not by the config. Off, playback draws only when the displayed frame changes, apart from other
    view updates. This shows a sparse trajectory's true sampling.
- **Popups**: the speed menu follows the one-popup rule both ways. Opening it closes any other popup, and opening any other popup closes it.
- **State**: `html[data-motion="none|loading|paused|playing"]` says what the bar shows, for the CSS and the browser driver.
Why: a trajectory should feel like a video, and the bar must not cover the structure or the other islands.
