// Look-around (web/src/view/camera/view-state.ts turnedInPlace): inside the structure with nothing selected, a turn turns the camera
// where it stands. The camera's place and its distance from the target hold, so the zoom readout does not move; the orbit
// (rotated) moves the place.
import { describe, expect, it } from "vitest";
import { span, vdot } from "@/core/geom/vector";
import { applyQuaternion, baseDistance } from "@/view/camera/framing";
import {
  cameraPosition,
  orientationFromBasis,
  rotated,
  shownZoom,
  turnedInPlace,
  type ViewState,
} from "@/view/camera/view-state";

const EXTENT = 18.0;
const TOLERANCE = 1e-9;

// The view is built as the page builds it: a camera `distance` from the target, looking along `back`. The zoom is the real one.
function viewOf(projection: "persp" | "ortho", distance: number, target: number[]): View {
  return {
    target: target as [number, number, number],
    orientation: orientationFromBasis([0.3, 0.5, 0.8], [0, 1, 0]),
    projection,
    lens: 50,
    zoom: projection === "persp" ? baseDistance(EXTENT) / distance : 1,
  } as unknown as View;
}

type View = ViewState;
const place = (state: View) => cameraPosition(state, EXTENT);

// The angle between two vectors, in degrees.
function degreesBetween(a: number[], b: number[]): number {
  const cos = vdot(a, b) / (span([0, 0, 0], a) * span([0, 0, 0], b));
  return (Math.acos(Math.min(1, cos)) * 180) / Math.PI;
}

describe("look-around", () => {
  it("a turn in place keeps the place and the distance", () => {
    // Inside: a quarter of the extent from the target, so the camera is within the structure's bounds.
    const view = viewOf("persp", EXTENT / 4, [1, 2, 3]);
    const turned = turnedInPlace(view, [0, 1, 0], 30, EXTENT);
    const placeDrift = span(place(turned), place(view));
    const distanceDrift = span(place(turned), turned.target) - span(place(view), view.target);
    const zoomDrift = shownZoom(turned, EXTENT) - shownZoom(view, EXTENT);
    const turnedBy = degreesBetween(
      applyQuaternion(view.orientation, [0, 0, 1]),
      applyQuaternion(turned.orientation, [0, 0, 1]),
    );
    const targetMoved = span(turned.target, view.target);
    expect(placeDrift).toBeCloseTo(0.0, 9);
    expect(distanceDrift).toBeCloseTo(0.0, 9);
    expect(zoomDrift).toBeCloseTo(0.0, 9);
    expect(turnedBy).toBeCloseTo(30.0, 6);
    expect(targetMoved).toBeGreaterThan(1.0);
  });

  for (const projection of ["persp", "ortho"] as const) {
    it(`small turns add up without drift (${projection})`, () => {
      // A tap is 5 degrees; a held key takes many of them. The place must not drift over them.
      const view = viewOf(projection, EXTENT / 4, [1, 2, 3]);
      let state: View = view;
      for (let i = 0; i < 72; i++) state = turnedInPlace(state, [1, 0, 0], 5, EXTENT);
      expect(Math.abs(span(place(state), place(view)))).toBeLessThanOrEqual(TOLERANCE);
      expect(Math.abs(span(place(state), state.target) - span(place(view), view.target))).toBeLessThanOrEqual(
        TOLERANCE,
      );
      expect(Math.abs(shownZoom(state, EXTENT) - shownZoom(view, EXTENT))).toBeLessThanOrEqual(TOLERANCE);
    });
  }

  it("the orbit moves the place and keeps the target", () => {
    // Outside the structure a turn orbits: the target holds and the camera moves (unchanged behavior).
    const view = viewOf("persp", EXTENT * 2, [0, 0, 0]);
    const orbited = rotated(view, [0, 1, 0], 30);
    expect(span(orbited.target, view.target)).toBeCloseTo(0.0, 9);
    expect(span(place(orbited), place(view))).toBeGreaterThan(1.0);
    expect(span(place(orbited), orbited.target) - span(place(view), view.target)).toBeCloseTo(0.0, 9);
  });
});
