from __future__ import annotations

import importlib.util
import json
import tempfile
import unittest
import warnings
from pathlib import Path

from golden import FIXTURES, dumps, updating

DEPS_AVAILABLE = all(importlib.util.find_spec(m) is not None for m in ("ase", "scipy", "numpy"))


def _rekeyed(document: dict) -> dict:
    """A document's records named by their points' refs (the in-cell atom and image each point stands for), not by
    their keys (contract R38.7). A wrapped copy keys differently under another wrapping, so records match by ref."""
    ref_of = {point["key"]: point["ref"] for point in document["points"]}
    topologies = {topo["key"]: topo for topo in document["topologies"]}

    def shape(owner: dict) -> list:
        topo = topologies[owner["topology"]]
        refs = [ref_of[key] for key in topo["points"]]
        faces = sorted(sorted(refs[i] for i in face) for face in topo["faces"])
        return [owner["material"], sorted(refs), faces]

    def rows(records: list) -> list:
        return sorted(records, key=repr)

    return {
        "points": rows([[p["ref"], p["element"], [round(x, 9) for x in p["position"]]] for p in document["points"]]),
        "atoms": rows([[ref_of[a["point"]], a["radius"], a["material"]] for a in document["atoms"]]),
        "bonds": rows(
            [
                [[ref_of[k] for k in b["points"]], b["radius"], b["line_style"], b.get("materials", b.get("material"))]
                for b in document["bonds"]
            ]
        ),
        "polyhedra": rows(
            [
                [p["name"], ref_of[p["center"]], sorted(ref_of[k] for k in p["ligands"]), shape(p)]
                for p in document["polyhedra"]
            ]
        ),
        "clusters": rows(
            [[ref_of[c["centroid"]], sorted(ref_of[k] for k in c["members"]), shape(c)] for c in document["clusters"]]
        ),
        "arrows": rows(
            [[ref_of[a["point"]], a["vector"], a["anchor"], a["radius"], a["material"]] for a in document["arrows"]]
        ),
        "materials": document["materials"],
    }


@unittest.skipUnless(DEPS_AVAILABLE, "ASE, SciPy and NumPy are required for golden tests.")
class TestGoldenScenes(unittest.TestCase):
    def _check(self, name: str, poscar: str = "POSCAR"):
        from gemmy.compile.pipeline import compile_scene_from_files
        from gemmy.model.scene_file import scene_to_dict

        directory = FIXTURES / name
        scene = compile_scene_from_files(directory / "config.json", structure=directory / poscar)
        actual = dumps(scene_to_dict(scene))
        golden = directory / "scene.golden.json"
        if updating():
            golden.write_text(actual, encoding="utf-8")
        self.assertEqual(actual, golden.read_text(encoding="utf-8"))
        return scene

    def test_far_atom_keeps_the_files_atom_indices(self) -> None:
        self._check("far-atoms")

    def test_rocksalt_octahedra_and_displacements(self) -> None:
        self._check("rocksalt")

    def test_hydroxide_oh_completion(self) -> None:
        self._check("hydroxide")

    def test_box_duplicates_boundary_atoms(self) -> None:
        self._check("box")
        from gemmy.compile.pipeline import compile_scene_from_files

        directory = FIXTURES / "box"
        scene = compile_scene_from_files(directory / "config.json", structure=directory / "POSCAR")
        counts: dict[str, int] = {}
        for point in scene.points:
            counts[point.element] = counts.get(point.element, 0) + 1
        self.assertEqual(counts, {"C": 8, "N": 4, "O": 2, "H": 1})  # corner, edge, face, interior

    def test_corner_center_polyhedra_and_hidden_center(self) -> None:
        from gemmy.compile.pipeline import compile_scene_from_files

        self._check("corner_poly")
        directory = FIXTURES / "corner_poly"
        scene = compile_scene_from_files(directory / "config.json", structure=directory / "POSCAR")
        elements = {point.key: point.element for point in scene.points}
        self.assertEqual(len(scene.polyhedra), 8)  # 8 corner copies of Al
        self.assertFalse([a for a in scene.atoms if elements[a.point] == "Al"])  # hidden, still defines them

    def test_labels_style_and_bonds_by_label(self) -> None:
        self._check("labels")

    def test_select_shell_isolates_one_octahedron(self) -> None:
        from gemmy.compile.pipeline import compile_scene_from_files

        self._check("select_shell")
        directory = FIXTURES / "select_shell"
        scene = compile_scene_from_files(directory / "config.json", structure=directory / "POSCAR")
        self.assertEqual(len(scene.polyhedra), 1)
        self.assertEqual(len(scene.atoms), 7)  # Mg + 6 O
        self.assertEqual(len(scene.bonds), 6)

    def test_wrap_golden(self) -> None:
        self._check("wrap")

    def test_wrap_records_match_by_their_refs(self) -> None:
        """The wrap check (R37.7): the alternate POSCAR keys its wrapped copies differently (0@-1,0,0 for
        0@0,0,0), so the two documents match only after each record is rekeyed through its points' refs. The golden
        keeps the canonical keys."""
        from gemmy.compile.assemble_frame import compile_structure
        from gemmy.compile.pipeline import load_labels, load_vectors
        from gemmy.config import load_scene_config
        from gemmy.readers import load_structure

        directory = FIXTURES / "wrap"
        config = load_scene_config(directory / "config.json")
        documents = []
        for name in ("POSCAR", "POSCAR.alt"):
            structure = load_structure(directory / name, config.types)
            labels, vectors = load_labels(config, structure, directory), load_vectors(config, directory)
            documents.append(compile_structure(structure, config, labels, vectors))
        canonical, alt = documents
        self.assertNotEqual({p["key"] for p in canonical["points"]}, {p["key"] for p in alt["points"]})
        self.assertEqual(_rekeyed(canonical), _rekeyed(alt))

    def test_flat_polyhedra_and_collinear_warning(self) -> None:
        """Square-planar CuO4 and a flat C6 ring are drawn as polygons, from both sides. The Ne with two F is on a
        line: no polygon, and a warning naming it."""
        with self.assertWarnsRegex(UserWarning, "polyhedron NeF2 skipped for center Ne"):
            scene = self._check("flat_poly")
        self.assertEqual(sorted(p.name for p in scene.polyhedra), ["C6ring", "CuO4"])
        faces = {topo.key: topo.faces for topo in scene.topologies}
        ring = next(p for p in scene.polyhedra if p.name == "C6ring")
        self.assertEqual(len(faces[ring.topology]), 8)  # 4 triangles of the hexagon, each drawn from both sides

    def test_compile_is_deterministic(self) -> None:
        from gemmy.compile.pipeline import compile_scene_from_files
        from gemmy.model.scene_file import scene_to_dict

        directory = FIXTURES / "rocksalt"
        runs = [
            dumps(scene_to_dict(compile_scene_from_files(directory / "config.json", structure=directory / "POSCAR")))
            for _ in range(2)
        ]
        self.assertEqual(runs[0], runs[1])

    def test_benzene_ring_cluster(self) -> None:
        """An isolated benzene: one ring cluster of 6 carbons, drawn as a fan from its centroid (a computed point, no
        atom), with the C-C and C-H bonds."""
        from gemmy.compile.pipeline import compile_scene_from_files

        self._check("benzene")
        directory = FIXTURES / "benzene"
        scene = compile_scene_from_files(directory / "config.json", structure=directory / "POSCAR")
        self.assertEqual(scene.polyhedra, [])  # a ring is a cluster, in its own collection
        (ring,) = scene.clusters
        topology = next(t for t in scene.topologies if t.key == ring.topology)
        self.assertEqual(len(topology.points), 7)  # 6 carbons, then the centroid (the fan's index 6)
        centroid = next(p for p in scene.points if p.key == ring.centroid)
        self.assertEqual(centroid.ref, "")  # a computed point has no atom to name
        self.assertEqual(centroid.element, "")
        self.assertNotIn(centroid.key, [a.point for a in scene.atoms])

    def test_naphthalene_two_ring_clusters(self) -> None:
        """Naphthalene: its two hexagons, never the ten-membered ring."""
        from gemmy.compile.pipeline import compile_scene_from_files

        self._check("naphthalene")
        directory = FIXTURES / "naphthalene"
        scene = compile_scene_from_files(directory / "config.json", structure=directory / "POSCAR")
        self.assertEqual(len(scene.clusters), 2)
        topologies = {t.key: t for t in scene.topologies}
        self.assertEqual([len(topologies[c.topology].points) for c in scene.clusters], [7, 7])

    def test_flat_ring_rule_leaves_the_chair_with_no_cluster(self) -> None:
        scene = self._check("chair-cyclohexane")
        self.assertEqual(scene.clusters, [])

    def _benzene_with_center_he(self) -> tuple[str, dict]:
        """The benzene POSCAR with one He at the ring's center (fractional 0.5, 0.5, 0.5) and its config, as text."""
        lines = (FIXTURES / "benzene" / "POSCAR").read_text(encoding="utf-8").splitlines()
        lines[5] = "C H He"  # the species line
        lines[6] = "6 6 1"  # the counts
        lines.append("0.5 0.5 0.5")
        raw = json.loads((FIXTURES / "benzene" / "config.json").read_text(encoding="utf-8"))
        return "\n".join(lines) + "\n", raw

    def _compile_text(self, poscar: str, raw: dict):
        """Python compile of the text, with the UserWarning messages it raised."""
        from gemmy.compile.pipeline import compile_scene_from_files

        with tempfile.TemporaryDirectory() as folder:
            Path(folder, "POSCAR").write_text(poscar, encoding="utf-8")
            Path(folder, "config.json").write_text(json.dumps(raw), encoding="utf-8")
            with warnings.catch_warnings(record=True) as caught:
                warnings.simplefilter("always")
                scene = compile_scene_from_files(Path(folder, "config.json"), structure=Path(folder, "POSCAR"))
        return scene, [str(w.message) for w in caught if issubclass(w.category, UserWarning)]

    def test_cluster_on_polyhedron_ligands_draws_both_on_both_sides(self) -> None:
        """Benzene's ring and a He-centered polyhedron over the same six C: the rules are additive, so both draw (the
        ring's seven points and the polyhedron's six), without a warning, in both compilers."""
        from ts_bundle import available, ts_entry

        if not available():
            self.skipTest("node or web/node_modules is missing (cd web && npm ci)")
        poscar, raw = self._benzene_with_center_he()
        raw["polyhedra"] = [{"center": "He", "ligands": ["C"], "min": 1.3, "max": 1.5}]
        scene, python_messages = self._compile_text(poscar, raw)
        self.assertEqual(python_messages, [])
        topologies = {t.key: t for t in scene.topologies}
        owners = [*scene.polyhedra, *scene.clusters]
        self.assertEqual(sorted(len(topologies[o.topology].points) for o in owners), [6, 7])

        (result,) = ts_entry("engine").run(
            [{"fn": "compileFixture", "args": ["POSCAR", poscar, "config.json", json.dumps(raw), {}]}]
        )
        self.assertIn("ok", result, result.get("error"))
        self.assertEqual(result["ok"]["warnings"], python_messages)
        ts = result["ok"]["scene"]
        ts_topologies = {t["key"]: t for t in ts["topologies"]}
        ts_owners = [*ts["polyhedra"], *ts["clusters"]]
        self.assertEqual(sorted(len(ts_topologies[o["topology"]]["points"]) for o in ts_owners), [6, 7])

    def test_highlighted_center_keeps_a_ring_cluster_solid(self) -> None:
        """With highlight.shell_of, a cluster is solid when one of its members is a highlighted center (a ring atom),
        and a ghost when none is (an H, which is in no ring). Both: the same scene but for the highlight."""
        from gemmy.compile.pipeline import compile_scene_from_files

        directory = FIXTURES / "benzene"
        raw = json.loads((directory / "config.json").read_text(encoding="utf-8"))

        def ring_color(highlight: dict | None) -> list[float]:
            config = dict(raw, highlight=highlight) if highlight is not None else raw
            with tempfile.TemporaryDirectory() as folder:
                Path(folder, "config.json").write_text(json.dumps(config), encoding="utf-8")
                scene = compile_scene_from_files(Path(folder, "config.json"), structure=directory / "POSCAR")
            (ring,) = scene.clusters
            return scene.materials[ring.material].base_color

        plain = ring_color(None)
        self.assertEqual(ring_color({"shell_of": 0}), plain)  # atom 0 is a ring carbon: solid
        self.assertNotEqual(ring_color({"shell_of": 6}), plain)  # atom 6 is an H: the ring is a ghost

        from ts_bundle import available, ts_entry

        if not available():
            return
        poscar = (directory / "POSCAR").read_text(encoding="utf-8")
        jobs = [
            {
                "fn": "compileFixture",
                "args": ["POSCAR", poscar, "config.json", json.dumps(dict(raw, highlight=highlight)), {}],
            }
            for highlight in ({"shell_of": 0}, {"shell_of": 6})
        ]
        solid, ghost = ts_entry("engine").run(jobs)
        for result in (solid, ghost):
            self.assertIn("ok", result, result.get("error"))

        def ring_base(result):
            scene = result["ok"]["scene"]
            return scene["materials"][scene["clusters"][0]["material"]]["base_color"]

        for got, want in zip(ring_base(solid), plain, strict=True):
            self.assertAlmostEqual(got, want, places=9)  # TypeScript: solid, as Python
        self.assertNotAlmostEqual(ring_base(ghost)[3], plain[3])  # TypeScript: a ghost, as Python


if __name__ == "__main__":
    unittest.main()
