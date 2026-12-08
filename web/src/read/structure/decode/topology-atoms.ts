// The atoms of a binary trajectory's frame 1 from the structure the page compiled for it. The frames carry no names, elements or
// residues, so the run's are the compile's: each atom's label, element and residue as the compile has them (the user's picks for
// a PDB's elements included), where a topology file's decoder would read its own.
import { type ResidueRecord } from "@/core/model/atoms";
import { elementOfLabel } from "@/core/model/elements";
import { type DecodedRun } from "../read-types";
import { type Structure } from "../structure";

// The run with the structure's atoms in it. A label whose own element is not the atom's (a PDB's alpha carbon "CA" names
// calcium by the label rule) is replaced by the atom's element, which the table then reads as it should.
export function withAtomsOf(run: DecodedRun, structure: Structure): DecodedRun {
  const names = structure.atoms.map((atom) =>
    elementOfLabel(atom.styleKey) === atom.element ? atom.styleKey : atom.element,
  );
  const elements = structure.atoms.map((atom) => atom.element);
  const record = new Map<number, number>();
  const residues: ResidueRecord[] = [];
  const residueOf = new Int32Array(structure.atoms.length).fill(-1);
  structure.atoms.forEach((atom, k) => {
    if (atom.residue === undefined) return;
    let index = record.get(atom.residue);
    if (index === undefined) {
      index = residues.length;
      record.set(atom.residue, index);
      residues.push({ name: "", firstAtom: atom.residue });
    }
    residueOf[k] = index;
  });
  return {
    header: { ...run.header, fields: { ...run.header.fields, names: true, elements: true } },
    frames: { ...run.frames, names, elements, residues, residueOf },
  };
}
