# Phase 2 contract: config and rules (owner, 2026-12-02)

The rules' model (geometry draws additively, style cascades, kinds and the search, the optimizations borrowed from CSS
engines) is its own document: [cascade.md](../design/cascade.md). This contract is the transition that implements it.

Transition phase 2 (data-model-transition.md §3), simplified by the owner: detection only fills empty lists, defaults have
one source, and nothing derived is stored or hidden automatically.

## Findings (2026-12-02)
- Detection settings (tolerance, metal pairs) live in React state, not in the config; Python has no `detection` key.
- Ownership is three WeakMap sets keyed by pair, center and ring name (`ui/structure-model.ts`), `detectedValues`, and
  `config-edit-ownership.ts`.
- Derived values are stored in configs: the browser's `scheme.atoms`; built-in materials merged at parse
  (`parseSceneConfig`, `scene_config_from_dict`); `configs/default.json`'s materials, `cells.limits` and displacement
  defaults; detection's hiding written as `visible: false` on bonds and centers.
- Defaults have two copies that disagree (`configs/default.json` and the page's built-ins: `matte` roughness 0.62 vs
  0.6, `polyhedron` base color [0.1, 0.5, 1] vs [0.2, 0.6, 1]).
- zod defaults and pydantic defaults fill every field, so presence (absent vs set) is lost at parse.

## Decisions
1. Detection fills an empty list, once. When a kind's list (bonds, polyhedra, rings) is absent as a file loads, the
   detected rules are pushed into it; from then on they are ordinary rules, edited, deleted and exported like any other.
   A Detect action re-runs detection for a kind and replaces that list. No ownership, promotion, detected-rule keys or
   replacement logic: the automatic sets, `detectedValues` and `config-edit-ownership.ts` go.
2. One defaults source: a shared JSON in src/gemmy (beside schemes/), read by the page and the CLI, as the color schemes
   are. A config holds only what its author wrote; resolution fills the rest from the defaults. `configs/default.json`
   stops being a second copy. The `matte` look leaves the defaults until path tracing uses it.
3. Hiding bonds covered by a polyhedron, and its center, is a plain config key of the polyhedra (no automatic hiding,
   nothing written to `visible`).
4. Kept: presence at nested fields (absent, null, set) survives parse; aliases and errors as today; Float32 window
   edges on both sides. Geometry rules are additive (each draws its own matches; no label claim); style cascades
   (see the last section).

## Behavior changes
- Exports hold the config's rules as they are (detected rules are already ordinary rules once pushed).
- Covered bonds are hidden by a config key, not by detection.
- The default look comes from one source (the page or the CLI moves to it, whichever differed).
- Tolerance and metal pairs become config keys of `[detection]`.

## Commits
2a contract: the defaults JSON and its readers (TS and Python), config presence, `[detection]` and the covered-bonds
key in both schemas; fixtures under tests/fixtures/config/. 2b detection fills empty lists (page), ownership deleted (done: `compile/detected-lists.ts`, `config-edit-detection.ts`, `config-edit-except.ts`; the Add polyhedron row writes no hiding, the polyhedron folder's Hide covered bonds checkbox does).
2c the label claim goes and style cascades (TS, then the Python twin; goldens move only where a label claim hid a rule or overlapping rules now both draw, in their own commit), with its own contract commit first: in both schemas a rule's window becomes optional (a rule without one is a style rule; one bound alone is an error) and rules gain `except` (docs/design/cascade.md §2-§3; the owner approved the split, 2026-12-02). docs/ui.md moves with 2b.
2c contract, done (uncommitted at the time of writing): both schemas make a bond's and a polyhedron's window optional as a pair (both bounds: a geometry rule, neither: a style rule, one alone: an error at the rule) and give bond, polyhedron and cluster rules `except`. The file keeps one list per family; the parse splits it into `bonds`/`polyhedra` (geometry, what the compile reads, unchanged) and `bond_styles`/`polyhedron_styles` (window-less). Exports write geometry rules first, then style rules. The compile does not read the style lists or `except` yet: the 2c compile commit does that.

## Precedence

See [cascade.md](../design/cascade.md): geometry rules (with a window) draw additively and keep their identity; style
rules (no window) and atom styles cascade; `except` narrows a rule. The first draft (one window per kind pair, from a
per-property cascade of everything) is replaced; the reviews that led there follow.

Second review (Codex, 2026-12-02) and the decisions taken from it:
- Overlaps of the same type draw both too: two element C-C rules with overlapping windows (one bond at 1.55 A today,
  the first rule winning, with the bake's hysteresis handoff) draw two bonds. The golden updates of 2c cover these cases
  as well as the removed label claim; each lands in its own commit with the diff explained.
- A ring whose members equal a shell's ligands (suppressed today) draws both, by the same principle.
- Rules keep their identity: completion pulls the nearest partner per rule, one hop, strict selection for ordinary end
  completion, and closes over the final point set; a ligand image counts once per shell even when two of its selectors
  match; covered-bond hiding applies to the bonds that hull covers only while that hull draws, after membership is
  settled; every emission is keyed by (rule, point images). The bake keeps (canonical pair with shift, rule) links and
  needs frame-1 rule provenance for bonds and hulls, so two overlapping ones reconcile to their own rules
  (motion-compile/motion-bonds.ts, motion-polyhedra.ts; motion.md §10.7h); reciprocal center rules use one canonical
  rule order on both sides.
- Removing the claim changes connectivity where a hidden label rule kept a pair apart (whole_molecules): consistent with
  the model, named in 2c's behavior changes.
- Style fallbacks for geometry stay field-specific as today: a bond under scheme.bonds = "white" stays white, under
  "atoms" takes each end's resolved color with the bond's material; a hull follows its actual center; a cluster's color
  follows its first sorted configured name.
- Windows: both bounds required (all three rule types already enforce it); inclusive; the static compile and the bake
  compare at the same precision (Float32), which today they do not for a zero-width window.

