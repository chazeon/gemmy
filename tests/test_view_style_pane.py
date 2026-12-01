"""The style sections' descriptions (web/src/react/style-panel/pane-model.ts) in node: the nodes a section draws for the
rocksalt config, the commit of a control (the edited config it makes), the structure key that tells a rebuild from a
value refresh, and the names a text control reads. The adapter that draws the nodes (tweakpane-adapter.ts) needs a DOM,
so the browser test covers it. The module runs in node, bundled by tests/viewer_bundle.py."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from viewer_bundle import available, node_json

ROCKSALT = Path(__file__).resolve().parent / "fixtures" / "rocksalt"

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")


def _rocksalt() -> dict[str, Any]:
    return json.loads((ROCKSALT / "config.json").read_text(encoding="utf-8"))


def test_rocksalt_atoms_are_one_folder_per_name_with_show_color_and_radius() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const colors = { scheme: "vesta", table: {}, change: () => config,
elementOf: (n) => n, countOf: () => 1 };
const nodes = atomsNodesOf(config, ["Mg", "O"], () => {}, colors);
result = {
  scheme: { kind: nodes[0].kind, label: nodes[0].label, value: nodes[0].value, options: nodes[0].options },
  reset: { kind: nodes[1].kind, title: nodes[1].title },
  folders: nodes.slice(2).map((folder) => ({
    title: folder.title,
    children: folder.children.map((control) => [control.kind, control.label, control.value]),
  })),
};
""",
        _rocksalt(),
    )
    assert result["scheme"] == {
        "kind": "list",
        "label": "Color scheme",
        "value": "vesta",
        "options": [
            {"text": "Auto", "value": "auto"},
            {"text": "VESTA", "value": "vesta"},
            {"text": "Jmol", "value": "jmol"},
            {"text": "Modern", "value": "modern"},
            {"text": "Tailwind", "value": "tailwind"},
            {"text": "Print", "value": "print"},
            {"text": "Night", "value": "dark"},
            {"text": "Pastel", "value": "pastel"},
            {"text": "Watercolor", "value": "watercolor"},
            {"text": "Mid-century", "value": "midcentury"},
            {"text": "Open Color", "value": "opencolor"},
            {"text": "Color-blind safe", "value": "cvd"},
            {"text": "Nippon", "value": "nippon"},
            {"text": "Zhongguo", "value": "zhongguo"},
            {"text": "Hokusai", "value": "hokusai"},
            {"text": "Klimt", "value": "klimt"},
            {"text": "Van Gogh", "value": "vangogh"},
            {"text": "Renoir", "value": "renoir"},
        ],
    }
    assert result["reset"] == {"kind": "button", "title": "Reset colors to scheme"}
    folders = result["folders"]
    assert [folder["title"] for folder in folders] == ["Mg", "O"]
    mg = folders[0]["children"]
    # The eye on the folder title is the show control: the folder holds the color and the radius.
    assert [kind for kind, _, _ in mg] == ["list", "color", "number"]
    assert [label for _, label, _ in mg] == ["Element", "Color", "Radius"]
    assert mg[0][2] == "Mg"
    assert mg[1][2] == {"r": 0.2, "g": 0.7, "b": 0.3, "a": 1}
    assert mg[2][2] == pytest.approx(0.4)


def test_a_control_commits_the_edited_config() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const colors = { scheme: "vesta", table: {}, change: () => config,
elementOf: (n) => n, countOf: () => 1 };
const nodes = atomsNodesOf(config, ["Mg", "O"], (edit) => edits.push(edit()), colors);
const [, color, radius] = nodes[3].children;
nodes[3].visible.commit(false);
radius.commit(0.5);
color.commit({ r: 0, g: 0, b: 1, a: 1 });
result = {
  hidden: edits[0].elements.O.visible,
  radius: edits[1].elements.O.radius,
  color: edits[2].elements.O.color,
  untouched: edits[2].elements.Mg.radius,
};
""",
        _rocksalt(),
    )
    assert result["hidden"] is False
    assert result["radius"] == pytest.approx(0.5)
    assert result["color"] == [0, 0, 1, 1]
    assert result["untouched"] == pytest.approx(0.4)


def test_a_bond_folder_titles_its_pair_and_its_window_is_a_domain_from_zero() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const distances = new Map([[elementPairKey("O", "Mg"), [1.9, 2.1, 2.2]]]);
const [, bond] = bondsRuleNodes({ tabs: null, config, names: ["Mg", "O"], distances, apply: () => {}, draft: null,
  onDraft: () => {}, automatic: new Set(), detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [],
});
const window = bond.children.find((control) => control.kind === "interval");
result = { title: bond.title, min: window.min, max: window.max, step: window.step, value: window.value };
""",
        _rocksalt(),
    )
    assert result["title"] == "Mg–O"
    assert result["min"] == 0
    assert result["max"] == pytest.approx(2.45)
    assert result["step"] == pytest.approx(0.01)
    assert result["value"] == [1.8, 2.4]


def test_an_element_rule_keeps_its_window_histogram_when_the_label_file_renames_its_element() -> None:
    # R3.3: C is renamed C_surface, so the flat list's distances are keyed by that label; the rule names the element.
    result = node_json(
        """
let result;
const config = parseSceneConfig({ bonds: [{ a: "C", b: "O", match: "elements", min: 0.4, max: 1.6 }] });
const labels = [{ label: "C_surface", element: "C", count: 1 }, { label: "O", element: "O", count: 1 }];
const labelDistances = new Map([[elementPairKey("C_surface", "O"), [1.2]]]);
const distances = withElementPairs(labelDistances, labels);
const [, bond] = bondsRuleNodes({ tabs: null, config, names: ["C_surface", "O"], distances, apply: () => {},
  draft: null, onDraft: () => {}, automatic: new Set(), detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [],
});
const window = bond.children.find((control) => control.kind === "interval");
result = { counts: window.histogram.counts, labelPair: distances.get(elementPairKey("C_surface", "O")) };
""",
        {},
    )
    assert sum(result["counts"]) == 1
    assert result["labelPair"] == [1.2]


def test_the_key_keeps_its_shape_when_only_values_change_and_moves_when_a_rule_is_added() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const distances = new Map([[elementPairKey("Mg", "O"), [2.1]], [elementPairKey("O", "O"), [2.9]]]);
const nodesFor = (cfg, draft = null) =>
  bondsRuleNodes({ tabs: null, config: cfg, names: ["Mg", "O"], distances, apply: () => {}, draft, onDraft: () => {},
  automatic: new Set(), detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [],
});
const before = structureKey(nodesFor(config));
const thinner = { ...args[0], bonds: [{ ...args[0].bonds[0], radius: 0.2 }] };
const recolored = structureKey(nodesFor(parseSceneConfig(thinner)));
const withDraft = structureKey(nodesFor(config, ["Mg", "O"]));
result = { same: before === recolored, draft: before === withDraft };
""",
        _rocksalt(),
    )
    assert result == {"same": True, "draft": False}


def test_a_color_is_hex_with_eight_digits_when_its_row_takes_alpha() -> None:
    result = node_json(
        """
let result;
const half = { r: 0.5, g: 0.5, b: 1, a: 0.5 };
const solid = { r: 0.5, g: 0.5, b: 1, a: 1 };
result = {
  solidWithAlpha: toHex(solid, true),
  solidNoAlpha: toHex(solid, false),
  translucentWithAlpha: toHex(half, true),
  translucentNoAlpha: toHex(half, false),
  sixDigitKeepsAlpha: fromHex("#8080ff", half),
  eightDigitSameAlpha: fromHex("#8080ff80", half),
  eightDigitNewAlpha: fromHex("#8080ff40", half),
  notHex: fromHex("red", half),
};
""",
    )
    assert result["solidWithAlpha"] == "#8080ffff"
    assert result["solidNoAlpha"] == "#8080ff"
    assert result["translucentWithAlpha"] == "#8080ff80"
    assert result["translucentNoAlpha"] == "#8080ff"
    assert result["sixDigitKeepsAlpha"] == {"r": 128 / 255, "g": 128 / 255, "b": 1, "a": 0.5}
    assert result["eightDigitSameAlpha"] == {"r": 128 / 255, "g": 128 / 255, "b": 1, "a": 0.5}
    assert result["eightDigitNewAlpha"]["a"] == pytest.approx(64 / 255)
    assert result["notHex"] is None


def test_a_color_row_takes_alpha_while_it_is_solid() -> None:
    # The flag is the color's kind, not its value: a solid polyhedron offers alpha, and so do the atoms, whose config
    # color takes alpha too (ElementStyle, like every color field of the config).
    result = node_json(
        """
let result;
// The rocksalt polyhedron is see-through (alpha 0.2): made solid here, the row must still take alpha.
const solid = structuredClone(args[0]);
solid.polyhedra[0].color = [0.2, 0.6, 1.0, 1.0];
const config = parseSceneConfig(solid);
const shapes = shapesNodes({ coloring: noColoring(), tabs: null,
  config, names: ["Mg", "O"], distances: new Map(), apply: () => {},
  draft: null, onDraft: () => {}, automatic: new Set(), automaticRings: new Set(), detected: new Map(),
  detect: () => [],
});
const colorOf = (folder) => folder.children.find((control) => control.kind === "color");
// The polyhedron folder is the one with the Image centers control (only polyhedra have it).
const polyhedron = shapes.find((node) => node.children?.some((control) => control.label === "Image centers"));
const colors = { scheme: "vesta", table: {}, change: () => config,
elementOf: (n) => n, countOf: () => 1 };
const atoms = atomsNodesOf(config, ["Mg", "O"], () => {}, colors);
result = {
  polyhedronValue: colorOf(polyhedron).value,
  polyhedronTitle: polyhedron.title,
  polyhedronAlpha: colorOf(polyhedron).alpha,
  atomAlpha: colorOf(atoms[2]).alpha,
  polyhedronHex: toHex(colorOf(polyhedron).value, colorOf(polyhedron).alpha),
};
""",
        _rocksalt(),
    )
    assert result["polyhedronTitle"] == "Mg (O)"
    assert result["polyhedronValue"]["a"] == 1
    assert result["polyhedronAlpha"] is True
    assert result["atomAlpha"] is True
    assert len(result["polyhedronHex"]) == len("#rrggbbaa")


def test_flatten_walks_a_folder_before_its_children() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const colors = { scheme: "vesta", table: {}, change: () => config,
elementOf: (n) => n, countOf: () => 1 };
const flat = flattenPane(atomsNodesOf(config, ["Mg"], () => {}, colors));
result = flat.map((node) => node.label ?? node.title);
""",
        _rocksalt(),
    )
    assert result == ["Color scheme", "Reset colors to scheme", "Mg", "Element", "Color", "Radius"]


def test_a_name_the_structure_lacks_is_refused_with_its_name() -> None:
    result = node_json(
        """
let result;
let message = null;
try {
  namesFromText("O, Fe", ["Mg", "O"]);
} catch (error) {
  message = error.message;
}
result = { picked: namesFromText(" O ,, Mg ", ["Mg", "O"]), message };
""",
    )
    assert result == {"picked": ["O", "Mg"], "message": '"Fe" is not an atom of this structure.'}


def test_the_cell_rows_are_periodic_then_the_box_and_each_axis_commits_on_its_own() -> None:
    # The Cell section (cell-nodes.ts): Periodic is a row of three checks, then the display box's two corners, Keep
    # molecules whole and Reset box, all at the section's top level. Each tick keeps its own commit, and Reset box only
    # edits a boxed cell.
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const nodes = cellNodes(config, config.cell.periodic, false, (edit) => edits.push(edit()));
const box = nodes[1].children;
box[0].commit([0, 0, 0]);
nodes[0].items[1].commit(false);
nodes[2].commit(true);
box[2].commit();
const open = cellNodes(config, [true, true, false], false, () => {});
const madeUp = cellNodes(config, [false, false, false], true, () => {});
result = {
  kinds: nodes.map((node) => node.kind),
  boxRows: box.map((node) => node.label ?? node.title),
  titles: nodes.map((node) => node.title ?? node.label),
  items: nodes[0].items.map((item) => [item.label, item.value]),
  periodic: edits[1].cell.periodic,
  whole: edits[2].cell.whole_molecules,
  edits: edits.length,
  closedTitles: box[0].titles,
  openTitles: open[1].children[0].titles,
  madeUpKinds: madeUp.map((node) => node.kind),
  madeUpText: madeUp[1].text,
};
""",
        _rocksalt(),
    )
    assert result["kinds"] == ["checks", "folder", "checkbox"]
    assert result["titles"] == ["Periodic", "Display box", "Whole molecules"]
    assert result["boxRows"] == ["From", "To", "Reset box"]
    assert result["items"] == [["a", True], ["b", True], ["c", True]]
    assert result["periodic"] == [True, False, True]
    assert result["whole"] is True
    assert (
        result["edits"] == 3
    )  # the From corner, the b tick and Keep molecules whole; the reset of an unboxed cell is no edit
    assert result["closedTitles"] == [None, None, None]  # a periodic axis has no tooltip
    assert result["openTitles"] == [None, None, "c is not periodic: the display box cuts"]
    assert result["madeUpKinds"] == ["checks", "note", "folder", "checkbox"]
    assert result["madeUpText"] == "No cell in the file: the box is made up around the atoms."


def test_a_polyhedron_folder_has_image_centers_and_show_center_atom() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const shapes = shapesNodes({ coloring: noColoring(), tabs: null,
  config, names: ["Mg", "O"], distances: new Map(), apply: (edit) => edits.push(edit()),
  draft: null, onDraft: () => {}, automatic: new Set(), automaticRings: new Set(), detected: new Map(),
  detect: () => [],
});
const [, polyhedron] = shapes;
const labels = polyhedron.children.map((control) => control.label);
const imageCenters = polyhedron.children.find((control) => control.label === "Image centers");
const centerAtom = polyhedron.children.find((control) => control.label === "Show center atom");
imageCenters.commit(true);
centerAtom.commit(false);
result = {
  labels,
  imageCentersValue: imageCenters.value,
  centerAtomValue: centerAtom.value,
  imageCenters: edits[0].polyhedra[0].image_centers,
  centerHidden: edits[1].elements[polyhedron.title.split(" ")[0]].visible,
  centerName: polyhedron.title,
};
""",
        _rocksalt(),
    )
    assert "Image centers" in result["labels"]
    assert "Show center atom" in result["labels"]
    assert result["imageCenters"] is True
    assert result["centerHidden"] is False
    assert result["centerAtomValue"] is True


def test_the_add_polyhedron_flow_hides_the_bonds_it_replaces() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const draft = { kind: "polyhedron", center: "O", ligands: "Mg", clusterKind: "molecule", atoms: "" };
const shapes = shapesNodes({ coloring: noColoring(), tabs: null,
  config, names: ["Mg", "O"], distances: new Map([[elementPairKey("O", "Mg"), [2.1]]]),
  apply: (edit) => edits.push(edit()), draft, onDraft: () => {}, automatic: new Set(), automaticRings: new Set(),
  detected: new Map(), detect: () => [],
});
const addFolder = shapes.find((node) => node.title === "New shape");
const [add] = addFolder.children.slice(-1);
add.commit();
const edited = edits[0];
result = {
  polyhedra: edited.polyhedra.length,
  added: edited.polyhedra[edited.polyhedra.length - 1].image_centers,
  bondsHidden: edited.bonds.map((rule) => rule.visible),
};
""",
        _rocksalt(),
    )
    assert result["polyhedra"] == 2
    assert result["added"] is True
    assert result["bondsHidden"] == [False] * len(result["bondsHidden"])


def test_the_detect_group_leads_the_bonds_and_its_actions_are_labeled() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const nodes = bondsRuleNodes({ tabs: null,
  config, names: ["Mg", "O"], distances: new Map(), apply: () => {}, draft: null, onDraft: () => {},
  automatic: new Set(), detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [],
});
result = { title: nodes[0].title, labels: nodes[0].children.map((control) => control.label ?? control.title) };
""",
        _rocksalt(),
    )
    assert result["title"] == "Detect from radii"
    assert result["labels"] == ["Tolerance", "Metal pairs", "Re-detect", "Clear automatic"]


def test_an_automatic_rule_is_tagged_and_its_first_edit_ends_the_tag() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const identity = pairOf({ a: "Mg", b: "O" });  // the automatic set holds element pairs
const automatic = new Set([identity]);
const edits = [];
const [, bond] = bondsRuleNodes({ tabs: null,
  config, names: ["Mg", "O"], distances: new Map(), apply: (edit) => edits.push(edit()), draft: null, onDraft: () => {},
  automatic, detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [],
});
const tagged = bond.origin;
bond.visible.commit(false);
result = { tagged, stillAutomatic: automatic.has(identity), hidden: edits[0].bonds[0].visible };
""",
        _rocksalt(),
    )
    assert result["tagged"] == "automatic"
    assert result["stillAutomatic"] is False
    assert result["hidden"] is False


def test_a_second_rule_of_an_automatic_pair_is_the_users_and_editing_it_keeps_the_automatic_one() -> None:
    # The automatic Mg-O rule is the first of its pair; a rule added after it is the user's. Editing the user's rule
    # leaves the pair owned (Clear automatic still removes the first rule); editing the first ends its automatic status.
    result = node_json(
        """
let result;
const config = parseSceneConfig({ bonds: [{ a: "Mg", b: "O", min: 1, max: 3 }, { a: "Mg", b: "O", min: 3, max: 4 }] });
const identity = pairOf({ a: "Mg", b: "O" });
const automatic = new Set([identity]);
const edits = [];
const nodes = () => bondsRuleNodes({ tabs: null, config, names: ["Mg", "O"], distances: new Map(),
  apply: (edit) => edits.push(edit()), draft: null, onDraft: () => {}, automatic, detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [] });
const [, first, second] = nodes();
const origins = [first.origin, second.origin];
second.visible.commit(false);
const afterSecond = automatic.has(identity);
first.visible.commit(false);
result = { origins, afterSecond, afterFirst: automatic.has(identity) };
""",
        {},
    )
    assert result == {"origins": ["automatic", "manual"], "afterSecond": True, "afterFirst": False}


def test_re_detect_replaces_the_automatic_rules_and_marks_the_detected_ones() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const identity = pairOf({ a: "Mg", b: "O" });  // the automatic set holds element pairs
const automatic = new Set([identity]);
const detected = parseSceneConfig({ bonds: [{ a: "O", b: "O", min: 2.5, max: 3.0 }] }).bonds;
const edits = [];
const nodes = bondsRuleNodes({ tabs: null,
  config, names: ["Mg", "O"], distances: new Map(), apply: (edit) => edits.push(edit()), draft: null, onDraft: () => {},
  automatic, detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => detected,
});
nodes[0].children.find((control) => control.title === "Re-detect").commit();
result = {
  bonds: edits[0].bonds.map((rule) => [rule.a, rule.b]),
  marked: [...automatic],
};
""",
        _rocksalt(),
    )
    assert result["bonds"] == [["O", "O"]]  # the Mg-O automatic rule is replaced; nothing else was in the config
    assert result["marked"] == ['["O","O"]']


# The Re-detect and Clear buttons call the same commit functions the page does; each press here builds the section again
# from the config the last press made, as the page does.
PRESS_HELPERS = """
const press = (current, automatic, detected, detection, title) => {
  let next = null;
  const nodes = bondsRuleNodes({ tabs: null,
    config: current, names: ["Mg", "O"], distances: new Map(), apply: (edit) => { next = edit(); }, draft: null,
    onDraft: () => {}, automatic, detected: new Map(), detection, onDetection: () => {},
    detect: () => detected,
  });
  nodes[0].children.find((control) => control.title === title).commit();
  return next;
};
const detectOf = (min, max) => parseSceneConfig({ bonds: [{ a: "Mg", b: "O", min, max }] }).bonds;
"""


def test_re_detect_twice_gives_equal_configs_and_the_same_owned_pairs() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
"""
        + PRESS_HELPERS
        + """
const automatic = new Set([pairOf({ a: "Mg", b: "O" })]);
const detected = detectOf(1.8, 2.4);
const once = press(config, automatic, detected, { tolerance: 0.15, metalPairs: false }, "Re-detect");
const twice = press(once, automatic, detected, { tolerance: 0.15, metalPairs: false }, "Re-detect");
result = { equal: JSON.stringify(once) === JSON.stringify(twice), owned: [...automatic] };
""",
        _rocksalt(),
    )
    assert result == {"equal": True, "owned": ['["Mg","O"]']}


def test_re_detect_after_a_tolerance_change_replaces_the_window_in_place() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
"""
        + PRESS_HELPERS
        + """
const automatic = new Set([pairOf({ a: "Mg", b: "O" })]);
const wider = press(config, automatic, detectOf(1.8, 2.7), { tolerance: 0.3, metalPairs: false }, "Re-detect");
result = { count: wider.bonds.length, max: wider.bonds[0].max_distance };
""",
        _rocksalt(),
    )
    assert result == {"count": 1, "max": pytest.approx(2.7)}


def test_a_user_edited_pair_is_not_detected_again() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
"""
        + PRESS_HELPERS
        + """
const automatic = new Set([pairOf({ a: "Mg", b: "O" })]);
let edited = null;
const bond = bondsRuleNodes({ tabs: null,
  config, names: ["Mg", "O"], distances: new Map(), apply: (edit) => { edited = edit(); }, draft: null,
  onDraft: () => {}, automatic, detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {},
  detect: () => [],
})[1];
(bond.visible ?? bond.children.find((control) => control.label === "Show")).commit(false);
const again = press(edited, automatic, detectOf(1.8, 2.4), { tolerance: 0.15, metalPairs: false }, "Re-detect");
result = { count: again.bonds.length, hidden: again.bonds[0].visible === false, owned: [...automatic] };
""",
        _rocksalt(),
    )
    assert result == {"count": 1, "hidden": True, "owned": []}


def test_clear_then_re_detect_restores_the_same_pairs() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
"""
        + PRESS_HELPERS
        + """
const automatic = new Set([pairOf({ a: "Mg", b: "O" })]);
const detected = detectOf(1.8, 2.4);
const cleared = press(config, automatic, detected, { tolerance: 0.15, metalPairs: false }, "Clear automatic");
const cleared_owned = [...automatic];
const restored = press(cleared, automatic, detected, { tolerance: 0.15, metalPairs: false }, "Re-detect");
result = {
  cleared: cleared.bonds.length,
  clearedOwned: cleared_owned,
  pairs: restored.bonds.map((r) => [r.a, r.b]),
  owned: [...automatic],
};
""",
        _rocksalt(),
    )
    assert result == {"cleared": 0, "clearedOwned": [], "pairs": [["Mg", "O"]], "owned": ['["Mg","O"]']}


def test_a_pick_names_the_style_it_uses_an_atom_a_bond_a_polyhedron_or_none() -> None:
    # style-target.ts: the folder a click shows for each kind of object: the Atoms folder of its label; the Bonds
    # folder of the first rule of its label pair whose window covers its length; the Shapes folder of its center's rule.
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const rule = config.bonds[0];
const middle = (rule.min_distance + rule.max_distance) / 2;
const pair = [{ label: rule.a, ref: null }, { label: rule.b, ref: null }];
result = {
  atom: styleTargetOf(
    { kind: "atom", label: "Mg", ref: null, fractional: null, cartesian: "0", host: null, neighbors: null },
    config,
  ),
  bond: styleTargetOf({ kind: "bond", name: "bond", length: String(middle), ends: pair }, config),
  outside: styleTargetOf(
    { kind: "bond", name: "bond", length: String(rule.max_distance + 1), ends: pair },
    config,
  ),
  none: styleTargetOf({ kind: "none" }, config),
};
""",
        _rocksalt(),
    )
    assert result["atom"] == {"section": "atoms", "key": "Mg", "tab": "labels"}
    assert result["bond"]["section"] == "bonds"
    assert result["outside"] is None
    assert result["none"] is None


def test_a_pick_of_a_c_dna_atom_reveals_the_c_dna_folder_and_the_rules_that_name_it() -> None:
    # The species label is the identity: a C_dna atom is styled by the C_dna folder, its bond by the C_dna–O rule, and
    # its polyhedron by the rule centered on C_dna. A rule centered on the element C does not match the label C_dna.
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const bond = { ...config.bonds[0], a: "C_dna", b: "O" };
const middle = (bond.min_distance + bond.max_distance) / 2;
const polyhedron = { ...config.polyhedra[0], center: "C_dna" };
const withBond = { ...config, bonds: [bond], polyhedra: [polyhedron] };
const ends = [{ label: "C_dna", ref: "1" }, { label: "O", ref: "2" }];
const onElement = { ...withBond, polyhedra: [{ ...polyhedron, center: "C" }] };
const center = "C_dna at (0.0, 0.0, 0.0)";
const polyhedronPick = { kind: "polyhedron", name: "C6", center, bonds: "", mean: "", delta: "" };
result = {
  atom: styleTargetOf(
    { kind: "atom", label: "C_dna", ref: "1", fractional: null, cartesian: "0", host: null, neighbors: null },
    withBond,
  ),
  bond: styleTargetOf({ kind: "bond", name: "C_dna–O bond", length: String(middle), ends }, withBond),
  polyhedron: styleTargetOf(polyhedronPick, withBond),
  polyhedronOnElement: styleTargetOf(polyhedronPick, onElement),
  bondOnElement: styleTargetOf(
    { kind: "bond", name: "C–O bond", length: String(middle), ends: [{ label: "C", ref: null }, ends[1]] },
    withBond,
  ),
};
""",
        _rocksalt(),
    )
    assert result["atom"] == {"section": "atoms", "key": "C_dna", "tab": "labels"}
    assert result["bond"] == {"section": "bonds", "key": "bond:0", "tab": "labels"}
    assert result["polyhedron"]["section"] == "shapes"
    assert result["polyhedronOnElement"] is None
    assert result["bondOnElement"] is None


def test_a_write_is_not_a_commit_and_a_same_value_is_not_an_edit() -> None:
    # tweakpane-commit.ts: the adapter's own writes (and its refresh) run inside WriteGate.run, so the changes Tweakpane
    # reports from them are not commits; the gate opens again after a write that throws. sameValue compares committed
    # values by their entries, so a commit that sets a node's own value is skipped.
    result = node_json(
        """
let result;
const gate = new WriteGate();
const seen = [];
gate.run(() => seen.push(gate.accepts()));
seen.push(gate.accepts());
try {
  gate.run(() => {
    throw new Error("a failed write");
  });
} catch {}
seen.push(gate.accepts());
result = {
  during: seen[0],
  after: seen[1],
  afterThrow: seen[2],
  sameRgba: sameValue({ r: 1, g: 0, b: 0.5, a: 1 }, { r: 1, g: 0, b: 0.5, a: 1 }),
  differentRgba: sameValue({ r: 1, g: 0, b: 0.5, a: 1 }, { r: 1, g: 0, b: 0.5, a: 0.5 }),
  sameWindow: sameValue([0.5, 2], [0.5, 2]),
  differentWindow: sameValue([0.5, 2], [0.5, 2.5]),
  arrayAndObject: sameValue([], {}),
  primitives: [sameValue(3, 3), sameValue(3, "3"), sameValue(false, 0)],
};
""",
    )
    assert result["during"] is False
    assert result["after"] is True
    assert result["afterThrow"] is True
    assert result["sameRgba"] is True
    assert result["differentRgba"] is False
    assert result["sameWindow"] is True
    assert result["differentWindow"] is False
    assert result["arrayAndObject"] is False
    assert result["primitives"] == [True, False, False]


def test_a_new_pick_of_the_same_shape_retitles_the_selection_folder() -> None:
    # The structure key keeps a folder's title: an Si atom picked after an O atom has the same rows, and only a rebuild
    # shows the new heading, where a value-only refresh would keep "O atom".
    result = node_json(
        """
let result;
const actions = { center() {}, along() {}, copy() {} };
const atom = (label) => ({
  kind: "atom", label, ref: "1", fractional: "0, 0, 0", cartesian: "1, 2, 3", host: null, neighbors: null,
});
const oxygen = selectionNodes(atom("O"), actions);
const silicon = selectionNodes(atom("Si"), actions);
result = {
  titles: [oxygen[0].title, silicon[0].title],
  sameShape: structureKey(oxygen) === structureKey(silicon),
};
""",
        _rocksalt(),
    )
    assert result == {"titles": ["O atom", "Si atom"], "sameShape": False}


def test_defaults_are_set_only_in_scope_and_a_reset_commits_the_default() -> None:
    # The scheme's style is an atom's default, the detected values a detected bond's, and the user's own rule (no
    # detected entry) has none. A reset commits the default through the node's own commit.
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const user = structuredClone(config.bonds[0]);
user.a = "O"; user.b = "O";
config.bonds.push(user);
const edits = [];
const apply = (edit) => edits.push(edit());
const withStyle = parseSceneConfig({ ...args[0], element_styles: { O: { color: [0.9, 0.1, 0.1, 1], radius: 0.7 } } });
config.element_styles = withStyle.element_styles;
const colors = { scheme: "vesta", table: {}, change: () => config,
  elementOf: (n) => n, countOf: () => 1 };
const atoms = atomsNodesOf(config, ["Mg", "O"], apply, colors);
const [, oColor, oRadius] = atoms[3].children;
const [, mgColor, mgRadius] = atoms[2].children;
const detected = new Map([[bondDefaultKey(pairOf(config.bonds[0])), { radius: 0.1 }]]);
const bonds = bondsRuleNodes({ tabs: null, config, names: ["Mg", "O"], distances: new Map(), apply,
  draft: null, onDraft: () => {}, automatic: new Set(), detected, detection: { tolerance: 0.15, metalPairs: false },
  onDetection: () => {}, detect: () => [] });
const detectedRule = bonds.find((node) => node.title === "Mg–O");
const userRule = bonds.find((node) => node.title === "O–O");
oRadius.commit(oRadius.default);
result = {
  atomDefaults: { O: [oColor.default, oRadius.default], Mg: [mgColor.default, mgRadius.default] },
  detectedDefaults: detectedRule.children.filter((c) => c.default !== undefined).map((c) => [c.label, c.default]),
  userDefaults: userRule.children.filter((c) => c.default !== undefined).map((c) => c.label),
  changed: [isChangedFromDefault(oRadius), isChangedFromDefault(mgRadius)],
  resetRadius: edits[0].elements.O.radius,
};
""",
        _rocksalt(),
    )
    # A label's reset dot returns to what its element gives it: O's element style, the "default" entry for Mg.
    gray = {"r": 0.8, "g": 0.8, "b": 0.8, "a": 1}
    assert result["atomDefaults"] == {"O": [{"r": 0.9, "g": 0.1, "b": 0.1, "a": 1}, 0.7], "Mg": [gray, 0.3]}
    # A bond's color row always has a reset target: the color it follows (its material's gray while it follows the
    # scheme). A rule's own color is removed by it.
    gray = {"r": 0.85, "g": 0.85, "b": 0.85, "a": 1}
    assert result["detectedDefaults"] == [["Radius", 0.1], ["Color", gray]]
    assert result["userDefaults"] == ["Color"]
    assert result["changed"] == [True, True]  # each label's own radius differs from its element's
    assert result["resetRadius"] is None  # a reset gives the field back to the element


def test_a_bond_draft_lands_after_the_last_bond_rule_and_is_expanded() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const twoRules = { ...config, bonds: [...config.bonds, { ...config.bonds[0], a: "O", b: "O" }] };
const nodes = bondsRuleNodes({ tabs: null,
  config: twoRules, names: ["Mg", "O"], distances: new Map(), apply: () => {}, draft: ["O", "Mg"], onDraft: () => {},
  automatic: new Set(), detected: new Map(), detection: { tolerance: 0.15, metalPairs: false },
  onDetection: () => {}, detect: () => [],
});
const last = nodes[nodes.length - 1];
result = { titles: nodes.map((node) => node.title), draft: last.draft, expanded: last.expanded };
""",
        _rocksalt(),
    )
    assert result["titles"] == ["Detect from radii", "Mg–O", "O–O", "New bond"]
    assert result["draft"] is True
    assert result["expanded"] is True


def test_a_shape_draft_lands_after_the_last_polyhedron_or_the_last_cluster() -> None:
    result = node_json(
        """
let result;
const base = parseSceneConfig(args[0]);
const cluster = { kind: "molecule", atoms: ["Mg", "O"], min: 1.8, max: 2.4 };
const config = parseSceneConfig({ ...args[0], clusters: [cluster] });
const input = (draft) => ({ coloring: noColoring(), tabs: null,
  config, names: ["Mg", "O"], distances: new Map(), apply: () => {}, draft, onDraft: () => {},
  automatic: new Set(), automaticRings: new Set(), detected: new Map(), detect: () => [],
});
const titlesOf = (draft) => shapesNodes(input(draft)).map((node) => node.title);
const polyhedronDraft = { kind: "polyhedron", center: "", ligands: "", clusterKind: "molecule", atoms: "" };
const clusterDraft = { ...polyhedronDraft, kind: "cluster" };
result = {
  none: titlesOf(null),
  polyhedron: titlesOf(polyhedronDraft),
  cluster: titlesOf(clusterDraft),
  base: shapesNodes({ coloring: noColoring(), tabs: null, ...input(null), config: base }).map((node) => node.title),
};
""",
        _rocksalt(),
    )
    assert result["none"] == ["Detect shapes", "Mg (O)", "Mg, O 4+-molecule"]
    assert result["polyhedron"] == ["Detect shapes", "Mg (O)", "New shape", "Mg, O 4+-molecule"]
    assert result["cluster"] == ["Detect shapes", "Mg (O)", "Mg, O 4+-molecule", "New shape"]
    assert result["base"] == ["Detect shapes", "Mg (O)"]


# ---- the cluster Size row (shapes-nodes.ts, field-sizes.ts) -----------------------------------------------
# A ring detection made (its name is its set and sizes, its detected sizes 5 to 6), a ring the config leaves
# the sizes out of (the kind's 5 to 7), and a molecule with no upper limit. Each folder's title follows its
# member counts.

SIZE_SCRIPT = """
const config = parseSceneConfig({ ...args[0], clusters: [
  { kind: "ring", atoms: ["C", "N"], min: 1.3, max: 1.6, name: "C,N 5–6-ring", min_size: 5, max_size: 6 },
  { kind: "ring", atoms: ["C"], min: 1.3, max: 1.6 },
  { kind: "molecule", atoms: ["Mg", "O"], min: 1.8, max: 2.4, min_size: 4, max_size: null },
] });
const detected = new Map([[ringDefaultKey("ring C,N 5–6-ring"), { sizes: [5, 6] }]]);
const automaticRings = new Set(["ring C,N 5–6-ring"]);
const edits = [];
let refused = null;
const apply = (edit) => {
  try {
    edits.push(edit());
    return true;
  } catch (error) {
    refused = error.message;
    return false;
  }
};
const nodesFor = (current) => shapesNodes({ coloring: noColoring(), tabs: null,
  config: current, names: ["Mg", "O", "C", "N"], distances: new Map(), apply, draft: null, onDraft: () => {},
  automatic: new Set(), automaticRings, detected, detect: () => ({ polyhedra: [], rings: [] }),
});
const folderOf = (current, title) => nodesFor(current).find((node) => node.title === title);
const sizesOf = (folder) => folder.children.find((control) => control.kind === "sizes");
const titlesOf = (current) => nodesFor(current).map((node) => node.title);
"""


def test_each_cluster_folder_has_a_size_row_with_the_config_or_the_kind_default() -> None:
    result = node_json(
        """
let result;
"""
        + SIZE_SCRIPT
        + """
const ring = sizesOf(folderOf(config, "C, N 5–6-ring"));
const plain = sizesOf(folderOf(config, "C 5–7-ring"));
const molecule = sizesOf(folderOf(config, "Mg, O 4+-molecule"));
result = {
  titles: titlesOf(config),
  ring: { value: ring.value, min: ring.min, step: ring.step, default: ring.default },
  plain: { value: plain.value, default: plain.default ?? null },
  molecule: { value: molecule.value, default: molecule.default ?? null },
  detectedChanged: isChangedFromDefault(ring),
  editedChanged: isChangedFromDefault({ ...ring, value: [6, 6] }),
};
""",
        _rocksalt(),
    )
    assert result["titles"] == ["Detect shapes", "Mg (O)", "C, N 5–6-ring", "C 5–7-ring", "Mg, O 4+-molecule"]
    # The ring detection made has its detected sizes as the default; a ring the config leaves out has the
    # kind's (5 to 7), and a molecule's upper limit is null, no limit.
    assert result["ring"] == {"value": [5, 6], "min": 3, "step": 1, "default": [5, 6]}
    assert result["plain"] == {"value": [5, 7], "default": None}
    assert result["molecule"] == {"value": [4, None], "default": None}
    assert result["detectedChanged"] is False
    assert result["editedChanged"] is True


def test_the_size_commit_edits_only_min_size_and_max_size_and_the_title_follows() -> None:
    result = node_json(
        """
let result;
"""
        + SIZE_SCRIPT
        + """
const sizes = sizesOf(folderOf(config, "C, N 5–6-ring"));
sizes.commit([6, 6]);
const [edited] = edits;
const withoutSizes = ({ min_size, max_size, ...rest }) => rest;
result = {
  sizes: [edited.clusters[0].min_size, edited.clusters[0].max_size],
  restSame: JSON.stringify(withoutSizes(edited.clusters[0])) === JSON.stringify(withoutSizes(config.clusters[0])),
  othersSame: JSON.stringify(edited.clusters.slice(1)) === JSON.stringify(config.clusters.slice(1)),
  stillAutomatic: automaticRings.has("ring C,N 5–6-ring"),
  titles: titlesOf(edited),
};
""",
        _rocksalt(),
    )
    assert result["sizes"] == [6, 6]
    assert result["restSame"] is True
    assert result["othersSame"] is True
    assert result["stillAutomatic"] is False  # an edit ends the rule's automatic status, as any other edit does
    assert result["titles"] == ["Detect shapes", "Mg (O)", "C, N 6-ring", "C 5–7-ring", "Mg, O 4+-molecule"]


def test_a_size_commit_that_inverts_the_sizes_is_refused_with_the_config_message() -> None:
    result = node_json(
        """
let result;
"""
        + SIZE_SCRIPT
        + """
const sizes = sizesOf(folderOf(config, "C 5–7-ring"));
sizes.commit([8, 7]);
const inverted = refused;
refused = null;
sizes.commit([5, null]);  // a ring has no no-limit size
const unlimited = refused;
result = { inverted, unlimited, edits: edits.length };
""",
        _rocksalt(),
    )
    assert result["inverted"] == "clusters.1.max_size: min_size must be <= max_size."
    assert "a ring's max_size is a number from 3 to 12" in result["unlimited"]
    assert result["edits"] == 0


def test_a_molecule_can_take_an_upper_limit_and_the_reset_returns_the_detected_sizes() -> None:
    result = node_json(
        """
let result;
"""
        + SIZE_SCRIPT
        + """
sizesOf(folderOf(config, "Mg, O 4+-molecule")).commit([4, 6]);
const limited = edits[0].clusters[2];
sizesOf(folderOf(config, "C, N 5–6-ring")).commit([6, 6]);
const changed = edits[1];
const edited = sizesOf(folderOf(changed, "C, N 6-ring"));
const defaultOfEdited = edited.default;  // what detection chose: the reset dot returns to it
edited.commit(defaultOfEdited);
result = {
  molecule: [limited.min_size, limited.max_size],
  titles: titlesOf(edits[0]),
  reset: [edits[2].clusters[0].min_size, edits[2].clusters[0].max_size],
  defaultOfEdited,
};
""",
        _rocksalt(),
    )
    assert result["molecule"] == [4, 6]
    assert result["titles"] == ["Detect shapes", "Mg (O)", "C, N 5–6-ring", "C 5–7-ring", "Mg, O 4–6-molecule"]
    assert result["defaultOfEdited"] == [5, 6]
    assert result["reset"] == [5, 6]


def test_motion_controls_write_hysteresis_as_a_fraction_and_debounce_in_frames() -> None:
    # The Motion section (motion-nodes.ts): Hysteresis is shown in percent and written as a fraction; Ignore blips is
    # written in frames. Each shows its schema default for its reset dot.
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const [, folder] = motionNodes(config, (edit) => edits.push(edit()));
const nodes = folder.children;
nodes[0].commit(7);
nodes[1].commit(0);
result = {
  folder: [folder.title, folder.expanded],
  labels: nodes.map((node) => node.label),
  units: nodes.map((node) => node.unit ?? null),
  values: nodes.map((node) => node.value),
  defaults: nodes.map((node) => node.default),
  hysteresis: edits[0].motion,
  debounce: edits[1].motion,
};
""",
        _rocksalt(),
    )
    assert result["folder"] == ["Bonds over time", True]
    assert result["labels"] == ["Hysteresis (%)", "Ignore blips"]
    assert result["units"] == [None, "frames"]
    assert result["values"] == [5, 3]
    assert result["defaults"] == [5, 3]
    assert result["hysteresis"] == {"hysteresis": 0.07, "debounce": 3}
    assert result["debounce"] == {"hysteresis": 0.05, "debounce": 0}


def test_the_loop_row_leads_the_motion_section_and_sets_the_end_mode_not_the_config() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const nodes = motionNodes(config, (edit) => edits.push(edit()));
const loop = nodes[0];
const before = { label: loop.label, kind: loop.kind, value: loop.value };
loop.commit(false);
result = { before, mode: playback.endMode.value, edits: edits.length, after: motionNodes(config, () => {})[0].value };
""",
        _rocksalt(),
    )
    assert result == {
        "before": {"label": "Loop", "kind": "checkbox", "value": True},
        "mode": "once",
        "edits": 0,
        "after": False,
    }


def test_the_first_untick_of_an_inherited_cell_writes_all_three() -> None:
    # A config that leaves cells.periodic out inherits its file's flags (here all three, the panel's resolved flags).
    # The first Periodic edit writes all three, so the file's pbc no longer decides the config's cell.
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const apply = (edit) => edits.push(edit());
cellNodes(config, [true, true, true], false, apply)[0].items[1].commit(false);
result = {
  edits: edits.length,
  periodic: edits[0].cell.periodic,
};
""",
        {},
    )
    assert result["edits"] == 1
    assert result["periodic"] == [True, False, True]


def test_the_element_picker_writes_only_the_labels_element() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const colors = { scheme: "vesta", table: {}, change: () => config, elementOf: (n) => n, countOf: () => 3 };
const nodes = atomsNodesOf(config, ["Mg", "O"], (edit) => edits.push(edit()), colors);
const picker = nodes[3].children[0];
picker.commit("S");
result = {
  summary: nodes[3].summary,
  options: [picker.options[0], picker.options[16]],
  element: edits[0].labels.elements.O,
  styles: Object.keys(edits[0].element_styles),
};
""",
        _rocksalt(),
    )
    assert result["summary"] == "O · 3"
    assert result["options"] == [{"text": "?", "value": "X"}, {"text": "S", "value": "S"}]
    assert result["element"] == "S"
    assert result["styles"] == []  # the scheme gives S its color and radius: nothing is written for it


WATER = {
    "labels": {"elements": {"OW": "O", "HW1": "H", "HW2": "H", "CA": "C"}},
    "element_styles": {"H": {"radius": 0.25, "color": [1, 1, 1, 1]}, "O": {"radius": 0.6, "color": [1, 0, 0, 1]}},
    "elements": {"HW1": {"color": [0.2, 0.4, 1, 1]}},
}
WATER_JS = """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const apply = (edit) => edits.push(edit());
const elements = { OW: "O", HW1: "H", HW2: "H", CA: "C" };
const table = { H: { color: [0.5, 0.5, 0.5, 1], radius: 0.4 }, O: { color: [0.5, 0.5, 0.5, 1], radius: 0.4 },
  C: { color: [0.5, 0.5, 0.5, 1], radius: 0.4 } };
const colors = { scheme: "vesta", table, change: () => config, elementOf: (n) => elements[n], countOf: () => 10 };
const labels = ["OW", "HW1", "HW2", "CA"];
"""


def test_atoms_have_elements_and_labels_tabs_when_an_element_has_two_labels() -> None:
    result = node_json(
        WATER_JS
        + """
const nodes = atomsNodesOf(config, labels, apply, colors, { tab: "labels" });
const single = atomsNodesOf(config, ["OW", "CA"], apply, colors);
const [tabs] = nodes;
result = {
  kinds: nodes.map((node) => node.kind),
  pages: tabs.pages.map((page) => ({
    title: page.title,
    first: page.children[0].label,
    second: page.children[1].title,
    titles: page.children.slice(2).map((n) => n.title ?? n.label),
  })),
  selected: tabs.selected,
  singleKinds: single.map((node) => node.kind),
};
""",
        WATER,
    )
    assert result["kinds"] == ["tabs"]
    assert [page["title"] for page in result["pages"]] == ["Elements", "Labels"]
    assert all(page["first"] == "Color scheme" for page in result["pages"])
    assert all(page["second"] == "Reset colors to scheme" for page in result["pages"])
    # The elements come in the order the labels are given (the section sorts them by element first).
    assert result["pages"][0]["titles"] == ["O", "H", "C"]
    assert result["pages"][1]["titles"] == ["OW", "HW1", "HW2", "CA"]
    assert result["selected"] == 1
    # Every label its own element: the list as before, after the scheme row and the reset button.
    assert result["singleKinds"] == ["list", "button", "folder", "folder"]


def test_an_element_folder_edits_element_styles_and_marks_a_field_a_label_overrides() -> None:
    result = node_json(
        WATER_JS
        + """
const [tabs] = atomsNodesOf(config, labels, apply, colors);
const h = tabs.pages[0].children.find((node) => node.title === "H");
const [color, radius] = h.children;
radius.commit(0.3);
color.commit({ r: 0, g: 1, b: 0, a: 1 });
h.visible.commit(false);
const o = tabs.pages[0].children.find((node) => node.title === "O");
result = {
  summary: h.summary,
  mixed: [color.mixed, radius.mixed],
  oMixed: o.children.map((c) => c.mixed),
  radius: edits[0].element_styles.H.radius,
  color: edits[1].element_styles.H.color,
  hwColor: edits[1].elements.HW1.color,
  hiddenLabels: Object.keys(edits[2].elements).filter((l) => edits[2].elements[l].visible === false),
  default: [color.default, radius.default],
};
""",
        WATER,
    )
    assert result["summary"] == "2 labels · 20"
    assert result["mixed"] == [True, False]  # HW1 sets its color, not its radius
    assert result["oMixed"] == [False, False]
    assert result["radius"] == pytest.approx(0.3)
    assert result["color"] == [0, 1, 0, 1]
    assert result["hwColor"] == [0.2, 0.4, 1, 1]  # the label's own style is left alone
    assert sorted(result["hiddenLabels"]) == ["HW1", "HW2"]
    assert result["default"] == [{"r": 0.5, "g": 0.5, "b": 0.5, "a": 1}, 0.4]


def test_a_label_takes_its_elements_style_and_a_filter_hides_folders_without_a_rebuild() -> None:
    result = node_json(
        WATER_JS
        + """
const shown = atomsNodesOf(config, labels, apply, colors, { tab: "labels" })[0].pages[1].children.slice(2);
const filtered = atomsNodesOf(config, labels, apply, colors, { tab: "labels", filter: "hw" });
const folders = filtered[0].pages[1].children.slice(2);
const hw2 = shown.find((n) => n.title === "HW2");
const hw1 = shown.find((n) => n.title === "HW1");
hw1.children[1].commit({ r: 1, g: 1, b: 1, a: 1 });
hw2.children[2].commit(0.25);
result = {
  hw2: [hw2.children[1].value, hw2.children[2].value],
  hw1: [hw1.children[1].value, hw1.children[2].value],
  hidden: folders.map((n) => [n.title, n.hidden]),
  sameKey: structureKey(atomsNodesOf(config, labels, apply, colors, { tab: "labels" })) === structureKey(filtered),
  hw1Reset: edits[0].elements.HW1 ?? null,
  hw2Reset: edits[1].elements.HW2 ?? null,
};
""",
        WATER,
    )
    assert result["hw2"] == [{"r": 1, "g": 1, "b": 1, "a": 1}, 0.25]
    assert result["hw1"] == [{"r": 0.2, "g": 0.4, "b": 1, "a": 1}, 0.25]
    assert result["hidden"] == [["OW", True], ["HW1", False], ["HW2", False], ["CA", True]]
    assert (
        result["sameKey"] is True
    )  # a filter hides folders, so the pane is not rebuilt (a focused field keeps its focus)
    # Setting a field to what the element gives is a reset: the label gives its own value back (an empty entry goes).
    assert result["hw1Reset"] is None
    assert result["hw2Reset"] is None


def test_bonds_have_an_elements_tab_and_a_labels_tab_and_an_exception_makes_the_element_rule_mixed() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig({
  bonds: [
    { a: "H", b: "O", match: "elements", min: 0.4, max: 1.2 },
    { a: "HW1", b: "OW", min: 0.4, max: 0.9 },
  ],
});
const labels = [
  { label: "OW", element: "O", count: 1 },
  { label: "HW1", element: "H", count: 1 },
  { label: "HW2", element: "H", count: 1 },
];
const tabs = ruleTabsOf(labels, new Map(), "elements", () => {});
const nodes = bondsNodes({ tabs, config, names: ["OW", "HW1", "HW2"], distances: new Map(), apply: () => {},
  draft: null, onDraft: () => {}, automatic: new Set(), detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [] });
const pageTitles = (page) => page.children.filter((node) => node.kind === "folder").map((node) => node.title);
const windowOf = (page, title) =>
  page.children.find((node) => node.title === title).children.find((node) => node.kind === "interval");
const [tabsNode] = nodes;
const [elements, labelsPage] = tabsNode.pages;
result = {
  top: nodes.map((node) => node.kind),
  titles: tabsNode.pages.map((page) => page.title),
  elements: pageTitles(elements),
  labels: pageTitles(labelsPage),
  elementWindowMixed: windowOf(elements, "H–O").mixed,
  labelWindowMixed: windowOf(labelsPage, "HW1–OW").mixed,
  flat: ruleTabsOf(
    [{ label: "Mg", element: "Mg", count: 1 }, { label: "O", element: "O", count: 1 }],
    new Map(), "labels", () => {},
  ),
};
""",
        {},
    )
    assert result["top"] == ["tabs"]
    assert result["titles"] == ["Elements", "Labels"]
    assert result["elements"] == ["Detect from radii", "H–O"]
    assert result["labels"] == ["Detect from radii", "HW1–OW"]
    assert result["elementWindowMixed"] is True
    assert result["labelWindowMixed"] is False
    assert result["flat"] is None


def test_the_atoms_header_counts_are_compact_and_its_title_is_exact() -> None:
    result = node_json(
        """
let result;
const counts = [1, 999, 4321, 9999, 10000, 19385, 99949, 99950, 100000, 119600, 999499, 999500, 1200000];
result = {
  counts: counts.map(compactCount),
  header: atomsHeaderText(19385, 86),
  singular: atomsHeaderText(1, 1),
  title: atomsHeaderTitle(19385, 86),
  singularTitle: atomsHeaderTitle(1, 1),
};
""",
        {},
    )
    assert result["counts"] == [
        "1",
        "999",
        "4,321",
        "9,999",
        "10k",
        "19.4k",
        "99.9k",
        "100k",
        "100k",
        "120k",
        "999k",
        "1M",
        "1.2M",
    ]
    assert result["header"] == "19.4k atoms · 86 labels"
    assert result["singular"] == "1 atom · 1 label"
    assert result["title"] == "19,385 atoms in 86 labels"
    assert result["singularTitle"] == "1 atom in 1 label"


def test_a_pick_of_a_bond_or_polyhedron_of_an_element_rule_names_the_elements_tab() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig({
  bonds: [{ a: "H", b: "O", match: "elements", min: 0.4, max: 1.2 }],
  polyhedra: [{ center: "Si", ligands: ["O"], match: "elements", min: 0, max: 2 }],
});
const ends = [{ label: "HW1", element: "H", ref: null }, { label: "OW", element: "O", ref: null }];
const pick = { kind: "polyhedron", name: "P", center: "SiA at (0, 0, 0)", centerElement: "Si",
  bonds: "", mean: "", delta: "" };
result = {
  bond: styleTargetOf({ kind: "bond", name: "b", length: "0.96", ends }, config),
  polyhedron: styleTargetOf(pick, config),
};
""",
        {},
    )
    assert result["bond"] == {"section": "bonds", "key": "bond:0", "tab": "elements"}
    assert result["polyhedron"]["tab"] == "elements"


# ---- the color model: the scheme rows, the follow rows and Reset colors to scheme (docs/ui.md "Colors") ----


def test_the_bonds_scheme_row_leads_the_section_and_a_change_writes_only_the_scheme_table() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig(args[0]);
const edits = [];
const nodes = bondsNodes({ tabs: null, config, names: ["Mg", "O"], distances: new Map(),
  apply: (edit) => edits.push(edit()), draft: null, onDraft: () => {}, automatic: new Set(), detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [] });
const [scheme] = nodes;
scheme.commit("gray");
result = {
  kind: scheme.kind, label: scheme.label, value: scheme.value, options: scheme.options,
  written: edits[0].scheme,
  rest: { ...edits[0], scheme: null, materials: null },
  before: { ...config, scheme: null, materials: null },
};
""",
        _rocksalt(),
    )
    assert result["kind"] == "list" and result["label"] == "Color scheme" and result["value"] == "atoms"
    assert result["options"] == [
        {"text": "By atoms", "value": "atoms"},
        {"text": "Gray", "value": "gray"},
        {"text": "White", "value": "white"},
    ]
    assert result["written"] == {"atoms": "auto", "bonds": "gray"}
    assert result["rest"] == result["before"]


def test_a_bond_rule_dot_is_split_in_its_two_atoms_colors_while_it_follows_them() -> None:
    result = node_json(
        """
let result;
const table = { Mg: { color: [0.2, 0.7, 0.3, 1], radius: 0.4 }, O: { color: [0.9, 0.1, 0.1, 1], radius: 0.6 } };
const dotOf = (patch, rule = {}) => {
  const config = parseSceneConfig({ bonds: [{ a: "Mg", b: "O", min: 1, max: 3, ...rule }], scheme: patch });
  const coloring = new Coloring(config, table, new Map([["Mg", "Mg"], ["O", "O"]]));
  const [, folder] = bondsRuleNodes({ coloring, tabs: null, config, names: ["Mg", "O"], distances: new Map(),
    apply: () => {}, draft: null, onDraft: () => {}, automatic: new Set(), detected: new Map(),
    detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [] });
  const { rgba, second } = folder.swatch;
  const flat = (c) => (c === undefined ? null : [c.r, c.g, c.b, c.a]);
  return { first: flat(rgba), second: flat(second) };
};
result = {
  atoms: dotOf({ atoms: "vesta", bonds: "atoms" }),
  gray: dotOf({ atoms: "vesta", bonds: "gray" }),
  own: dotOf({ atoms: "vesta", bonds: "atoms" }, { color: [1, 0, 1, 1] }),
};
""",
        {},
    )
    assert result["atoms"] == {"first": [0.2, 0.7, 0.3, 1], "second": [0.9, 0.1, 0.1, 1]}
    assert result["gray"]["second"] is None and result["gray"]["first"][:3] == [0.85, 0.85, 0.85]
    assert result["own"] == {"first": [1, 0, 1, 1], "second": None}


def test_two_rules_of_one_pair_have_distinct_titles_and_keys_the_newer_one_second() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig({
  bonds: [
    { a: "H", b: "O", min: 0.4, max: 1.12 },
    { a: "C", b: "C", min: 0.4, max: 1.8 },
    { a: "H", b: "O", min: 1.5, max: 2.2 },
  ],
});
const nodes = bondsRuleNodes({ tabs: null, config, names: ["H", "O", "C"], distances: new Map(), apply: () => {},
  draft: null, onDraft: () => {}, automatic: new Set(), detected: new Map(),
  detection: { tolerance: 0.15, metalPairs: false }, onDetection: () => {}, detect: () => [] });
const folders = nodes.filter((node) => node.kind === "folder" && node.foldKey !== undefined);
result = folders.map((node) => [node.title, node.foldKey]);
""",
        {},
    )
    # The pair C–C has one rule: its bare name. The two H–O rules: the windows, the older (config index 0) first.
    assert result == [
        ["C–C", "bond:1"],
        ["H–O 0.4–1.12 Å", "bond:0"],
        ["H–O 1.5–2.2 Å", "bond:2"],
    ]


def test_a_shape_color_follows_its_center_and_its_reset_removes_the_color() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig({ ...args[0], polyhedra: [{ ...args[0].polyhedra[0], color: undefined }] });
const edits = [];
const table = { Mg: { color: [0.2, 0.7, 0.3, 1], radius: 0.4 } };
const coloringOf = (cfg) => new Coloring(cfg, table, new Map([["Mg", "Mg"]]));
const folder = (cfg) => shapesNodes({ coloring: coloringOf(cfg), tabs: null, config: cfg,
  names: ["Mg", "O"], distances: new Map(), apply: (edit) => edits.push(edit()), draft: null, onDraft: () => {},
  automatic: new Set(), automaticRings: new Set(), detected: new Map(), detect: () => [] })[1];
const colorOf = (node) => node.children.find((control) => control.kind === "color");
const following = colorOf(folder(config));
following.commit({ r: 1, g: 0, b: 1, a: 1 });
const own = edits[0];
const owned = colorOf(folder(own));
owned.commit(owned.default);
result = {
  followingValue: following.value, followingDefault: following.default,
  own: own.polyhedra[0].color, ownValue: owned.value, ownDefault: owned.default,
  afterReset: edits[1].polyhedra[0].color,
};
""",
        _rocksalt(),
    )
    green = {"r": 0.2, "g": 0.7, "b": 0.3, "a": 1}
    assert result["followingValue"] == result["followingDefault"] == green  # follows the center's resolved color
    assert result["own"] == [1, 0, 1, 1] and result["ownValue"] == {"r": 1, "g": 0, "b": 1, "a": 1}
    assert result["ownDefault"] == green  # the reset dot returns to the center's color
    assert result["afterReset"] is None  # and removes the field


def test_reset_colors_to_scheme_is_one_edit_that_removes_every_color() -> None:
    result = node_json(
        """
let result;
const config = parseSceneConfig({ ...args[0], element_styles: { Mg: { color: [1, 0, 0, 1], radius: 0.7 } },
  polyhedra: [{ ...args[0].polyhedra[0], color: [0, 1, 0, 1] }] });
const edits = [];
const colors = { scheme: "vesta", table: {}, change: () => config, elementOf: (n) => n, countOf: () => 1 };
const nodes = atomsNodesOf(config, ["Mg", "O"], (edit) => edits.push(edit()), colors);
const reset = nodes[1];
reset.commit();
const [after] = edits;
result = {
  edits: edits.length,
  labelColors: Object.values(after.elements).map((entry) => entry.color),
  styles: after.element_styles,
  shapes: after.polyhedra.map((rule) => rule.color),
  bonds: after.bonds.map((rule) => rule.color),
  before: { bonds: config.bonds.map((rule) => rule.color) },
};
""",
        _rocksalt(),
    )
    assert result["edits"] == 1
    assert all(color is None for color in result["labelColors"])
    assert result["styles"] == {
        "Mg": {**dict.fromkeys(("visible", "representation", "material")), "radius": 0.7, "color": None}
    }
    assert result["shapes"] == [None]
    assert result["bonds"] == result["before"]["bonds"]  # bond colors are left alone
