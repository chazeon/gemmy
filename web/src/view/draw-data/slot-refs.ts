// Packed vertex references shared with placement-glsl.ts.
import { type Growable } from "@/core/lib/growable";
import { type Form } from "./forms";

// The numbers of a reference to a point: its texel, then the image's shift along the three cell vectors.
export const REF_SIZE = 4;

// The kind of an instance, which the shader branches on (GEM_KIND_* in the shader).
export const KIND = { sphere: 0, cylinder: 1, dash: 2, dot: 3, shaft: 4, head: 5, line: 6 } as const;

// An instance's static attributes, in three vec4s: the end a (a reference), the end b (a reference, or for an arrow the vector in its
// last three numbers) and the shape (kind, radius, then the stretch's `from` and `to`, or an arrow's anchor).
export const INSTANCE_REF_FLOATS = 3 * REF_SIZE;
// An instance's live attributes, one vec4 the visibility writes when the instance's segment changes: shown, the count of its
// bond's reserved pieces, the piece's index, and a spare.
export const LIVE_FLOATS = 4;
export const LIVE_SHOWN = 0;
export const LIVE_COUNT = 1;
export const LIVE_INDEX = 2;

// A solid's vertex: the references of its triangle's three corners, and the meta (which corner it is, whether it is drawn, a spare).
export const CORNER_REF_FLOATS = 3 * REF_SIZE;
export const META_FLOATS = 3;
export const META_WHICH = 0;
export const META_SHOWN = 1;

// An edge's vertex: the references of the edge's two ends and of the opposite corners of its two faces, and the info (the first face's
// sign, the second face's sign, how many faces compare: one is a boundary, which is always hard).
export const EDGE_REF_FLOATS = 5 * REF_SIZE;
const NO_FACE = 0;
// Only the first two faces of an edge are compared (hard-edges.ts): one is a boundary, which is always hard.
const HARD_EDGE_FACES_COMPARED = 2;

// A topology's triangles for one face key: the point indices of its points, and the triangles over those corners.
export interface FaceSet {
  corners: ArrayLike<number>;
  faces: [number, number, number][];
}

export interface PointRefs {
  readonly pointRefs: Growable<Float32Array>;
}

function pointRef(layout: PointRefs, point: number): Float32Array {
  return layout.pointRefs.view().subarray(REF_SIZE * point, REF_SIZE * (point + 1));
}

export function instanceRefsOf(layout: PointRefs, form: Form, arrow: boolean): Float32Array {
  const out = new Float32Array(INSTANCE_REF_FLOATS);
  const shape = 2 * REF_SIZE;
  switch (form.kind) {
    case "sphere":
      out.set(pointRef(layout, form.center.point), 0);
      out.set([KIND.sphere, form.radius], shape);
      break;
    case "dot":
      out.set(pointRef(layout, form.a.point), 0);
      out.set(pointRef(layout, form.b.point), REF_SIZE);
      out.set([KIND.dot, form.radius], shape);
      break;
    case "dash":
      out.set(pointRef(layout, form.a.point), 0);
      out.set(pointRef(layout, form.b.point), REF_SIZE);
      out.set([KIND.dash, form.radius, form.stretch.from, form.stretch.to], shape);
      break;
    case "cylinder":
      if (arrow) writeArrow(layout, out, { kind: KIND.line, tail: form.a, tip: form.b, radius: form.radius });
      else {
        out.set(pointRef(layout, form.a.point), 0);
        out.set(pointRef(layout, form.b.point), REF_SIZE);
        out.set([KIND.cylinder, form.radius, form.stretch.from, form.stretch.to], shape);
      }
      break;
    case "arrow":
      writeArrow(layout, out, {
        kind: form.part === "shaft" ? KIND.shaft : KIND.head,
        tail: form.tail,
        tip: form.tip,
        radius: form.radius,
      });
      break;
  }
  return out;
}

interface ArrowEnds {
  kind: number;
  tail: { point: number; offset: readonly number[] };
  tip: { point: number; offset: readonly number[] };
  radius: number;
}

// An arrow's references: its anchor atom, its vector (the tip less the tail, both one atom's point moved by an offset) and which end
// the atom is. The atom is the tip when the tail is the one moved.
function writeArrow(layout: PointRefs, out: Float32Array, { kind, tail, tip, radius }: ArrowEnds): void {
  const atomIsTip = tail.offset.some((x) => x !== 0);
  const anchor = atomIsTip ? tip : tail;
  out.set(pointRef(layout, anchor.point), 0);
  out.set(
    [0, tip.offset[0] - tail.offset[0], tip.offset[1] - tail.offset[1], tip.offset[2] - tail.offset[2]],
    REF_SIZE,
  );
  out.set([kind, radius, atomIsTip ? 1 : 0, 0], 2 * REF_SIZE);
}

// A solid's vertices: for each, the references of its triangle's three corners and its meta (which corner of the triangle it is).
export function solidRefsOf(
  layout: PointRefs,
  corners: ArrayLike<number>,
): { cornerRefs: Float32Array; meta: Float32Array } {
  const cornerRefs = new Float32Array(CORNER_REF_FLOATS * corners.length);
  const meta = new Float32Array(META_FLOATS * corners.length);
  for (let v = 0; v < corners.length; v++) {
    const triangle = v - (v % 3);
    for (let c = 0; c < 3; c++)
      cornerRefs.set(pointRef(layout, corners[triangle + c]), CORNER_REF_FLOATS * v + REF_SIZE * c);
    meta[META_FLOATS * v + META_WHICH] = v % 3;
    meta[META_FLOATS * v + META_SHOWN] = 1;
  }
  return { cornerRefs, meta };
}

const edgeKey = (p: number, q: number) => (p < q ? `${p}-${q}` : `${q}-${p}`);

function facesOnEdges({ faces }: FaceSet) {
  const sides = new Map<string, { opposite: number; direction: number }[]>();
  const seen = new Set<string>();
  for (const face of faces) {
    const name = [...face].sort((a, b) => a - b).join(",");
    if (seen.has(name)) continue;
    seen.add(name);
    for (let e = 0; e < 3; e++) {
      const p = face[e],
        q = face[(e + 1) % 3],
        key = edgeKey(p, q);
      const list = sides.get(key) ?? [];
      if (list.length < HARD_EDGE_FACES_COMPARED) list.push({ opposite: face[(e + 2) % 3], direction: p < q ? 1 : -1 });
      sides.set(key, list);
    }
  }
  return sides;
}

// An edge's vertices (two to an edge, the end each is in its meta): the references of its ends and of the corners opposite it in its first
// two faces, and the info the shader's hard-edge test reads. `local` lists the edges as pairs of local corners (slot-layout.ts).
export function edgeRefsOf(
  layout: PointRefs,
  faceSet: FaceSet,
  local: ArrayLike<number>,
): { edgeRefs: Float32Array; meta: Float32Array } {
  const edges = local.length / 2;
  const edgeRefs = new Float32Array(2 * EDGE_REF_FLOATS * edges);
  const meta = new Float32Array(2 * META_FLOATS * edges);
  const sides = facesOnEdges(faceSet);
  for (let e = 0; e < edges; e++) {
    const p = local[2 * e];
    const q = local[2 * e + 1];
    const faces = sides.get(edgeKey(p, q))!;
    const direction = p < q ? 1 : -1;
    const at = 2 * e * EDGE_REF_FLOATS;
    const row = edgeRefs.subarray(at, at + EDGE_REF_FLOATS);
    row.set(pointRef(layout, faceSet.corners[p]), 0);
    row.set(pointRef(layout, faceSet.corners[q]), REF_SIZE);
    for (const [f, { opposite }] of faces.entries())
      row.set(pointRef(layout, faceSet.corners[opposite]), (2 + f) * REF_SIZE);
    row.set(
      [faces[0].direction * direction, faces[1] ? faces[1].direction * direction : NO_FACE, faces.length],
      4 * REF_SIZE,
    );
    edgeRefs.copyWithin(at + EDGE_REF_FLOATS, at, at + EDGE_REF_FLOATS);
    for (let end = 0; end < 2; end++) {
      meta[META_FLOATS * (2 * e + end) + META_WHICH] = end;
      meta[META_FLOATS * (2 * e + end) + META_SHOWN] = 1;
    }
  }
  return { edgeRefs, meta };
}
