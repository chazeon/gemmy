# draw-data/: what the renderer draws, as numbers

Layer 5, with `state.ts`: the scene's pieces as instance matrices and polyhedron vertices, with no mesh, no DOM and no
renderer (three.js math only). `render/` copies these buffers into meshes; `state.ts` types the scene on show with them.
It imports `core/`, `build/config/config.ts`, `build/rules/rule-styles.ts`, `engine/`, `build/motion/`, and
`build/trajectory/drawing-frames.ts`; nothing here imports `render/`, `scene/`, `stage/`, `tab/` or `shell/`.

## Owns

- `forms.ts`: the matrix of a form: cylinder, cone, dot.
- `outward-faces.ts` (the winding of a polyhedron's faces) and `hard-edges.ts`
  (the edges drawn).
- `slot-layout.ts` and `slot-forms.ts` build slots directly from the installed span tables. The active layout
  can grow across neighboring exact blocks in its window. The builder yields between points, spans, and batches
  of faces. A static scene supplies a one-frame block.
- `run-publication.ts` (4c.6; `view/scene/load.ts` installs it): `RunPublication`, the unit the page installs of a run, `{read, configRevision, styleRevision, topologyRevision, frames, store, layout, ruleIds, loaded, exactSample?}`, and `publicationOf(tags, parts)`. A loaded scene is a static publication (`publicationOfScene`, R41.1): its one-frame run, with `loaded` the document its committed sample is.
- `exact-store.ts`, `exact-columns.ts`, and `exact-names.ts` own the frame-to-block index, received span columns, and definitions.
  Each block retains the definitions it references. Picking, slots, and paint read those columns directly.
- `range-install.ts` (`RangeInstaller`) runs queued block adoption and layout build work in 4 ms (`INSTALL_BUDGET_MS`) slices; `range-paint.ts` (`restyle`) repaints installed blocks from their retained style facts.
- `decoded-coordinates.ts` (`DecodedCoordinates`) extends `DrawingStore` with periodic checkpoints (every 16 frames) and a bounded cache of native frames returned to the worker on replay.
- `slot-mask.ts`, `slot-coverage.ts`, and `site-bringers.ts` evaluate page-side visibility masks for eye toggles, `hide_covered_bonds`, and site bringer provenance without recompiling on the worker.
- `committed-sample.ts` (4c.7): `commitSample(publication, sample)` gives `{document, pieces}`, the sampler's document at the sample and the drawn count of each dashed or dotted bond's reserved pieces (R38.7). `view/scene/slot-pick.ts` (`ownerOf`, `piecesOf`) and the mesh groups (`view/scene/slot-meshes.ts`, `drawSlots`) are 4c.7's too; the toon materials are in `view/render/toon-materials.ts`.
- `slot-refs.ts`, `slot-solids.ts`, `solid-slots.ts`, `slot-visibility.ts`, `slot-watch.ts`, `slot-outlines.ts` (step 5, R49): what the GPU places from. `slot-refs.ts` builds each slot's
  references: an atom image is (atom, shift), a bond piece its two ends and its stretch, a solid vertex
  its three corners (atom or centroid, shift), an arrow its anchor and vector, and an edge end its ends and its two faces' opposite
  corners. Instance references and piece indices are written once at slot install (`slot-layout.ts`); active solid triangle and edge references are acquired into recycled buffer regions on demand and released when inactive (`solid-slots.ts`, `slot-solids.ts`). `slot-visibility.ts` updates each drawn sample's live state (shown and dash/dot count for instances, active regions and shown flags for solids), applying `slot-mask.ts` and `slot-coverage.ts`, only for owners whose records change across the crossed frames (`slot-watch.ts`: `Boundaries`, a frame-to-owner map with a 64-frame span limit, plus `layout.touched` for non-ranged scenes). `slot-outlines.ts` writes the cell and display outlines. The shader's hard-edge test
  and outward faces are in the shader (`view/render/placement-glsl.ts`), from the corner references: the edge-end references carry
  the opposite corners of the first two faces and the signs of the layout's outward faces, so a frame's folds cost no CPU.
- `slot-update.ts` (4c.4): `drawFrame(layout, frames, sample)`, the CPU placement of a committed sample: the points, the
  instance matrices, the solid vertices and edges, and the cell and display outlines, from the sampler's math
  (`web/src/build/engine/sample.ts`), so a drawn frame equals `sampleRun` at the same sample. The page does not draw with it: it is
  the pick's on-demand placement (`view/scene/slot-pick.ts`), the SVG trace's one-frame layout (`view/trace/sample-layout.ts`),
  and the reference the browser spec compares the shader against (`web/e2e/support/cpu-reference.ts`, `e2e/placement.spec.ts`).
- `slot-from-scene.ts` (4c.4; used by `run-publication.ts`, `app/tab/trajectory-run.ts`, and `view/trace/sample-layout.ts`): a `Scene` as a one-frame run, one segment `[0, 1)` per record, with each atom
  point's Float32 fractional coordinates in its image and the display box's window, so the layout and the update draw the document as
  they draw a run. The cell outline is drawn from the origin (its `cell.origin` is zero); the display box spans the atoms
  with a visible sphere (R37.4).

`view/scene/load.ts` installs a publication under the stage's root (`view/scene/slot-meshes.ts`: toon impostors for atoms and bonds, meshes with outline shells for arrows and opaque solids, one group per Show toggle) and writes `loaded` (`view/state.ts`: the publication, the framing, the groups and the drawn meshes).

## Tests

Vitest tests live in `web/test/draw-data/` (`[area.draw-data]` in `tests/areas.toml`). Browser placement is checked by `web/e2e/placement.spec.ts`. Python's geometry twin (`src/gemmy/geom.py`) is tested in `tests/camera/test_geom.py`.
