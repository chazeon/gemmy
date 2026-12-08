// The one line that says how many atoms were left out of the neighbor search as far outside the cell: the page shows it with the
// read's other notes, and `gemmy compile` warns with it. The same wording as compile/far_atoms.py (far_note); the test in
// tests/py-compile/test_far_atoms.py holds the two to each other.

export function farNote(count: number): string {
  if (count === 1) return "1 atom far outside the cell was left out.";
  return `${count} atoms far outside the cell were left out.`;
}
