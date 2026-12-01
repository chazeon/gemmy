// Writes the binary trajectory fixtures (web/test/fixtures/binary/) with chemfiles itself, from its node build in
// web/vendor/chemfiles/node/. Run it by hand when a fixture must change: `node scripts/make_binary_fixtures.mjs`. The tests
// read the committed files; they do not run this. Every file is a few hundred bytes.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, "..", "web", "test", "fixtures", "binary");
const chemfiles = await import(pathToFileURL(join(here, "..", "web", "vendor", "chemfiles", "node", "chemfiles.node.mjs")).href);
await chemfiles.ready();
mkdirSync(out, { recursive: true });

const SIX = [
  [1.0, 2.0, 3.0],
  [1.5, 2.2, 3.1],
  [2.0, 2.5, 3.5],
  [4.0, 5.0, 6.0],
  [6.5, 1.0, 2.0],
  // The last atom is outside the 10 Å cell along x: a reader must keep its fraction, not wrap it.
  [11.5, 9.5, 10.5],
];
const SIX_NAMES = ["O", "H", "H", "Na", "Cl", "Ar"];

// Frame k: the base positions moved by 0.1 * k along each axis.
function frameOf(positions, names, lengths, angles, k) {
  const frame = new chemfiles.Frame();
  for (let i = 0; i < names.length; i++) {
    frame.addAtom(new chemfiles.Atom(names[i]), positions[i].map((x) => x + 0.1 * k));
  }
  frame.setCell(new chemfiles.UnitCell(lengths, angles));
  return frame;
}

function write(name, positions, names, lengths, angles, frames) {
  for (const ext of ["dcd", "xtc"]) {
    const trajectory = new chemfiles.Trajectory(join(out, `${name}.${ext}`), "w");
    for (let k = 0; k < frames; k++) trajectory.write(frameOf(positions, names, lengths, angles, k));
    trajectory.close();
  }
}

write("orth", SIX, SIX_NAMES, [10, 11, 12], [90, 90, 90], 5);
write("tri", SIX, SIX_NAMES, [10, 11, 12], [80, 85, 95], 5);
const TWELVE = Array.from({ length: 12 }, (_, i) => [1.23456 + 0.37 * i, 2.0 + 0.11 * i, 3.5 - 0.05 * i]);
const TWELVE_NAMES = Array.from({ length: 12 }, (_, i) => ["O", "H", "C", "N"][i % 4]);
{
  const trajectory = new chemfiles.Trajectory(join(out, "twelve.xtc"), "w");
  for (let k = 0; k < 2; k++) trajectory.write(frameOf(TWELVE, TWELVE_NAMES, [10, 11, 12], [90, 90, 90], k));
  trajectory.close();
}

// A trajectory with no cell (an all-zero cell): the page makes a box around its atoms (reader contract R27).
{
  const trajectory = new chemfiles.Trajectory(join(out, "nocell.xtc"), "w");
  const frame = new chemfiles.Frame();
  for (let i = 0; i < SIX.length; i++) frame.addAtom(new chemfiles.Atom(SIX_NAMES[i]), SIX[i]);
  trajectory.write(frame);
  trajectory.close();
}

// A cut copy of each: the last frame cut short (dcd and xtc), and a cut inside the first frame (xtc).
function cut(from, to, bytes) {
  writeFileSync(join(out, to), readFileSync(join(out, from)).subarray(0, bytes));
}
cut("orth.dcd", "cut836.dcd", 836);
cut("orth.xtc", "cut600.xtc", 600);
cut("orth.xtc", "head60.xtc", 60);

// The topologies, as extended XYZ (a format the page reads): the six atoms, and the twelve.
function extxyz(names, positions, lengths) {
  const lattice = `Lattice="${lengths[0]} 0 0 0 ${lengths[1]} 0 0 0 ${lengths[2]}" Properties=species:S:1:pos:R:3`;
  const rows = names.map((name, i) => `${name} ${positions[i].join(" ")}`);
  return `${names.length}\n${lattice}\n${rows.join("\n")}\n`;
}
writeFileSync(join(out, "topo6.xyz"), extxyz(SIX_NAMES, SIX, [10, 11, 12]));
writeFileSync(join(out, "topo12.xyz"), extxyz(TWELVE_NAMES, TWELVE, [10, 11, 12]));

// The six atoms as a gzipped PDB topology, for an XTC dropped with `topo6.pdb.gz`.
{
  const pdb = join(out, "topo6.pdb");
  const trajectory = new chemfiles.Trajectory(pdb, "w");
  trajectory.write(frameOf(SIX, SIX_NAMES, [10, 11, 12], [90, 90, 90], 0));
  trajectory.close();
  writeFileSync(`${pdb}.gz`, gzipSync(readFileSync(pdb), { mtime: 0 }));
  rmSync(pdb);
}
console.log(`wrote ${out}`);
