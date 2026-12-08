"""The two-process regression for the node chemfiles reader (web/src/read/binary/chemfiles.ts): two GRO files of one
name read at once, each in its own node process, keep their own atoms. The race is between processes (the node
build's MemoryReader used to share a temp file by name), so it cannot run in one Vitest process; the other PDB and
GRO tests are web/test/scene/chemfiles.test.ts. Skipped without node or web/node_modules."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from ts_bundle import available, ts_entry

bundle = ts_entry("binary")

pytestmark = pytest.mark.skipif(not available(), reason="node or web/node_modules is missing (cd web && npm ci)")

WEB = Path(__file__).resolve().parents[2] / "web"
NODE_CHEMFILES = (WEB / "vendor" / "chemfiles" / "node" / "chemfiles.node.mjs").as_uri()


def _gro_with_names(names: list[str]) -> str:
    """A GRO of one residue whose atoms are named `names`, one per line (the fixed columns of the GRO format)."""
    rows = [f"{1:5d}{'MOL':<5}{name:<5}{i + 1:5d}{i * 0.1:8.3f}{0.0:8.3f}{0.0:8.3f}" for i, name in enumerate(names)]
    return f"synthetic\n{len(names):5d}\n" + "\n".join(rows) + "\n   3.00000   3.00000   3.00000\n"


def _gro_labels_read_in_a_process(names: list[str], rounds: int) -> list[list[str]]:
    """The atom names of `rounds` reads of a GRO named structure.gro, in one node process."""
    raw = base64.b64encode(_gro_with_names(names).encode()).decode("ascii")
    jobs = [{"fn": "readChemFromBase64", "args": [NODE_CHEMFILES, raw, {"fileName": "structure.gro"}]}] * rounds
    results = bundle.run(jobs)
    failed = [result["error"] for result in results if "ok" not in result]
    assert not failed, failed[:1]
    return [[atom["styleKey"] for atom in result["ok"]["structure"]["atoms"]] for result in results]


def test_two_gro_files_with_the_same_name_read_at_once_each_keep_their_own_atoms() -> None:
    """The node build's MemoryReader writes its bytes to a file on disk, named by the name it is given, under
    os.tmpdir(). Two processes reading two GROs of one name at once would then read each other's file. Each side
    reads many times, so the two processes overlap for most of their reads."""
    first = [f"A{i}" for i in range(1, 5)]
    second = [f"B{i}" for i in range(1, 8)]
    rounds = 40
    _gro_labels_read_in_a_process(first, 1)  # the bundle is built here, before two runs start at once
    with ThreadPoolExecutor(max_workers=2) as pool:
        first_reads = pool.submit(_gro_labels_read_in_a_process, first, rounds)
        second_reads = pool.submit(_gro_labels_read_in_a_process, second, rounds)
        got_first, got_second = first_reads.result(), second_reads.result()
    assert got_first == [first] * rounds
    assert got_second == [second] * rounds
