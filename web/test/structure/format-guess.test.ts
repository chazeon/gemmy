// The format a dropped file's head points to (web/src/read/structure/format-guess.ts, rowGuess): an ITEM: block is a LAMMPS dump,
// a bare count line is extended XYZ, and anything else has no guess. The head is read from the file, as the page reads it.
import { describe, expect, it } from "vitest";
import { rowGuess } from "@/read/structure/format-guess";

const POSCAR = "Si\n1.0\n5.4 0 0\n0 5.4 0\n0 0 5.4\nSi\n2\nDirect\n0 0 0\n0.5 0.5 0.5\n";
const DUMP =
  "ITEM: TIMESTEP\n0\nITEM: NUMBER OF ATOMS\n1\nITEM: BOX BOUNDS pp pp pp\n0 1\n0 1\n0 1\n" +
  "ITEM: ATOMS id type x y z\n1 1 0 0 0\n";
const EXTXYZ = '2\nLattice="5 0 0 0 5 0 0 0 5" Properties=species:S:1:pos:R:3\nSi 0 0 0\nSi 1 1 1\n';

const guessOf = (text: string) => rowGuess(new Blob([text]));

describe("format guess", () => {
  it("an ITEM block is a LAMMPS dump", async () => {
    expect(await guessOf(DUMP)).toBe("lammps-dump");
  });

  it("a bare count line is extended XYZ", async () => {
    expect(await guessOf(EXTXYZ)).toBe("extxyz");
  });

  it("a leading blank line is skipped", async () => {
    expect(await guessOf(`\n\n${EXTXYZ}`)).toBe("extxyz");
  });

  it("a POSCAR has no guess", async () => {
    expect(await guessOf(POSCAR)).toBeNull();
  });

  it("an empty head has no guess", async () => {
    expect(await guessOf("")).toBeNull();
    expect(await guessOf("\n  \n")).toBeNull();
  });
});
