// The interval stream's optional measurement taps. The baseline uses the pre-R54 rules on the same stages.
import { type Ligand } from "./run-epochs";
import { type Kind } from "./run-machines";

export interface RunMeasurement {
  fullHistory: boolean;
  band?(machine: number, pair: number, frame: number): void;
  transition(machine: number, kind: Kind, rule: number, frame: number, on: boolean): void;
  epoch(frame: number, center: number, rule: number, ligands: readonly Ligand[]): void;
  hull(): void;
}
