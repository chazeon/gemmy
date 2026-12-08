// Test-only: the placement shader's arithmetic (view/render/placement-glsl.ts) as TypeScript, over the layout's own reference buffers and
// the frame's texels, so the references and the live state a layout writes can be checked against the CPU draw without a GPU. The
// browser spec compares the real shader's pixels (e2e/placement.spec.ts); this one finds a wrong reference or a wrong count at once.
import { Matrix3, Matrix4, Vector3 } from "three";
import { ARROW, DASH, EPS } from "@/core/config";
import { HARD_EDGE_COS } from "@/view/draw-data/hard-edges";
import {
  CORNER_REF_FLOATS,
  EDGE_REF_FLOATS,
  INSTANCE_REF_FLOATS,
  KIND,
  LIVE_FLOATS,
  META_FLOATS,
  REF_SIZE,
} from "@/view/draw-data/slot-refs";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import { placementUniforms } from "@/view/render/placement";

const TEXEL = 4;
const HEAD_MIN_RADII = 3;
const HEAD_MAX_SHARE = 0.8;
const SHAFT_MIN_SHARE = 0.2;
const HEAD_CENTER_SHARE = 0.5;
const DOWN = 1e-6;

// What the shader has bound for a sample: the two frames' texels, the share, the lattice and the translation.
export class Placement {
  private readonly from: ArrayLike<number>;
  private readonly to: ArrayLike<number>;
  private readonly alpha: number;
  private readonly atoms: number;
  private readonly lattice: Matrix3;
  private readonly translation: Vector3;

  constructor(private readonly layout: SlotLayout) {
    const { gemFrameA, gemFrameB, gemAlpha, gemAtomCount, gemLattice, gemTranslation } = placementUniforms;
    this.from = gemFrameA.value.image.data;
    this.to = gemFrameB.value.image.data;
    this.alpha = gemAlpha.value;
    this.atoms = gemAtomCount.value;
    this.lattice = gemLattice.value;
    this.translation = gemTranslation.value;
  }

  private fraction(reference: number): Vector3 {
    const texel = reference < 0 ? this.atoms - reference - 1 : reference;
    const at = TEXEL * texel;
    const from = new Vector3(this.from[at], this.from[at + 1], this.from[at + 2]);
    if (this.alpha === 0) return from;
    return from.lerp(new Vector3(this.to[at], this.to[at + 1], this.to[at + 2]), this.alpha);
  }

  // A point's position: (fraction + shift + translation) times the lattice.
  place(end: ArrayLike<number>, at = 0): Vector3 {
    const fraction = this.fraction(end[at])
      .add(new Vector3(end[at + 1], end[at + 2], end[at + 3]))
      .add(this.translation);
    return fraction.applyMatrix3(this.lattice);
  }

  // An instance's matrix and whether it is drawn, as the shader builds them.
  instance(group: number, index: number): { matrix: Matrix4; hidden: boolean } {
    const g = this.layout.instanceGroups[group];
    const refs = g.refs.view().subarray(INSTANCE_REF_FLOATS * index, INSTANCE_REF_FLOATS * (index + 1));
    const live = g.live.view().subarray(LIVE_FLOATS * index, LIVE_FLOATS * (index + 1));
    const place = new Along(live[0] < 0.5);
    const kind = Math.round(refs[2 * REF_SIZE]);
    const radius = refs[2 * REF_SIZE + 1];
    const a = this.place(refs, 0);
    if (kind === KIND.sphere) return place.sphere(a, radius);
    if (kind >= KIND.shaft) return this.arrow({ kind, anchor: a, refs, radius, place });
    const b = this.place(refs, REF_SIZE);
    const from = refs[2 * REF_SIZE + 2];
    const to = refs[2 * REF_SIZE + 3];
    if (kind === KIND.cylinder) return place.along(a.clone().lerp(b, from), a.clone().lerp(b, to), radius);
    if (kind === KIND.dash) return this.dash({ a, b, radius, live, place, stretch: [from, to] });
    return place.sphere(a.clone().lerp(b, (live[2] + 0.5) / Math.max(live[1], 1)), radius);
  }

  private dash(d: {
    a: Vector3;
    b: Vector3;
    radius: number;
    live: Float32Array;
    place: Along;
    stretch: [number, number];
  }) {
    const dash = Math.max(DASH.length * d.radius, DASH.min);
    const gap = (dash * DASH.gap) / DASH.length;
    const count = d.live[1];
    const span = count * dash + (count - 1) * gap;
    const measured = d.a.distanceTo(d.b) > EPS;
    const share = measured ? dash / span : 0;
    const period = measured ? (dash + gap) / span : 0;
    const first = Math.max(d.live[2] * period, d.stretch[0]);
    const last = Math.max(first, Math.min(d.live[2] * period + share, d.stretch[1]));
    return d.place.along(d.a.clone().lerp(d.b, first), d.a.clone().lerp(d.b, last), d.radius);
  }

  private arrow(arrow: { kind: number; anchor: Vector3; refs: Float32Array; radius: number; place: Along }) {
    const { kind, anchor, refs, radius, place } = arrow;
    const vector = new Vector3(refs[REF_SIZE + 1], refs[REF_SIZE + 2], refs[REF_SIZE + 3]);
    const atomIsTip = refs[2 * REF_SIZE + 2];
    const tail = anchor.clone().addScaledVector(vector, -atomIsTip);
    const tip = anchor.clone().addScaledVector(vector, 1 - atomIsTip);
    if (kind === KIND.line) return place.along(tail, tip, radius);
    const delta = tip.clone().sub(tail);
    const length = delta.length();
    const dir = length > 0 ? delta.clone().divideScalar(length) : new Vector3();
    const head = Math.min(Math.max(length * ARROW.headLengthRatio, radius * HEAD_MIN_RADII), length * HEAD_MAX_SHARE);
    const shaft = Math.max(length - head, length * SHAFT_MIN_SHARE);
    const shaftEnd = tail.clone().addScaledVector(dir, shaft);
    if (kind === KIND.shaft) return place.along(tail, shaftEnd, radius);
    const headRadius = radius * ARROW.headRadiusRatio;
    return place.centered({
      center: shaftEnd.clone().addScaledVector(dir, head * HEAD_CENTER_SHARE),
      dir,
      scale: new Vector3(headRadius, head, headRadius),
      hidden: !(head > 0),
    });
  }

  // A solid slot's vertices and normals, as the shader builds them, and whether each is drawn.
  solidVertex(group: number, vertex: number): { position: Vector3; normal: Vector3; hidden: boolean } {
    const g = this.layout.solidGroups[group];
    const refs = g.cornerRefs.view().subarray(CORNER_REF_FLOATS * vertex, CORNER_REF_FLOATS * (vertex + 1));
    const meta = g.meta.view().subarray(META_FLOATS * vertex, META_FLOATS * (vertex + 1));
    const corners = [0, 1, 2].map((c) => this.place(refs, REF_SIZE * c));
    const normal = unit(corners[1].clone().sub(corners[0]).cross(corners[2].clone().sub(corners[0])));
    return { position: corners[Math.round(meta[0])], normal, hidden: meta[1] < 0.5 };
  }

  // An edge end's place and whether it is drawn (hidden when the edge is not hard).
  edgeEnd(group: number, vertex: number): { position: Vector3; hidden: boolean } {
    const g = this.layout.solidGroups[group];
    const refs = g.edgeRefs.view().subarray(EDGE_REF_FLOATS * vertex, EDGE_REF_FLOATS * (vertex + 1));
    const meta = g.edgeMeta.view().subarray(META_FLOATS * vertex, META_FLOATS * (vertex + 1));
    const p = this.place(refs, 0);
    const q = this.place(refs, REF_SIZE);
    const info = refs.subarray(4 * REF_SIZE, 5 * REF_SIZE);
    let hard = info[2] < 1.5;
    if (!hard) {
      const along = q.clone().sub(p);
      const na = unit(along.clone().cross(this.place(refs, 2 * REF_SIZE).sub(p))).multiplyScalar(info[0]);
      const nb = unit(along.clone().cross(this.place(refs, 3 * REF_SIZE).sub(p))).multiplyScalar(info[1]);
      hard = na.dot(nb) < HARD_EDGE_COS;
    }
    return { position: meta[0] < 0.5 ? p : q, hidden: meta[1] < 0.5 || !hard };
  }
}

function unit(v: Vector3): Vector3 {
  const length = v.length();
  return length > 0 ? v.divideScalar(length) : v;
}

// The rotation that takes +y onto a unit vector, as the shader forms it.
function rotationTo(d: Vector3): Matrix3 {
  if (d.y < -1 + DOWN) return new Matrix3().set(-1, 0, 0, 0, -1, 0, 0, 0, 1);
  const v = new Vector3(d.z, 0, -d.x);
  const cross = new Matrix3().set(0, -v.z, v.y, v.z, 0, -v.x, -v.y, v.x, 0);
  const square = cross
    .clone()
    .multiply(cross)
    .multiplyScalar(1 / (1 + d.y));
  const sum = new Matrix3().identity();
  for (let i = 0; i < 9; i++) sum.elements[i] += cross.elements[i] + square.elements[i];
  return sum;
}

// The transform of one piece: a center, a rotation of +y onto its direction and a scale, and whether it draws.
class Along {
  constructor(private readonly off: boolean) {}

  centered({ center, dir, scale, hidden }: { center: Vector3; dir: Vector3; scale: Vector3; hidden: boolean }) {
    const rotation = rotationTo(dir);
    const e = rotation.elements;
    const matrix = new Matrix4().set(
      e[0] * scale.x,
      e[3] * scale.y,
      e[6] * scale.z,
      center.x,
      e[1] * scale.x,
      e[4] * scale.y,
      e[7] * scale.z,
      center.y,
      e[2] * scale.x,
      e[5] * scale.y,
      e[8] * scale.z,
      center.z,
      0,
      0,
      0,
      1,
    );
    return { matrix, hidden: this.off || hidden };
  }

  sphere(center: Vector3, radius: number) {
    return this.centered({
      center,
      dir: new Vector3(0, 1, 0),
      scale: new Vector3(radius, radius, radius),
      hidden: false,
    });
  }

  along(from: Vector3, to: Vector3, radius: number) {
    const delta = to.clone().sub(from);
    const length = delta.length();
    return this.centered({
      center: from.clone().add(to).multiplyScalar(0.5),
      dir: length > 0 ? delta.divideScalar(length) : new Vector3(0, 1, 0),
      scale: new Vector3(radius, length, radius),
      hidden: !(length > 0),
    });
  }
}
