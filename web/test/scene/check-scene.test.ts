// The browser's scene reader (checkScene, view/scene/read.ts; phase-4 contract R24.5): a document reads back equal, and bad input is
// rejected with an error that names the key at fault.
import { describe, expect, it } from "vitest";
import { type RunOptions } from "@/build/engine/run";
import { sampleRun } from "@/build/engine/sample";
import { type Scene } from "@/core/model/scene";
import { checkScene, SceneError } from "@/view/scene/read";
import { compileRun } from "../support/oracle/compile-run";
import { driftSource } from "../support/run-drift";

const RUN: RunOptions = { hysteresis: 0.2, debounce: 0, history: true };

function driftDocument(): Scene {
  const source = driftSource([0, 1, 2, 3, 4, 5]);
  const run = compileRun(source, RUN);
  return sampleRun(run, source.frames, { topologyRevision: 0, styleRevision: 0, k: 2, alphaEff: 0 });
}

// The reader's error message for a parsed value, or null when it reads.
function errorOf(value: unknown): string | null {
  try {
    checkScene(value);
    return null;
  } catch (error) {
    if (error instanceof SceneError) return error.message;
    throw error;
  }
}

// The document's JSON value, with one edit made to it.
function edited(edit: (doc: Record<string, unknown>) => void): unknown {
  const doc = JSON.parse(JSON.stringify(driftDocument())) as Record<string, unknown>;
  edit(doc);
  return doc;
}

describe("checkScene", () => {
  it("reads a document back equal to the one it was written from", () => {
    const doc = driftDocument();
    expect(checkScene(JSON.parse(JSON.stringify(doc)))).toEqual(doc);
  });

  it("rejects a value that is not an object", () => {
    expect(errorOf([])).toMatch(/it is not an object/);
  });

  it("names the key of an unknown key, and of a missing one", () => {
    expect(
      errorOf(
        edited((doc) => {
          (doc.points as Record<string, unknown>[])[0].bogus = 1;
        }),
      ),
    ).toContain('points[0]: unknown key "bogus"');
    expect(
      errorOf(
        edited((doc) => {
          delete (doc.atoms as Record<string, unknown>[])[0].radius;
        }),
      ),
    ).toContain('atoms[0]: missing key "radius"');
  });

  it("names the path of a field of the wrong JSON type", () => {
    expect(
      errorOf(
        edited((doc) => {
          doc.cell = 5;
        }),
      ),
    ).toContain("cell: expected an object");
    expect(
      errorOf(
        edited((doc) => {
          doc.atoms = [5];
        }),
      ),
    ).toContain("atoms[0]: expected an object");
    expect(
      errorOf(
        edited((doc) => {
          (doc.points as Record<string, unknown>[])[0].key = 7;
        }),
      ),
    ).toContain("points[0].key: expected a string");
  });

  it("keeps the path of a nested unknown key, and names the scene for an unknown top-level key", () => {
    expect(
      errorOf(
        edited((doc) => {
          (doc.cell as Record<string, unknown>).bogus = 1;
        }),
      ),
    ).toContain('cell: unknown key "bogus"');
    expect(
      errorOf(
        edited((doc) => {
          doc.extra = 1;
        }),
      ),
    ).toContain('unknown key "extra"');
  });

  it("names the reference that does not resolve, and the schema version that is not this one", () => {
    expect(
      errorOf(
        edited((doc) => {
          (doc.atoms as Record<string, unknown>[])[0].material = "nope";
        }),
      ),
    ).toContain('atoms[0].material: unresolved material "nope"');
    expect(
      errorOf(
        edited((doc) => {
          doc.schema_version = 3;
        }),
      ),
    ).toMatch(/schema_version 3; this viewer reads version/);
  });
});
