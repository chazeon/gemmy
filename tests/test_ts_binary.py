"""A binary trajectory (DCD, XTC) read through the real read job, in node (web/src/binary, trajectory/binary-source.ts).

The fixtures in web/test/fixtures/binary/ are made by scripts/make_binary_fixtures.mjs from chemfiles' own
writer. The frames are checked against the positions the generator wrote: a frame k moves every atom by
0.1 * k along each axis, and the cell is 10 x 11 x 12 Å (orthorhombic) or the triclinic one. An xtc is exact
for six atoms; with twelve its positions are quantized to 0.01 Å, which the test allows for. Skipped without
node or web/node_modules."""

from __future__ import annotations

import base64
import gzip
from functools import cache
from pathlib import Path

import pytest

from ts_bundle import available, run

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

WEB = Path(__file__).resolve().parents[1] / "web"
FIXTURES = WEB / "test" / "fixtures" / "binary"
NODE_CHEMFILES = (WEB / "vendor" / "chemfiles" / "node" / "chemfiles.node.mjs").as_uri()
BIG_BATCH = 1 << 22
ONE_FRAME_BATCH = 1


@cache
def fixture(name: str) -> str:
    return base64.b64encode((FIXTURES / name).read_bytes()).decode("ascii")


@cache
def topology(name: str) -> str:
    return (FIXTURES / name).read_text(encoding="utf-8")


def read(trajectory: str, format: str, topo: str, batch: int = BIG_BATCH) -> dict:
    [result] = run(
        [
            {
                "fn": "binaryRead",
                "args": [NODE_CHEMFILES, fixture(trajectory), format, trajectory, topology(topo), topo, batch],
            }
        ]
    )
    assert "ok" in result, result
    return result["ok"]


def first(trajectory: str, format: str, topo: str) -> dict:
    [result] = run(
        [{"fn": "binaryFirst", "args": [NODE_CHEMFILES, fixture(trajectory), format, trajectory, topology(topo), topo]}]
    )
    assert "ok" in result, result
    return result["ok"]


def cartesian(fractional: list[float], lattice: list[list[float]]) -> list[float]:
    """The Cartesian point of one atom: its fractional coordinates times the lattice rows."""
    return [sum(fractional[axis] * lattice[axis][dim] for axis in range(3)) for dim in range(3)]


def atom_zero(frame: dict) -> list[float]:
    return cartesian(frame["fractional"][:3], frame["lattice"])


def test_an_orthorhombic_dcd_gives_each_frame_with_its_cell_and_no_wrap() -> None:
    result = read("orth.dcd", "DCD", "topo6.xyz")
    # The count is known when the file is opened, so the index comes before the frames, and done is last.
    assert result["kinds"][0] == "index" and result["kinds"][-1] == "done"
    assert result["count"] == 5 and len(result["frames"]) == 5
    assert result["note"] is None and result["error"] is None
    for k, frame in enumerate(result["frames"]):
        flat = [value for row in frame["lattice"] for value in row]
        assert flat == pytest.approx([10, 0, 0, 0, 11, 0, 0, 0, 12], abs=1e-9)
        x, y, z = atom_zero(frame)
        assert abs(x - (1.0 + 0.1 * k)) < 1e-5 and abs(y - (2.0 + 0.1 * k)) < 1e-5 and abs(z - (3.0 + 0.1 * k)) < 1e-5
    # The sixth atom starts at x = 11.5, outside the 10 Å cell: its fraction is kept, not wrapped.
    sixth = result["frames"][0]["fractional"][15]
    assert abs(sixth - 1.15) < 1e-5


def test_an_xtc_of_six_atoms_is_exact_and_triclinic_cells_reconstruct_the_positions() -> None:
    result = read("tri.xtc", "XTC", "topo6.xyz")
    assert result["count"] == 5
    for k, frame in enumerate(result["frames"]):
        x, y, z = atom_zero(frame)
        assert abs(x - (1.0 + 0.1 * k)) < 1e-5 and abs(y - (2.0 + 0.1 * k)) < 1e-5 and abs(z - (3.0 + 0.1 * k)) < 1e-5
    # The triclinic cell's second row has an x component: the lattice is kept as chemfiles gives it (a along x).
    assert result["frames"][0]["lattice"][0] == pytest.approx([10, 0, 0], abs=1e-6)
    assert result["frames"][0]["lattice"][1][0] != 0


def test_an_xtc_of_twelve_atoms_is_quantized_to_hundredths_of_an_angstrom() -> None:
    result = read("twelve.xtc", "XTC", "topo12.xyz")
    assert result["count"] == 2
    frame = result["frames"][0]
    x, y, z = atom_zero(frame)
    assert abs(x - 1.23456) < 0.006 and abs(y - 2.0) < 0.006 and abs(z - 3.5) < 0.006


def test_a_cut_last_dcd_frame_is_dropped_and_named_by_the_warning() -> None:
    result = read("cut836.dcd", "DCD", "topo6.xyz")
    assert result["count"] == 4 and len(result["frames"]) == 4
    assert result["note"] is not None and "4 frames kept" in result["note"]


def test_a_cut_last_xtc_frame_is_dropped_without_a_note() -> None:
    result = read("cut600.xtc", "XTC", "topo6.xyz")
    assert result["count"] == 4 and len(result["frames"]) == 4
    assert result["note"] is None


def test_a_file_cut_inside_its_first_frame_has_no_complete_frame() -> None:
    result = first("head60.xtc", "XTC", "topo6.xyz")
    assert "has no complete frame" in result["error"], result


def test_a_topology_with_another_atom_count_is_named_with_both_counts() -> None:
    result = first("orth.xtc", "XTC", "topo12.xyz")
    assert result == {"error": "orth.xtc has 6 atoms, but its topology has 12"}, result


def test_one_frame_per_batch_gives_the_same_frames_as_one_batch() -> None:
    whole = read("orth.dcd", "DCD", "topo6.xyz")
    split = read("orth.dcd", "DCD", "topo6.xyz", ONE_FRAME_BATCH)
    assert split["frames"] == whole["frames"]
    assert split["kinds"].count("frames") == 5


def test_batches_start_small_grow_evenly_and_stop_at_the_full_size() -> None:
    [result] = run([{"fn": "batchPlan", "args": [1600, 18]}])
    assert result["ok"] == [*range(100, 1601, 100), 1600, 1600], result


def test_the_first_batch_of_a_read_holds_fewer_frames_than_the_later_ones() -> None:
    # orth.dcd has five frames of 175 bytes each: a full batch of 1400 bytes ramps from 87 bytes by 87, so the batches
    # are cut at 1, 1, 2 and 1 frames (the first lands before the rest are parsed); every frame is still read once,
    # in order.
    result = read("orth.dcd", "DCD", "topo6.xyz", 1400)
    assert result["perMessage"] == [1, 1, 2, 1], result["perMessage"]
    assert result["frames"] == read("orth.dcd", "DCD", "topo6.xyz")["frames"]


def test_the_magic_of_each_format_is_its_first_bytes() -> None:
    def head(data: bytes) -> str | None:
        [result] = run([{"fn": "formatNameOf", "args": [base64.b64encode(data).decode("ascii")]}])
        return result["ok"]

    assert head(bytes([84, 0, 0, 0]) + b"CORD" + bytes(4)) == "DCD"
    # A big-endian DCD: the record marker is 84 as a big-endian int32, then the same "CORD".
    assert head(bytes([0, 0, 0, 84]) + b"CORD" + bytes(4)) == "DCD"
    assert head(bytes([0, 0, 7, 203]) + bytes(4)) == "XTC"
    assert head(bytes([0, 0, 7, 201]) + bytes(4)) == "TRR"
    assert head(b"CORD" + bytes(8)) is None


def test_a_trajectory_with_no_cell_gets_a_box_around_its_atoms() -> None:
    assert first("nocell.xtc", "XTC", "topo6.xyz") == {"atoms": 6}
    frame = read("nocell.xtc", "XTC", "topo6.xyz")["frames"][0]
    # The six atoms span 1.0 to 2.5 Å in x at most (SIX in make_binary_fixtures.mjs): each side is its extent + 4 Å.
    lattice = frame["lattice"]
    assert all(lattice[i][j] == 0 for i in range(3) for j in range(3) if i != j)
    assert all(lattice[i][i] >= 4.0 for i in range(3))
    assert all(0.0 < f < 1.0 for f in frame["fractional"])


def test_a_dropped_binary_trajectory_pairs_with_its_one_other_structure_file() -> None:
    [result] = run([{"fn": "dropSources", "args": [["orth.dcd", "POSCAR", "run.toml"]]}])
    assert result["ok"] == [{"file": "orth.dcd", "sidecars": ["POSCAR", "run.toml"]}], result
    # Two other structure files: neither pairs, so the trajectory asks for its topology.
    [result] = run([{"fn": "dropSources", "args": [["orth.xtc", "a.xyz", "b.xyz"]]}])
    assert [source["file"] for source in result["ok"]] == ["orth.xtc", "a.xyz", "b.xyz"], result
    assert result["ok"][0]["sidecars"] == [], result


def chem_trajectory(name: str, batch: int = BIG_BATCH) -> dict:
    """A PDB or GRO read as the page reads it: its frame count and, when it has several frames, its read."""
    format = name.rsplit(".", 1)[1].upper()
    [result] = run([{"fn": "chemTrajectoryRead", "args": [NODE_CHEMFILES, fixture(name), format, name, batch]}])
    assert "ok" in result, result
    return result["ok"]


@pytest.mark.parametrize("name", ["multi.gro", "multi.pdb"])
def test_a_multi_frame_gro_or_pdb_plays_its_own_frames(name: str) -> None:
    result = chem_trajectory(name)
    assert result["frames"] == 3
    read = result["read"]
    assert read["count"] == 3 and read["error"] is None and len(read["frames"]) == 3
    for k, frame in enumerate(read["frames"]):
        x, y, z = atom_zero(frame)
        # Atom 1 moves 0.5 Å per frame along x (a GRO's nanometers are read as Å).
        assert abs(x - (1.0 + 0.5 * k)) < 1e-4 and abs(y - 1.0) < 1e-4 and abs(z - 1.0) < 1e-4


def test_one_frame_per_batch_gives_a_gro_trajectory_the_same_frames() -> None:
    whole = chem_trajectory("multi.gro")["read"]
    split = chem_trajectory("multi.gro", ONE_FRAME_BATCH)["read"]
    assert split["frames"] == whole["frames"]


def test_a_single_frame_gro_is_a_structure() -> None:
    assert chem_trajectory("single.gro") == {"frames": 1, "read": None}


def test_a_gro_whose_atom_count_changes_names_the_frame() -> None:
    read = chem_trajectory("changing.gro")["read"]
    assert read["error"] == "changing.gro: frame 3 has 3 atoms, but frame 1 has 4", read


def test_a_tpr_is_told_by_its_first_bytes() -> None:
    def is_tpr(data: bytes) -> bool:
        [result] = run([{"fn": "isTpr", "args": [list(data)]}])
        return result["ok"]

    assert is_tpr(bytes([0, 0, 0, 15, 0, 0, 0, 14]) + b"VERSION 2020.6")
    assert not is_tpr(bytes([0, 0, 7, 203]) + bytes(12))


def test_frame_one_of_a_large_xtc_survives_the_topology_being_parsed() -> None:
    # Audit A4.4: frame 1's positions are a view into the reader's memory, which parsing a 50,000-atom GRO grows. The
    # positions must be copied out before that, so they reach the page whole.
    atoms = 50_000
    [result] = run([{"fn": "bigFirstFrame", "args": [NODE_CHEMFILES, atoms]}])
    assert "ok" in result, result
    assert result["ok"]["coordinates"] == 3 * atoms
    assert result["ok"]["elements"] == atoms
    last = atoms - 1
    assert result["ok"]["lastX"] == pytest.approx((last % 1000) / 100, abs=0.01)
    assert result["ok"]["lastY"] == pytest.approx((last // 1000) / 100, abs=0.01)


def pdb_topology_atoms(pdb: bytes, strip: bool) -> int:
    [result] = run(
        [
            {
                "fn": "pdbTopologyAtoms",
                "args": [NODE_CHEMFILES, fixture("orth.xtc"), base64.b64encode(pdb).decode("ascii"), strip],
            }
        ]
    )
    assert "ok" in result, result
    return result["ok"]


def test_a_pdb_topology_with_a_byte_order_mark_has_every_atom() -> None:
    # The page hands a plain topology to the worker as bytes; chemfiles skips the first ATOM record after a BOM.
    lines = gzip.decompress((FIXTURES / "topo6.pdb.gz").read_bytes()).splitlines(keepends=True)
    plain = b"".join(line for line in lines if line.startswith(b"HETATM"))  # the first line is an atom record
    with_bom = b"\xef\xbb\xbf" + plain
    assert pdb_topology_atoms(plain, strip=False) == 6
    assert pdb_topology_atoms(with_bom, strip=False) == 5  # what chemfiles gives the bytes as they are
    assert pdb_topology_atoms(with_bom, strip=True) == 6
