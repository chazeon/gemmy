// The decoder of a read: chemfiles for the binary trajectories and a PDB or GRO file, fastatoms
// for the text formats. The chemfiles module is loaded here, once per decoder: the page passes nothing, and a test may pass
// a loader for the node build (chemfilesModule reads the viewer's copy beside the page).
import { type ChemModule, chemfilesModule } from "@/read/binary/chemfiles";
import { BINARY_FORMATS } from "@/read/binary/formats";
import { type Decoder, type DecodeSetup } from "../read-types";
import { createChemfilesDecoder } from "./chemfiles";
import { createFastatomsDecoder } from "./fastatoms";

const CHEMFILES_FORMATS: ReadonlySet<string> = new Set([...BINARY_FORMATS.map((row) => row.label), "pdb", "gro"]);

export async function createDecoder(
  setup: DecodeSetup,
  loadChemfiles: () => Promise<ChemModule> = chemfilesModule,
): Promise<Decoder> {
  if (CHEMFILES_FORMATS.has(setup.format)) return createChemfilesDecoder(setup, await loadChemfiles());
  return createFastatomsDecoder(setup);
}
