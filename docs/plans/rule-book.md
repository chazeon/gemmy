# Rule book contract

The rule book is the bond and polyhedron rules of one config, resolved once. It is the one place that says which rules
apply to a pair of atoms, to a center and a ligand, and in which order; the static compile, the motion bake and the style
panel read it instead of matching rules themselves. This document is the contract (step 7a of `docs/plans/release-2.md`);
code follows it, and a behavior it states is a test.

Everything here is today's behavior, stated once, except the owner's decisions (2026-12-01) listed at the end and marked
"(decided)" where they apply. Each decided change gets a test that pins it, and the Python and TS sides change together.

## Terms

- **Site name.** An atom is named two ways: its *label* (`Fe1`) and its *element* (`Fe`). A rule's `match`
  (`"labels"`, the default, or `"elements"`) says which of the two its names are compared with. Names compare as exact
  strings (`ruleNameMatches`, `compile/sites.ts`; `rule_name_matches`, `compile/sites.py`). A label equal to an element
  symbol is still a label: a label rule `Fe` is a label rule.
- **Several rules may name the same pair or center (decided).** An O-H covalent rule (solid, 0.9-1.1 A) and an O...H
  hydrogen-bond rule (dashed, 1.6-2.2 A) are two entries for the pair H-O; a first and a second Fe-O shell are two
  polyhedron rules for one center. Nothing in this contract identifies a rule by its names.
- **Rule id.** Inside one book a rule is its kind and its place in its config list: bond `k` is `config.bonds[k]`,
  polyhedron `k` is `config.polyhedra[k]`. Ids are valid only for the book they came from; any config edit makes a new
  book. Hidden rules (`visible: false`) keep their ids and take part in precedence.
- **Rule token (decided).** Across edits a rule is its token: the page gives every rule row a token when the row is made
  (by detection, by the user, or by loading a config) and the config edits (`config-edit-*.ts`) carry tokens through
  inserts, deletes and moves. Tokens are page-only: the config file has no id field and stays Python-valid. The page maps
  tokens to ids when it builds a book. Anything that outlives one edit (panel rows, ownership, open folds) holds tokens.
- **Book.** The value `resolveRules(config)` returns. Immutable; it holds no positions or distances from a structure.

## Bonds

**Naming.** A bond rule *names* a pair (a, b) when its `a` matches one atom and its `b` the other, in either order
(`bondMatches`). A rule naming one name twice (`Fe`-`Fe`) names every pair of two such atoms.

**Precedence: a label rule is the pair's own.** If any label rule names the pair, visible or hidden, whatever its window
or `complete`, the pair's rules are the visible label rules that name it, and no element rule applies to the pair.
Otherwise the pair's rules are the visible element rules that name it. In both cases the order is config order
(`rulesNaming`). A hidden label rule therefore takes its pair away from the element rules and draws nothing: that is how
a user turns one pair off (audit A4.9). The pair's rules are visible-only; the precedence check sees hidden rules.

**Windows.** A rule holds a distance d when `min_distance <= d <= max_distance`, both edges included (audit A4.10). The
bake compares in float32 (`connectivity.ts`), so an exact edge can differ by one float32 step.

**The drawing rule.** In a static compile, and on a frame with no history, the rule that draws a pair at distance d is
the first of the pair's rules whose window holds d; none when no window does (`bestBondRule`). A pair that forms inside
a later rule's window takes that rule's color and style (audit A1.2).

**The bake's view.** The bake adds hysteresis: a pair keeps its rule while the distance stays inside that rule's window
widened to [min / (1 + h), max (1 + h)], unless an earlier rule holds it inside its own window narrowed the same way
(`connectivity.ts` `drawingAt`, "one at a time"); this, debounce and the breaking edges are the bake's own
(`docs/plans/motion.md`). A pair that more than one rule drew over the run has one baked entry per rule, each with its
runs. The worker stores a rule as its position in the pair's rule list (`bondRulesOf`, below); the page maps it to an id
with the same book. The candidate cutoff of a pair is the largest `max_distance` of its rules.

**Completion.** `completionRules` are the visible rules with `complete: "polyhedra"`. A ligand pulled in by a polyhedron
gets one bond per completing rule: its nearest partner inside that rule's own window; an element completion rule gives
way when any label rule, hidden too, names the ligand and partner. This is not the drawing rule: a completion bond can
carry a later rule than `bestBondRule` would pick at its length (`complete_ligand`, `compile/bonds.py`, and its TS twin).

**Pulling in a far end** (`pullsInFarEnd`) stays a property of the rule (`complete`, and `strict` under an active
selection), not of the book.

## Polyhedra

**A center's rules: a label rule takes the whole center (decided).** If any polyhedron label rule matches the center,
visible or hidden, whatever its window or coordination bounds, the center's rules are the visible label rules that match
it, and no element rule makes a shell around it. Otherwise the center's rules are the visible element rules that match
it. Config order in both cases. So a center has shells of one kind of rule, several of them when several rules of that
kind match (a first and a second shell). A hidden label rule takes its center away from the element rules and draws
nothing. (Before: label and element rules both applied, and an element rule gave way only for the ligands a label rule of
that center named, `claimedByLabelRule`; that per-ligand claim goes.) `image_centers` is not part of the center's rules:
`findPolyhedra` and the bake apply it, as today.

**Taking a ligand.** A rule among the center's rules takes a ligand when the ligand matches one of its `ligands`
(`isLigand`).

**Windows are each rule's own.** Two rules that take the same center and ligand keep their own windows: a ligand is in a
rule's shell when that rule's window holds its distance, never by another rule's wider window (audit A4.11). The
coordination bounds (`min_coordination`, `max_coordination`) are per rule too.

**Links.** The rules that link two atoms a and b are the rules of a (its winning kind) that take b, then the rules of b
that take a, each once (`linkRulesOf`). With a hidden label rule at a center, that center contributes none. The bake
stores a link's rule as its position in that list, mapped to an id by the page, and a polyhedron reads only the links of
its own rule. A link's cutoff is directed (the largest `max_distance` of the rules of the center that take the ligand);
the bake searches with the larger of the two directions.

**A polyhedron knows its rule by id.** The whole-run scene adopts the frame-0 polyhedra by rule id, not by center and
name: today `ownedByCenter` (`motion-polyhedra.ts`) takes the first visible rule matching the center whose
`polyhedronName` equals the polyhedron's name, which two rules of one center can share. The static compile hands the
rule id of each polyhedron and bond primitive to the page in memory, beside the scene; `scene.json` does not change.

## The style panel

- A row of the Bonds or Shapes section is a rule, held by its token.
- **Ownership is per rule (decided).** Detection owns the rows it made, as a set of tokens per structure (page-only,
  `ui/structure-model.ts`; rebuilt from detection when a structure loads, so nothing saved changes). Editing a row takes
  its token out of the set; re-detect replaces only the rows whose tokens are in it; Clear automatic removes them. When
  re-detect places a rule, it is matched to an existing row by match, names and window, not by names alone, so a user's
  O...H rule is never taken for the detected O-H one. The same holds for automatic polyhedra and rings, which are keyed
  today by center label and ring pattern (`shapes-nodes.ts` `automatic.has(rule.center)`). (Before: `pairOf`, the two
  sorted names, keyed ownership, and "the first rule of a pair" was the automatic one, audit A5.2's fix; a user rule placed
  before the detected one of the same pair was taken for it.) `config-edit-ownership.ts` keys rows by token.
- A row's rule comes from its token, never from its title or length text.
- **A bond picked on the stage opens the rule that draws it (decided):** in a static view `drawingBondRule(a, b,
  length)`, with visibility and the hidden-label precedence; in a trajectory, the drawn bond's own rule id (the bake may
  hold a pair outside its static window). (Before: `styleTargetOf`, `style-target.ts`, took the first label rule of the
  pair whose window covered the length, then the first element rule, without those checks.) A pick no rule draws opens
  no row.
- **A polyhedron picked on the stage opens the rule that made it**, by the primitive's rule id. (Before: the first label
  rule whose center is the label parsed from the readout text, else the first element rule, ignoring visibility.)
- **Exceptions follow the precedence.** An element rule's exceptions shown in the panel (`exceptionsOf`) are the label
  rules that take pairs or centers from it: for bonds, the label rules whose two names map to its element pair
  (`bonds-nodes.ts`, unchanged); for polyhedra, the label rules whose center maps to its center element, whatever their
  ligands (`shapes-nodes.ts`: the ligand-overlap condition goes with the per-ligand claim). Cluster exceptions are a
  separate rule type and stay.

## API (TypeScript, `web/src/compile/rule-book.ts`)

    resolveRules(config: { bonds: BondRule[]; polyhedra: PolyhedronRule[] }): RuleBook

    interface SiteName { label: string; element: string }
    type BondRuleId = number      // index into config.bonds, for this book
    type PolyRuleId = number      // index into config.polyhedra, for this book

    interface RuleBook {
      bonds: readonly BondRule[]; polyhedra: readonly PolyhedronRule[]   // the config's lists, by id

      // Bonds
      bondRulesOf(a: SiteName, b: SiteName): readonly BondRuleId[]          // visible, precedence applied, config order
      drawingBondRule(a: SiteName, b: SiteName, d: number): BondRuleId | null
      bondCutoff(a: SiteName, b: SiteName): number                          // largest max_distance of bondRulesOf, 0 for none
      labelRuleNames(a: SiteName, b: SiteName): boolean                     // a label rule, visible or hidden, names the pair
      completionRulesOf(ligand: SiteName, partner: SiteName): readonly BondRuleId[]

      // Polyhedra
      centerRulesOf(center: SiteName): readonly PolyRuleId[]                // visible, precedence applied, config order
      takes(rule: PolyRuleId, ligand: SiteName): boolean                    // the rule names the ligand
      linkRulesOf(a: SiteName, b: SiteName): readonly PolyRuleId[]
      linkCutoff(center: SiteName, ligand: SiteName): number                // directed

      // The pairs any rule names, among the given names (the bake's candidate search)
      namedPairs(names: Iterable<SiteName>): Iterable<[SiteName, SiteName]>
    }

Lookups are by name: a `Site`, a scene point or a bake kind is passed as its (label, element), and no caller builds a fake
`Site`. The book is resolved from the rules alone; a structure's names are needed only to list pairs.

**Size and cost.** Bond lookups are two maps keyed by the names rules use: the label pairs label rules name (hidden ones
included, for precedence) and the element pairs element rules name. Polyhedra: label centers (hidden included) and
element centers, each to its rules. A bond query is two map reads; a polyhedron query reads one center's rules. The
book's size grows with the rules, never with the square of a structure's names: 3,000 unique labels and one element
rule `Fe`-`O` is one entry. `namedPairs` is computed when asked, from the rules' names and the structure's; the bake reads
cutoffs per pair from the book instead of filling dense tables.

## What the book is not

- It holds no distances measured from a structure, no neighbor lists and no shown set: `findBonds`, `findPolyhedra`, the
  bake's passes and the whole-run scene stay where they are and ask the book.
- It does not resolve materials, colors or styles (`style-resolve.ts`, `materials.ts`): `Coloring.bond` and
  `Coloring.polyhedron` take a rule already chosen.
- Cluster rules and rule detection (`default-rules.ts`, `default-shapes.ts`, `default-rings.ts`, `clusters.ts`) make
  rules or match their own rule type; `ruleNameMatches` stays in `compile/sites.ts` for them.

## Python

The Python compile keeps its predicates; their behavior is this contract's, and the parity tests compare outputs. The
center precedence (decided) changes `compile/polyhedra.py` in the same commit as the TS side: `rules_for_center` takes all
rules (it needs the hidden label rules) and applies the precedence, `claimed_by_label_rule` and the per-ligand claim in
`find_polyhedra` go (callers that pass a one-rule list, e.g. `tests/test_labels.py`, pass the full list). Ownership and
the stage pick are TS only. Whether Python gets a book of its own is step 10's question.

## Tests

- A Vitest table of the rules above, one case per sentence: label over element, a hidden label rule taking a pair away,
  both window edges, the drawing rule by distance, completion per rule, two polyhedron rules with their own windows, a
  label name equal to an element symbol, 3,000 labels with one element rule holding one entry.
- The decided changes, each pinned on both sides where both have it:
  - a center matched by a label and an element rule gets only the label rule's shells; a hidden label rule leaves the
    center with none (Vitest, pytest, a parity case);
  - two rules of one pair (O-H covalent and O...H hydrogen bond): the user's rule placed first is not automatic,
    re-detect does not replace it or duplicate the detected one, editing the detected one releases only it; the same for
    two shells of one center (Vitest on the config edits, the style pane test);
  - a bond picked on the stage opens the rule that draws it, not a hidden rule or an element rule a hidden label rule
    overrides; a polyhedron picked opens its own rule (Vitest on `styleTargetOf`, the style pane test).
- While callers move, a Vitest property test compares the book with the predicates it replaces (except where a decided
  change applies) on generated configs and names; it goes with the last predicate.
- Unchanged and guarding: the bake/static differential (`test_ts_differential.py`), the parity tests, the golden scenes,
  `test_3c_bake.py` (its 3c-5 case becomes a book test).

## Consumers, in the order they move

1. Static compile: `compile/bonds.ts` (`rulesNaming`, `bestBondRule`, `labelRuleNames`, completion), `compile/polyhedra.ts`
   (`rulesForCenter`, `takesLigand` and `claimedByLabelRule`, which go), `compile/molecules.ts` (`bestBondRule`), and
   through `findBonds` / `findPolyhedra` the selection's `shell_of`, `outside-sites.ts` and `applySelection`. The compile
   returns each bond and polyhedron primitive's rule id beside the scene.
2. Bake: `motion-compile/motion-rules.ts` (`bakeRules`: no kinds of its own, no `siteLike`; cutoffs and ordered windows
   from the book; `rulesTaking`, `linkRulesOf`; `bondBreakLengths`), `motion-bonds.ts` (`bondRuleOf` goes: positions map to
   ids with the book), `motion-polyhedra.ts` (the center loop, `centerRunsSteps`' `wanting`, `centersOf`, `groupsOf`, and
   `ownedByCenter` by rule id), `motion/bake.ts` (its candidate search over `namedPairs`).
3. Style panel and config edits: tokens in `config-edit-*.ts` and `config-edit-ownership.ts`; `ui/structure-model.ts`
   (ownership sets of tokens); `bonds-nodes.ts` (`isFirstOfPair` goes), `shapes-nodes.ts` (ownership, exceptions),
   `style-target.ts` (bond and polyhedron targets by rule id), `rule-tabs.ts` (no matching of its own).

## Decided by the owner (2026-12-01)

1. **A rule is identified by itself, never by its pair (supersedes "the pair key includes `match`").** Several rules can
   name one pair or center (O-H and O...H are separate entries), so ownership and panel rows hold page-only rule tokens;
   detection's ownership is a set of tokens, and re-detect matches by match, names and window.
2. **A label rule takes the whole center.** An element polyhedron rule makes no shell around a center that a label rule,
   visible or hidden, matches.
3. **A picked bond opens the rule that draws it** (`drawingBondRule`, or the baked rule in a trajectory), with visibility
   and the hidden-label precedence; a picked polyhedron opens the rule that made it.
