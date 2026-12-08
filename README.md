# gemmy

Structures and trajectories in the browser, and pictures of them in Blender.

Drop a crystal, a molecule or a molecular-dynamics run onto the page, and gemmy draws it in a clean, flat style: atoms,
bonds, coordination polyhedra, rings and the cell. A side panel styles it, a player plays it, and Export saves a PNG, an
SVG or the config. The same config then renders in Blender for the final figure.

**Try it:** https://chazeon.github.io/gemmy/. Drop a file on the page; nothing is uploaded, everything runs in your
browser.

<p align="center">
  <img src="docs/images/viewer-desktop.png" height="380" alt="The web viewer on a desktop browser: ice Ih with an oxygen atom selected and its details card, and the style panel open on the right with the View section (Visible boxes and Visible objects folders) above Cell and Atoms">
  <img src="docs/images/viewer-phone.png" height="380" alt="The web viewer on a phone: ice Ih with an oxygen atom selected and its details card">
</p>

## What it opens

| | Formats |
|---|---|
| **Structures** | POSCAR / CONTCAR · CIF · extended XYZ · LAMMPS data · PDB · GRO · GROMACS TPR |
| **Trajectories** | XDATCAR · extended XYZ · LAMMPS dump · multi-frame PDB and GRO · DCD, XTC and TRR with a structure file (POSCAR, XYZ, CIF, LAMMPS data, PDB, GRO or TPR) |
| **Scenes** | a gemmy `scene.json`, or a `config.toml` / `config.json` with its structure |

- **Big files stream.** Frame 1 shows at once, the player bar appears, and frames keep arriving while you watch. A
  1 GB LAMMPS dump loads in a few seconds. The first frames of a 100 MB XTC play within about a second.
- **gzip** works for every text format.
- **A file with no cell**, such as an XYZ of a molecule, is shown in a non-periodic box around its atoms.
- **LAMMPS types are numbers.** The page asks what each one is, and can remember the map.

## The page

The structure fills the window, and the controls float over it.

- **Top left:** the open files as tabs, and + to open another.
- **Top center:** look along a, b or c, or the 3to2d view; tilt, turn and spin; move.
- **Top right:** the theme, and Export (PNG, SVG traced from the view, the config as TOML or JSON, a share link).
- **Right:** the style panel; see below.
- **Bottom:** the player bar for a trajectory; the lens (24–85 mm, or ∞ for orthographic) and zoom; ⓘ details and
  ? shortcuts.

Click an atom for its position, neighbor distances and `ref`. Click a polyhedron for its center, bond lengths and
distortion Δ. Every control has a tooltip, and `?` lists the keys.

### Keys

| Keys | Does |
|---|---|
| drag · right-drag · scroll | rotate · move · zoom |
| ← → ↑ ↓ | turn and tilt (hold to keep turning) |
| `[` `]` | spin |
| Space · `,` `.` | play or pause a trajectory · previous and next frame |
| Shift + arrows | move the structure |
| W S · A D · Q E | fly in/out (in perspective, through the structure) · left/right · down/up, as in Blender's fly mode (hold; keys combine) |
| Shift + W A S D Q E | fly faster |
| `+` `−` · `0` | zoom · fit to window |
| double-click | rotate around this atom or polyhedron, while it stays selected |
| `i` · `?` · `t` | details · shortcuts · theme (auto, light, dark) |
| Esc | close a menu; otherwise clear the selection and let go of its pivot |

The lens is a real lens on Blender's 36 mm sensor, and zoom moves the camera, so a perspective view renders as seen. ∞
(the default) is orthographic, the limit of an infinitely long lens. Switching lenses keeps the view direction, target
and framing.

Bonds (solid, dashed, dotted), arrows and see-through polyhedra are drawn at the same sizes as in Blender. The a/b/c
labels use the same font (Source Sans 3 italic, bundled), so they match the render too. Large scenes are drawn with
instancing, a few draw calls in total: a 5,000-atom scene turns smoothly.

### The style panel

View controls update the viewer directly. Config edits update only the affected compile or paint steps and keep the camera where it was.

- **View:** outlines and their width, axes, **Visible boxes** (the unit cell, the display box) and **Visible objects**
  (atoms, bonds, shapes).
- **Cell:** which axes are periodic; the **display box**, the window of the structure that is shown, in fractions of the
  unit cell (0 to 2 shows two periods); and **Whole molecules**, which keeps each molecule in one piece at a face.
- **Atoms:** the color scheme (Auto: VESTA for crystals, Jmol for molecules; or VESTA, Jmol, Modern and others), and
  each element or label's color, radius and visibility. **Reset colors to scheme** clears the colors set on elements, element styles, bonds, polyhedra and clusters.
- **Bonds:** rules by element or label pair and distance window. Bonds are colored by their atoms (two halves), gray or
  white. Rules are detected from covalent radii, or added by hand.
- **Shapes:** coordination polyhedra and rings, detected or added by hand. A shape with no color of its own takes its
  center atom's.
- **Motion** (trajectories): Loop, Smooth playback, Keep centered, and **Bonds over time**: how far a bond must stretch before it breaks, and how short
  a flicker is ignored.

Labels are kept apart from elements: HW1 and HW2 are both hydrogen, and each can still have its own color. The
Elements and Labels tabs show both groupings.

### Trajectories

The player bar has play, speed (0.05× to 4×), a scrubber and a frame stepper (`,` and `.`). Bonds and polyhedra form
and break over the run as distances change, with a small hysteresis so a bond near its cutoff doesn't flicker. Atoms
that cross the display box's faces show as their periodic images, as the window model says.

## The config

Everything the panel changes is a plain config, which you can export, edit by hand and feed to the CLI or Blender. It
holds only choices: colors not chosen come from the scheme.

```toml
structure = "POSCAR"

[scheme]
atoms = "auto"      # VESTA for a crystal, Jmol for a molecule
bonds = "atoms"     # or "gray", "white"

[cells]
box = { a = [0, 2], b = [0, 1], c = [0, 1] }   # the display box, in unit cells

[[polyhedra]]
center = "Si"
ligands = ["O"]
min = 1.0
max = 2.0
```

The full key list is under **Config** below.

## Command line and Blender

```bash
gemmy serve config.toml                         # live preview at http://127.0.0.1:8000/, follows edits to the config
gemmy compile config.toml --out scene.json      # the scene file: what to draw, worked out once
gemmy render --scene scene.json --look.preset 3to2d --out picture.png   # Blender (4.2 LTS or newer)
gemmy view scene.json --out page.html          # a static page to put online
```

The viewer frames a scene exactly as Blender does, so a view chosen in the browser renders the same.

| NaCl | ice Ih | stishovite | stishovite down c |
|---|---|---|---|
| ![NaCl](docs/images/nacl.png) | ![ice Ih](docs/images/ice-ih.png) | ![stishovite](docs/images/stishovite.png) | ![stishovite down c](docs/images/stishovite_c.png) |

## Install

```bash
git clone https://github.com/chazeon/gemmy.git
cd gemmy
uv sync
```

- **Compile and the web viewer** need Python 3.11+ with numpy, scipy, ASE, pydantic and tyro, all installed with
  the package. The viewer page loads three.js from jsDelivr (pinned to 0.160.0).
- **Blender renders** need Blender 4.2 LTS or newer. `gemmy render` finds it via `--blender PATH`, `$BLENDER`,
  `PATH` or the usual install locations, and runs it in the background.
- **The fastatoms reader** is optional. gemmy reads structures with ASE unless fastatoms is installed and usable, and
  `GEMMY_READER=ase` or `GEMMY_READER=fastatoms` names one (an error when it is not usable). It is a git dependency
  pinned to a commit, so it is a dependency group, not an extra: `uv sync --group fastatoms`. With pip, build it
  without the symmetry module:

  ```bash
  pip install "fastatoms @ git+https://github.com/chazeon/fastatoms@225936cac9d7e35e7ec86a1af8ed5285563c67bd" \
    -C cmake.define.FASTATOMS_WITH_SYMMETRY=OFF
  ```

## How it works

1. **compile** (normal Python: ASE, numpy, scipy): structure + config → `scene.json`. All the structure logic lives
   here: the window of repeated cells, periodic images, bonds, polyhedra, labels, selection, displacement arrows.
2. **draw**: the web viewer or Blender reads `scene.json` and only places what it is told. Blender's side is stdlib +
   `bpy`; the viewer is one HTML page.

The scene file is the contract between the two. It is plain JSON you can read, diff and keep, and structure bugs are
debugged with ordinary Python and unit tests. The viewer frames the scene exactly as Blender does, so a view chosen in
the browser renders the same in Blender.

## Examples

`examples/` has 12 structures, with POSCAR or extended XYZ inputs. The three illustrated below are NaCl, ice Ih and stishovite (NaCl and ice are synthetic, stishovite uses its measured cell). Each has its config as `config.toml` (with a `config.json` copy), a README and a `render.sh` that compiles and renders.

| Example | Shows |
|---|---|
| `examples/nacl` | periodic cell with the display box: boundary copies give the 27-atom cube |
| `examples/ice-ih` | O–H bonds completed across the cell boundary (no detached H), H1/H2 label colors, dashed H-bonds, cell box |
| `examples/stishovite` | polyhedra style: no bonds, hidden Si drawn as SiO6 octahedra, saturated red O; edge-sharing chains along c |

```bash
gemmy serve examples/nacl/config.toml examples/ice-ih/config.toml examples/stishovite/config.toml  # all three, as tabs
cd examples/stishovite && GEMMY="uv run gemmy" OUT=/tmp/stishovite ./render.sh                     # Blender
scripts/render_examples.sh    # re-render the README pictures into docs/images/
scripts/render_readme_shots.mjs  # re-take the two web-viewer pictures (headless Chrome, no Blender)
scripts/build_site.sh         # the examples as a static site in site/
scripts/update_pages.sh       # the same site, committed to the gh-pages branch
```

## Web viewer

Running the viewer on your own files, and putting it online.


### Live preview: `gemmy serve`

The previewer for editing a config by hand: save `config.toml` and the page updates, keeping the camera and toggles.

    gemmy serve examples/stishovite/config.toml

- **Serving and watching.** It compiles on start and serves `http://127.0.0.1:8000/` (`--port`, `--host`, `--open`).
  It watches the config and the files it names (`structure`, `labels.file`, `displacements.data_file`, or the
  `--poscar` file) and recompiles when one changes.
- **Compile errors** are printed in the terminal and shown on the page's message line. The last good scene stays on screen, and the
  message clears on the next good compile.
- **Several configs** are tabs, served at `/0/`, `/1/`, …, each watched on its own. `--poscar`, `--title` and
  `--render` take one config only.
- **A fixed scene:** `gemmy serve --scene scene.json` serves that file and watches it.
- **With `--render fig.png`,** Blender renders that image after every good compile, in the background, one render at
  a time. Edits made during a render are merged into one more render. The render flags are those of `gemmy render`,
  and "Use this view for the Blender render" in the Export menu sends the camera and cell box to it:

      gemmy serve config.toml --render fig.png --look.preset 3to2d

### Export

The Export menu saves what is on screen:

- **Copy link**: the scene's address with the current view.
- **PNG**: twice the window size, with the triad, on the page background or transparent.
- **SVG**: vector output of the view. three.js renders the object ids, the toon shading, the outlines and the lines, and
  decides what is visible. Each visible boundary is traced from those renders and snapped to the exact circle, ellipse
  or line it lies on in the scene; a boundary that matches none of them is a fitted Bézier. The drawing holds:
  - atoms (exact discs, with a dark toon band), polyhedra, bonds, arrows and the cell box;
  - the triad, as editable text with the font embedded.
- **Config** (a structure tab only, exported as TOML or JSON): what the style panel edits, for the CLI and Blender.
- **Render settings** (TOML or JSON, Save or Copy) and **Render command** (Copy): the view as `gemmy render`
  settings, so Blender renders it as framed on screen. They hold the look preset, camera projection, lens,
  direction, up, zoom and target, the cell-box toggle, and a resolution with the window's aspect ratio:

      gemmy render --scene scene.json --settings render-settings.toml --out view.png

### Static pages and putting it online: `gemmy view`

`gemmy view` writes self-contained pages, with the scene embedded and no server needed:

    gemmy view scene.json --out stishovite.html --title Stishovite --subtitle "rutile-type SiO2"
    gemmy view nacl.json ice-ih.json stishovite.json --out site/

Several scenes without `--hosted` make a small site with the scenes embedded: `site/<name>/index.html` per scene, with
tabs between them. The links are relative, so the folder works under any path.

### Sharing a scene

The viewer can open a scene from an address, a gist or a file, so a scene can be shared without building a page for it.
On the published site, <https://chazeon.github.io/gemmy/> is the one page: the viewer, whose start screen lists the
examples (a card opens one), and which opens with no scene. These are the ways to fill the viewer:

    https://chazeon.github.io/gemmy/?scene=https://example.org/ice-ih.json.gz
    https://chazeon.github.io/gemmy/?scene=https://example.org/nacl.json.gz&scene=https://example.org/ice-ih.json.gz   # tabs
    https://chazeon.github.io/gemmy/?gist=0123abcd                       # the first .json or .json.gz file
    https://chazeon.github.io/gemmy/?gist=0123abcd&file=ice.json.gz     # or the file named

- **Addresses.** `scene=` takes any http or https address the browser may read; it is resolved against the page, so a
  relative one works on a site. The host must allow cross-origin reads (CORS), as GitHub's raw files and gists do.
  Plain JSON and gzip (`.json.gz`, detected by its first bytes) both load. Several `scene=` are tabs.
- **Gists.** A secret gist works by its id. The first `.json` or `.json.gz` file is shown unless `file=` names one.
- **Files.** Drop a `.json` or `.json.gz` anywhere on the page, or use + in the file tabs, then Choose a file…. The file is read in the browser
  and never uploaded.
- **Trajectories.** Drop a DCD, XTC or TRR file with the structure file of the same atoms (POSCAR, XYZ, CIF, LAMMPS data, PDB,
  GRO or TPR). The binary file has no atom names, so the structure gives them. A gzipped DCD, XTC or TRR is not read.
- **The view.** The camera is in the address too: `#view=persp;lens=50;eye=…;at=…;up=…` (or `ortho;zoom=…`), to four
  significant figures. Export → Copy link copies the scene's address with this view. An embedded or a local scene cannot go
  in a link, so the link then has the view only and opens the page at it.
- **Size.** A download or a decompressed scene may be at most 200 MB.

The scene is checked before it is drawn: its `schema_version` must be the one this gemmy writes.

`gemmy view --hosted` writes the site the examples are published as, the way GitHub Pages serves it: one page, `index.html`,
the viewer whose start screen lists the examples, with the viewer, its stylesheet, the structure compiler and the motion
worker beside it, named `viewer.<hash>.js`, `style.<hash>.css`, `compile.<hash>.js` and `motion.<hash>.js` (the hash is of their content, so an update is never
served from a cache as the old file). Each `<example>/` folder holds only data: its structure file and `config.toml` (with
the files it names, such as labels), which the gallery's card compiles in the browser, so its style panel works, and its
`thumbnail.png`. A scene without a structure is kept as `scene.json.gz`; `--structure NAME=CONFIG` alone (no scene files)
makes the site from configs, which is how `build_site.sh` builds it. `index.html` carries the head metadata: the title,
description, canonical address, and Open Graph and Twitter card tags, with the first example's thumbnail as the picture.
The canonical address and the absolute tags need the site's address: `--site-url URL` (`SITE_URL` in
`scripts/build_site.sh`, default https://chazeon.github.io/gemmy/); without one they are left out. `scripts/build_site.sh`
builds it from the committed examples into `site/`.

The examples are published with GitHub Pages at https://chazeon.github.io/gemmy/ from the `gh-pages` branch (Settings →
Pages → Deploy from a branch → `gh-pages`, `/ (root)`). To update it, see the list of its files in
`scripts/update_pages.sh`:

    scripts/update_pages.sh       # rebuild the site and commit it to gh-pages (no Blender)
    git push github gh-pages

## Blender renders

`gemmy render --scene scene.json` builds the scene in Blender and renders it. `--look.preset` picks a starting point,
and every value it sets can still be overridden with a flag.

- `default`: Cycles, soft three-point lighting, Standard view transform (colors read as sRGB, so red is red).
- `classic`: the older AgX look with a gray backdrop.
- `3to2d`: illustration style, the look of the web viewer.
  - Flat saturated fills with two-tone toon shading.
  - Three parallel lights (key, fill, rim), with no shadows cast between atoms and polyhedra.
  - Outlines, the cell box and the a/b/c axes.
  - A rotated orthographic view (azimuth 35°, elevation 28°).
  - Hiding O (`elements.O.visible = false`) leaves only the polyhedra, which is often the cleanest picture.

```bash
gemmy render --scene scene.json --look.preset 3to2d --camera.azimuth 30 --camera.elevation 12 --out a.png
gemmy render --scene scene.json --out-dir renders --views isometric front top
gemmy render --scene scene.json --settings render-settings.toml --out view.png   # a view exported from the viewer
gemmy render --scene scene.json --gui      # open it in Blender to edit by hand
```

### Render settings

The command line is generated by [tyro](https://brentyi.github.io/tyro/) from the `RenderSettings` dataclasses in
`src/gemmy/settings.py`, and `gemmy render --help` lists every flag with its default.

- **Nesting.** Flags keep the nesting of the settings file: `--quality.samples 64` is `[quality] samples = 64`.
- **Settings file.** `--settings file.toml` (or `.json`) is loaded first, and flags override it.
- **Lists and colors** are space separated, and colors need r g b a: `--views front top`,
  `--polyhedron.edge-color 0 0 0.1 1`.
- **Booleans.** Optional booleans take a value (`--cell-box.show True`). Plain booleans toggle (`--no-soft-lighting`).

| Want | Flags |
|---|---|
| Look | `--look.preset default\|classic\|3to2d`, `--look.exposure`, `--look.view-transform`, `--look.background world\|transparent`, `--look.backdrop`, `--look.shadow 0..1`, `--look.shadow-softness DEG`, `--look.atom-shadows True\|False`, `--look.polyhedron-shadows True\|False` (both off in 3to2d) |
| Output | `--out FILE`, or `--out-dir DIR` with `--views isometric front right top ...` |
| Camera | `--camera.azimuth` + `--camera.elevation`, or `--camera.direction x y z`; `--camera.projection persp\|ortho`, `--camera.lens`, `--camera.zoom`, `--camera.target x y z`, `--camera.up x y z` |
| Polyhedra | `--polyhedron.opacity`, `--polyhedron.transmission`, `--polyhedron.edge-color`, `--polyhedron.edge-width`, `--polyhedron.scale` |
| Arrows | `--arrows.radius`, `--arrows.color`, `--arrows.head-radius-ratio`, `--arrows.head-length-ratio` |
| Quality | `--quality.engine CYCLES\|EEVEE\|WORKBENCH`, `--quality.device AUTO\|CPU\|GPU`, `--quality.samples`, `--quality.resolution W H`, `--quality.sphere-segments`, `--quality.image-format`, `--quality.instancing-threshold` |
| Unit cell outline (`cell_box`) | `--cell-box.show`, `--cell-box.color`, `--cell-box.width` |
| Display box outline (lighter; off by default) | `--display-box.show`, `--display-box.color`, `--display-box.width` |
| Axes | `--axes.enabled`, `--axes.kind abc\|xyz`, `--axes.size`, `--axes.margin`, `--axes.bold`, `--axes.font PATH` (default: the bundled Source Sans 3 italic), `--look.axis-colors` |
| Debug | `--gui` (open Blender), `--no-run --plan-out plan.json` (only write the resolved plan) |

### Large scenes

Small scenes are easy to edit by hand in Blender: every atom, bond, dash and polyhedron is its own object, and each
can be recolored alone. Above `--quality.instancing-threshold` (2000), scenes are batched so they build in seconds:
- atoms use Geometry Nodes instancing;
- bond pieces (bonds, dashes, dots and arrows, counted together) are merged into one mesh per material;
- polyhedra (counted alone) are merged the same way.

Building is cheap, but rendering a scene of many thousands of atoms still needs a lot of memory: use a machine with a
good GPU for those.

## Config

Configs (and settings, label and displacement files) can be TOML (`.toml`) or JSON (any other extension). TOML is
easier to edit by hand. [examples/ice-ih/config.toml](examples/ice-ih/config.toml) shows most keys, and
[src/gemmy/defaults.json](src/gemmy/defaults.json) lists every default (materials, cells, displacements, rule keys, detection) that a config leaves out. Unknown keys are
errors, and the error names the key.

The config holds only choices. The color of an atom and its sphere radius come from the color scheme, one JSON file per
scheme in `src/gemmy/schemes/` (read by the viewer and by `gemmy compile`; Blender uses the resolved materials in the scene) and a radius of half the
covalent radius (`src/gemmy/element_radii.json`), both from `scripts/gen_element_styles.py`; `elements` and `element_styles`
only override what the scheme gives. `[scheme]` picks the schemes: `atoms` is `auto` (VESTA for a crystal, Jmol for a molecule;
the default) or a scheme id such as `vesta`, and `bonds` is `atoms` (the default: each bond is two halves in its end atoms'
colors), `gray` (the bond material's gray) or `white`. A polyhedron, a ring or a bond with no `color` follows (its center atom's color, its first atom's, or the
scheme); a `color` is a choice. An element the scheme lacks is the built-in gray. A structure opened alone in the viewer gets
the bonds of its unit cell, covalent-radius rules, and its polyhedra or rings, and no color. Examples that need other
styles or rules put them in their own config.

| Key | What it controls |
|---|---|
| `structure` | the structure file, relative to the config; `--poscar` overrides it (one config, several structures) |
| `types.<n>` | the label of LAMMPS type `n`, a plain number from 1 (`1`, not `01`), e.g. `1 = "Fe1"`: for LAMMPS data and dump files; the map must name every type in the file (a partial map is an error) |
| `scheme` | `atoms` (`auto` or a scheme id) and `bonds` (`atoms`, `gray` or `white`): how atoms and bonds take their colors |
| `elements.<label>` | `visible`, `representation`, `radius`, `color`, `material`: what overrides the scheme for one label |
| `materials.<name>` | material presets used by atoms, bonds and polyhedra |
| `cells` | `periodic` (left out: the structure file's pbc), Cartesian `limits`, the `box` (the window, in fractions of the unit cell), `whole_molecules`, `eps` |
| `bonds[]` | species label pair (`a`, `b`), `min`/`max` distance, `radius`, `color` (left out: follows `scheme.bonds`), `style` (`solid`, `dashed`, `dotted`), `complete` |
| `polyhedra[]` | `center`, `ligands`, `min`/`max` distance, coordination limits, `color` (left out: the center's), `image_centers` |
| `clusters[]` | `kind` (`molecule` or `ring`), `atoms`, `min`/`max` distance, `min_size`/`max_size`, `flat` (rings), `color` (left out: its first atom's) |
| `displacements` | arrows or lines from a `data_file`; `scale`, `include_hidden`, `shell_of`, `inward` |
| `labels` | a sidecar label `file`, a Python `labeler` hook, and `elements` (label to element) |
| `select` | show only some atoms: `labels`, `indices`, `shell_of` |
| `highlight` | keep some polyhedra solid and draw the rest as ghosts |
| `motion` | trajectories in the viewer: `hysteresis` (0.05: a bond breaks only past max × 1.05 while inside `window`), `debounce` (3: a form or break undone within 3 frames is ignored), `window` (64: frames over which a distance in the hold band keeps its prior state), `keep_centered` (each frame is moved so the mean position of the largest molecule's atoms, or of all atoms if there is no molecule of two or more atoms, sits at the display box's center; left out: on for a molecule, off for a crystal) |

- **Colors** are RGB or RGBA lists of floats in 0–1.
- **Distance windows** are inclusive on both ends.
- **Structure files:**
  - POSCAR, CONTCAR and `*.vasp` keep their species labels (`H1`, `O_oct`, ...).
  - Gemmy identifies its formats by content first and file name second. Other formats are read by ASE's format guess.
  - Fractional-coordinate files (POSCAR, XDATCAR, CIF) need a cell with volume. Cartesian inputs with atoms and no usable cell get a nonperiodic box.
  - LAMMPS data and dump files number their atoms' types, so `types` says what each type is. A label names its element
    as a POSCAR species label does (`Fe1` is iron, `Xc` the X dummy), and the label is the atom's style key, so
    `elements.Fe1` styles that type. Every type in the file needs a label: a type the map does not name is an error.

### Which atoms are shown

This is the tricky part of drawing a periodic crystal. Compile always applies these steps in the same order: check refs, resolve periodic axes, build the neighbor graph, far mask and placement groups on the positions as read, build sites, apply labels, snap sites, place images through the window and limits, apply selection, resolve highlights and hulls, add sites and clusters, add bonds and their ends, add polyhedra and displacement arrows, then close bonds. Visibility is applied as each primitive is added.

- **Far atoms.** An atom far outside the cell is left out of the neighbor search and the scene. Periodic axes are
  folded into the cell first, so an atom is far there only when its position is not finite or too large to resolve
  (fastatoms' rule). The search uses the bond cutoff of the config (the longest visible bond, polyhedron or cluster
  rule, widened a little); the rest of the structure is kept. `gemmy compile` and the viewer say how many went: "N atoms
  far outside the cell were left out." A trajectory keeps every atom's frame data. An atom far on frame 1 has no site.
  An atom that first becomes far later is left out of that frame's pair search, and the viewer gives one note.
- **The window.** The box is a window, and each frame shows what lies inside it. `cells.box` gives the window as a range
  per axis in fractions of the unit cell, `{ a = [0, 2], c = [0, 0.5] }` (the keys are the cell vectors; Cartesian `limits` keep `x`, `y`, `z`). An axis
  left out is `[0, 1]` if it is periodic; an open axis left out is not cut (a slab or a made-up box shows all its
  atoms along it), while an explicit `[0, 1]` cuts at the cell. There is no supercell: a window of `[0, 2]` along a
  shows two periods of the cell.
- **Periodic axes.** `cells.periodic` says which axes repeat. Left out, the structure file's pbc decides: a POSCAR or CIF
  is periodic on all three axes, an extxyz is its `pbc` (`T T F` repeats x and y only; no `pbc` key means all three), a
  LAMMPS data file is all three, and a LAMMPS dump is each axis whose BOX BOUNDS code contains `p`. On a periodic axis the
  structure repeats forever, so the window shows whichever copies fall inside it, and it may go below 0 or past 1. On a
  non-periodic (open) axis nothing repeats and the window only cuts: its fractions are not snapped to an integer or
  wrapped, the window has no image copies along it, bond ends and bond closing find no neighbor across it, and a
  trajectory is not unwrapped along it and shows no wandering images along it. Every stage reads the one resolved flag
  triple, so a slab (`T T F`) is treated on c as a molecule is on all three. The same rule holds in `gemmy compile` and in
  the viewer (reader contract R25).
- **Keep molecules whole.** `cells.whole_molecules = true` places each molecule by its center (the mean of its unwrapped
  positions) instead of each atom on its own, so a molecule on a face shows whole on the side its center is on. A molecule
  is a group of atoms joined by the bond rules (a protein chain is one molecule), else, when no bond joins any atoms, a
  residue the file gives (a PDB or GRO, or a trajectory's topology in the viewer), else a single atom. Left out, it is
  on for a molecule (a file with no periodic axis, or with residues: a PDB or GRO is a molecule even with a box) and off for a crystal. In a trajectory the window scans place molecules by their centers on
  every frame.
- **Wrap.** On periodic axes, fractional coordinates within `cells.eps` (default `1e-4`) of an integer snap to it, then
  wrap into [0, 1). `0.99999` and `0.0` are the same site.
- **Window.** The window is inclusive, so an atom on a face is shown on both faces (2 copies), on an edge 4 times and on a
  corner 8 times. A window of `[0, 2]` along a puts an atom at fraction 0 at 0, 1 and 2. In a trajectory the same rule
  holds on every frame: an atom that walks out of one face is no longer shown there, and its copy coming in at the
  opposite face is.
- **Bond ends.** `bonds[].complete` decides which atoms a bond adds: `ends` (default) also shows an end that
  falls outside the box, one hop only. `none` adds no atom for the bond. `polyhedra` is `ends` plus one more hop
  for atoms pulled in as polyhedron ligands.
- **Bond closing.** Once every atom is shown (polyhedra and displacement corners included), each bond whose rule
  matches and whose two ends are both shown is drawn, whatever its `complete` mode. This adds bonds only. It
  draws the bonds inside a polyhedron cage that lies outside the box, which no earlier step reaches.
- **Polyhedra** always get their full ligand shell. `image_centers = true` also builds them around boundary
  copies of the center.
- **Hidden elements** still count for bonds and polyhedra. They only lose their sphere (and, unless
  `include_hidden`, their arrow).

### Labels

Each atom has a label: its POSCAR species label, or its element. Element styles and selections match the label exactly,
and nothing else: `"C"` does not match `C_dna`, and `"H"` does not match `H1`. Bond, polyhedron and cluster rules match
labels by default and can use `match = "elements"` to match element symbols. A field a label does not set is taken from its element's `element_styles` entry, then the scheme's table (color and radius), then `elements.default`. With label matching, a bond between
`O` and `H1` needs its own rule, `"O"-"H1"`. Every rule that names a pair and holds its distance draws its own bond.

Later sources override earlier ones: the POSCAR species line (VASP5 labels such as `H1` or `O_oct`), then
`labels.file`, then `labels.labeler`.

- `labels.file`: TOML or JSON, either `{"3": "H1"}` or `{"H1": [3, 4, "9-12"]}`. Indices are unit-cell atom
  indices, as everywhere else. Relative paths resolve against the config file.
- `labels.labeler`: `"path/to/file.py:func"`. `func(structure)` returns `{index: label}` or one label per
  atom. It runs in the compile process only.
- `labels.elements`: label to element symbol (`CA = "C"`, any case). A label with an entry takes that element, over the
  file's own element column and the guess from its name; the label is never read as an element by its spelling.

### Pointing at one atom or polyhedron

`select.shell_of`, `highlight.shell_of` and `displacements.shell_of` take an atom reference (the viewer shows it as
`ref` when you click an atom):

The number is the atom's index in the structure file (the unit cell, counted from 0), and the shift is a whole number of
cells along a, b and c, so a reference names one copy of one atom whatever the window shows:

- `5`: atom 5 of the structure as placed in the cell (wrapped into [0, 1), not a boundary copy);
- `"5+1_0_-1"`: the same atom shifted by +a and −c from there.

`highlight` and `displacements` also accept a list of references.

- `select.shell_of` shows only that atom and its polyhedron's ligands, for example one octahedron.
- `highlight.shell_of` keeps those polyhedra in their own material. Every other polyhedron becomes tinted
  glass, with the same hue, saturation × `ghost_saturation` (0.3), brightness `ghost_value` (0.95) and
  alpha `ghost_opacity` (0.35). A highlighted polyhedron is drawn even when its center lies outside the box.
- `displacements.shell_of` defaults to `highlight.shell_of`, so one key marks both.

### Clusters

`[[clusters]]` draws a group of bonded atoms as one solid: `kind = "molecule"` is the hull of the whole group (a C60
cage), `kind = "ring"` is each smallest ring of it, drawn as a fan from the ring's centroid.

```toml
[[clusters]]
kind = "ring"
atoms = ["C"]        # species labels, as polyhedron ligands match them
min = 1.3            # the bond window that joins two of the atoms (inclusive)
max = 1.5
```

- **Keys.** `kind`, `atoms` (at least one; sorted and unique once read), `min`/`max` (finite, not negative, `min <= max`),
  `min_size` and `max_size` (integers from 3, `min_size <= max_size`), `visible`, `color` and `material` (a
  polyhedron's, by default), and `name`, the label of the cluster in the message the compile prints. The name
  defaults to the formula (`C6H6`) for a molecule and `ring6` for a ring. `flat` (a ring only, default `false`) keeps a ring
  only when every atom lies within `RING_FLAT_TOLERANCE` = 0.1 A of its plane, the plane through the ring's centroid with
  the normal of its area vector. A puckered ring (cyclohexane's chair) is left out; a flat one (benzene) is kept.
- **Defaults by kind.** A molecule has `min_size = 4` and no upper limit (`max_size = null`). A ring has `min_size = 5` and
  `max_size = 7`. A rule that leaves a size out gets its kind's value.
- **Rings.** A ring's `max_size` is a number from 3 to `MAX_RING_SIZE` = 12. `null` (no upper limit) is refused,
  and so is a bigger ring: a ring that large is a macrocycle, which reads better as a molecule (a molecule's `max_size`
  may be `null`).
- **Placement.** A cluster is one copy per lattice translation whose centroid lies in the display box (the same inclusive
  `cells.eps` as the box). A centroid on a box face gives two copies, as a polyhedron center on a face gives two.
- **Coincident polyhedra.** A cluster whose members are exactly the ligands of a polyhedron is skipped, with a warning
  that names both. The polyhedron is drawn in its place, since its center is the more specific choice.
- **Highlight.** With `highlight.shell_of`, a cluster stays solid when one of its member atoms is a highlighted center,
  and is a ghost otherwise, as polyhedra are. Without highlights, every cluster is solid.

### Displacement arrows

```json
{"vectors": [{"index": 0, "dx": 0.01, "dy": -0.02, "dz": 0.00}]}
```

- **Index.** `index` is the unit-cell atom index (the atom's place in the structure file). One vector per atom covers
  every copy of it the window shows.
- **Units.** Vectors are in Å before `scale`.
- **Placement.** Arrows follow every drawn copy of an atom. With `shell_of`, a corner that moves into its
  polyhedron is drawn outside it, with the arrowhead touching the corner (`inward = "inside"` turns that off).

## Development

```bash
scripts/check.sh            # ruff format --check, ruff check, pytest; with node, also builds the viewer and runs tsc, Biome and Vitest
scripts/check.sh --blender  # also the real-Blender suite (bpy 5.2.3 in .venv-blender)
```

The viewer page is TypeScript in `web/` (dev only, not in the wheel). With node installed:

```bash
npm --prefix web ci         # once: install viewer dependencies and dev tools from web/package-lock.json
npm --prefix web run build  # after any change under web/: writes the gitignored files in src/gemmy/viewer/
npm --prefix web run check  # tsc, strict
```

Never edit the built files in `src/gemmy/viewer/`.

- **`src/gemmy/`** has these parts:
  - plain dataclasses and math, importable inside Blender: `model/scene.py` (the scene contract),
    `settings.py` (render settings) and `geom.py` (shared vector math);
  - `config.py`, the compile config with pydantic validation;
  - `compile/`, structure → scene;
  - `render/`, which contains `runner.py`, `looks.py`, the bundled axis font in `fonts/`, and the `blender/` backend;
  - `view.py`, `viewer/` (the built page, its style and script; the source is in `web/`), `site.py`, the hosted site, and `serve.py`, the web viewer, static site and live preview;
  - `cli.py`.

  [CLAUDE.md](CLAUDE.md) has the full module map and the rules that keep the compile and render sides apart.
- **Tests** cover every compile stage, golden scenes, validation, geometry, the import boundaries, the render runner
  (through a recording backend), the viewer and server, the CLI, and the committed examples.
- **`examples/private/`** is gitignored. Put research data there.

## Known limits

- A molecule that drifts during a long run (a protein in water) can leave the display box, or come apart at its faces.
- Opening a large binary trajectory loads every frame. A frame range or stride is planned.
- PSF topologies are not read; use a PDB, GRO or TPR with DCD, XTC or TRR.
- In a trajectory, each bond rule keeps its own link to a pair. A pair that two rules' distance windows hold (say an O–H covalent bond and an O···H hydrogen bond) is drawn by both, and each link forms and breaks on its own hysteresis and debounce.
- No helper to build displacement files (e.g. HS − LS with minimum image); write the JSON yourself.
- Arrows cannot be filtered by element.
- Polyhedra cannot yet be colored by distortion.
- `polyhedra[].topology_mode` has no effect on a single static frame. In a trajectory, `topology_locked` (the default) keeps a polyhedron's faces anchored per `motion.window` block while its ligand set holds, and `topology_adaptive` recomputes the hull when ligand motion can change a face.
