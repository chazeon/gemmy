# Cascade

The cascade decides, from a config's rules, what is drawn and how it looks. It is CSS's cascade without a tree:
geometry rules draw additively, and style rules cascade by layers.

Both compilers (the page's and the CLI's) and the trajectory bake follow this model. Detection is outside it: on open,
the page fills rule lists omitted from the config. Explicitly empty lists stay empty. Detected rules then behave like
ordinary config rules.

```mermaid
flowchart LR
  subgraph config["config (author) over defaults.json (user agent)"]
    rules["[[bonds]] / [[polyhedra]] / [[clusters]]<br/>as written"]
  end
  rules -->|both bounds| geometry["geometry rules<br/>(bonds, polyhedra, clusters)"]
  rules -->|no window| styleRules["style rules<br/>(bond_styles, polyhedron_styles)"]
  rules -->|one bound| error["error naming the rule"]

  atoms["atom table:<br/>element, label, index"] --> kinds["kinds<br/>(one per rule-signature class)"]

  geometry --> cutoffs["cutoff per kind pair =<br/>largest window naming it"]
  kinds --> cutoffs
  cutoffs --> search["neighbor search<br/>(static: once at the largest;<br/>bake: per kind pair)"]
  search --> draw["each rule keeps the pairs<br/>in its own window, minus except<br/>-> bonds, hulls, clusters<br/>identified by (rule, atoms)"]

  layers["atom style layers:<br/>label -> element -> scheme -><br/>elements.default -> defaults"] --> atomstyle["resolved style per kind"]
  kinds --> atomstyle
  draw --> look["look of each drawn bond or hull:<br/>its rule's own field -> style rules on its pair<br/>(label pair before element pair, later wins) -><br/>its ends' atom style"]
  styleRules --> look
  atomstyle --> look
  look --> scene["scene: what is drawn and how it looks"]
```

Geometry (the upper path) decides what exists and never cascades: overlapping rules both draw. Style (the lower path)
decides how it looks and cascades by layers. The search depends only on the kinds and the geometry rules' windows, so a
style edit never searches again (paint), and a geometry edit that changes the bake's rule tables searches the kind pairs
they name (layout).

## Concepts

| CSS | gemmy |
|---|---|
| element in the document | an atom (element, label, file index: the atom table, R0) |
| type / class / id selector | element `Fe` / label `Fe1` / atom index or ref `5`, `5+1_0_0` |
| compound selector on an edge | a bond rule's endpoints {A, B}; a polyhedron rule's center and ligands (a star) |
| user-agent stylesheet | the defaults file (src/gemmy/defaults.json, read by the page and the CLI) |
| author stylesheet | the config; a panel edit is an edit of the config, not a layer of its own |
| property | a field of a rule or a style (color, radius, material, visible, window, ...) |
| `display: none` | `visible = false` |
| layout | which bonds, hulls and clusters exist (the neighbor search and the rules' windows) |
| paint | how they look |

What is not CSS: there is no document tree. A selector matches one atom's own attributes; a bond or a polyhedron
matches an edge or a star of a graph found by distance. Nothing descends through ancestors.

## Geometry rules

A rule with a window (`min` and `max`, both required) is a geometry rule: it draws every bond, hull or cluster it matches
inside its own window, with its own completion, coordination limits, `image_centers` and covered-bond hiding.

- Rules are additive. Two rules that match the same pair or center both draw, even when their windows overlap; the
  duplicate is visible feedback, and the user fixes the config. No rule claims a pair or a center from another.
- A rule keeps its identity: a bond or hull is (rule, point images). Completion pulls the nearest partner per rule, one
  hop; a ligand image counts once per shell even when two of the rule's selectors match it. The run compile keeps one
  machine per (canonical pair with shift, rule) for bond and cluster rules and one directed link per (center, ligand, shift, rule) for polyhedron rules, and keys each bond and hull by its rule.
- `except` narrows a rule: an atom whose label or element is one of its names is left out, whatever the rule's own
  `match` (CSS's `:not()` takes any selector), so `except = ["Fe1"]` on an element rule leaves Fe1's pairs out, for
  when one label needs a different window.
- Covered-bond hiding follows the resolved `hide_covered_bonds` field. A visible hull with the field enabled
  covers its center atom and the bonds from that center to its ligands. The compile applies coverage after hull
  membership is settled on each frame.

```toml
[[bonds]]                                   # geometry: Fe-O bonds by element, 1.6-2.3 A, except at Fe1
match = "elements"
a = "Fe"
b = "O"
min = 1.6
max = 2.3
except = ["Fe1"]
[[bonds]]                                   # geometry: Fe1-O bonds, a longer window
a = "Fe1"
b = "O"
min = 1.8
max = 2.5
```

## Style cascade

A rule without a window is a style rule: it draws nothing and styles what geometry rules draw.

```toml
[[bonds]]                                   # style only: every bond drawn on an Fe1-O pair is red
a = "Fe1"
b = "O"
color = [1, 0, 0]
```

- Atom style, per property, from the first layer that sets it: label (`elements[label]`) -> element
  (`element_styles[element]`) -> scheme -> `elements.default` -> the defaults file; null skips a layer.
- A drawn bond or hull, per property: a geometry field that differs from its built-in default wins. Otherwise the
  matching style rule with a non-default value supplies it. Bond styles match the endpoints. Hull styles match the center
  and, when ligands are specified, at least one ligand. Label rules precede element rules, and later rules win within a
  rank. Otherwise the field-specific fallback (a bond under
  `scheme.bonds = "white"` stays white, under `"atoms"` takes each end's resolved color with the bond's material; a hull
  follows its center's color; a cluster its first sorted configured name).
- A polyhedron style can supply `hide_covered_bonds = true` when the geometry rule leaves the field at its default.
- `visible = false` hides what that rule or style targets; it never removes another rule's geometry.

## Kinds and search

- A kind is a set of atoms no visible geometry rule can tell apart. Geometry rules match labels or elements, and the
  run compile's `kindsOf` (`build/engine/batch-candidates.ts`) collapses distinct `(element, label)` pairs into the
  same kind when every visible geometry rule sees them on the same sides.
- The static compile uses one global neighbor cutoff (widened by `1 + 1e-9`) and lets each rule keep the pairs in its own window. The run compile
  searches each named kind pair at its own reach: its largest matching `max_distance` × `(1 + max(hysteresis, 0.2))` ×
  `(1 + 1e-6)` (passed to the batched search with a `1 + 6e-8` Float32 margin, capped at the largest rule reach).
- Windows are inclusive and compared at the same precision (Float32) in the static compile and the bake.

## Lessons from engines

Because the model is CSS's, the techniques browsers use for style resolution apply:

1. Rule buckets (rule hashing): rules indexed by their key selector (atom index, label, element), so a kind looks up
   its rules instead of scanning every rule.
2. Style sharing: atoms that match the same rules share one resolved style. The kinds are this cache: resolve once per
   kind, and per kind pair for bonds.
3. The rule tree (Gecko, Servo): each kind's matched-rule list is a path in a shared tree, so identical lists are one
   node and "same style" is a pointer comparison.
4. Grouped properties shared copy-on-write: look (color, radius, material, visible) and geometry (window, completion,
   coordination) are separate groups; an edit of one leaves the other shared.
5. Invalidation sets: an edit re-resolves only the kinds its selectors can match (an `Fe1` rule edit touches Fe1's kinds
   and the kind pairs that involve them).
6. Invalidation follows resolved stage inputs. A look-only change repaints installed columns. Changes to geometry or
   search inputs start a worker revision. See [what an edit runs again](session.md#what-an-edit-runs-again).
7. Specified, computed and used values: the config as written; resolved per kind; per drawn bond (a bond's color can come
   from its ends after the geometry is known).
8. Cascade layers: the defaults, then the config, in that order.
9. Parallel resolution: per-kind resolution has no dependencies, so it parallelizes if it ever needs to.

Not borrowed: Bloom filters for ancestor matching (no tree).

## See also

- [data-model.md](data-model.md): the config's shape and where style rules are split off.
- [engine README](../../web/src/build/engine/README.md): how kinds, candidates and machines become per-frame runs.
- [read.md](read.md): the atom table the kinds come from.
- [architecture.md](../architecture.md): where a config key or rule change goes.
- [compile README](../../web/src/build/compile/README.md), [Python compile README](../../src/gemmy/compile/README.md): the compile that applies the rules.

## References

- [phase-2-contract.md](../plans/phase-2-contract.md): the transition that implements this model, and the findings of the two Codex reviews of 2026-12-02 that shaped it. The static compile, its Python twin and the trajectory's whole-run scene all apply the style rules: a bond or hull that forms after frame 1 takes them too (`build/engine/style-paint.ts` calls `styledBond` and `styledPolyhedron` from the shared `build/rules/rule-styles.ts`).
- [data-model-transition.md](../plans/data-model-transition.md): the transition plan; this model is its section 3.
- [rule-book.md](../plans/rule-book.md): the rules the compile keeps.
- The observation that the rule book is CSS's cascade without a tree was made by the owner on 2026-12-02. The geometry/style split was decided the same day.
