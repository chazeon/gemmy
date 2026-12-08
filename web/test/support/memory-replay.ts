import { packNativeFrames, type RunReplay } from "@/build/trajectory/read-replay";
import { type Frame } from "@/core/model/frames";
import { type Structure } from "@/read/structure/structure";

// Synthetic runs start with fully normalized frames, so their replay reads the fixture directly.
export function memoryReplay(frames: readonly Frame[], structure: Structure): RunReplay {
  const { atoms, pbc } = structure;
  const atomIndices = Int32Array.from(atoms, (_, atom) => atom);
  return {
    estimate: frames.length,
    gzip: false,
    prioritize() {},
    withResident: () => undefined,
    *chunks(range) {
      yield range;
    },
    async withFrames({ from, to }, signal, consume) {
      signal?.throwIfAborted();
      return consume(frames.slice(from, to));
    },
    reader: {
      decode: { format: "extxyz", name: "synthetic.xyz", typeChoice: null, topology: null, coordinates: null },
      context: {
        atoms: {
          count: atoms.length,
          sourceId: null,
          label: atoms.map((atom) => atom.styleKey),
          element: atoms.map((atom) => atom.element),
          residue: null,
          residues: [],
          type: null,
        },
        ids: null,
        names: null,
        cellKind: "file",
        madeUpBox: null,
        periodic: pbc,
        convention: "unwrapped",
        forest: {
          order: atomIndices,
          molecule: atomIndices,
          parent: atomIndices.map(() => -1),
          size: atomIndices.map(() => 1),
        },
      },
    },
    drawingImages: () => undefined,
    normalized: (first, last) => packNativeFrames(frames.slice(first, last)),
    indexed: async (first, last) => packNativeFrames(frames.slice(first, last)),
    async *batches(first, last) {
      yield frames.slice(first, last);
    },
  };
}
