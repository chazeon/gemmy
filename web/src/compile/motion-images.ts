// Which trajectory atom and whole-cell image each scene point is, and whether it sits in the display box (docs/plans/
// motion.md §10.7h). The motion map gives an atom point its atom and its fraction in the trajectory's cell; the image is
// that fraction less the atom's fraction on frame 0, rounded to whole cells. Built once per whole-run bake: the bonds
// and polyhedra read it to map scene pairs onto trajectory pairs, and the atoms read the box test.
import { COORDS } from "../geom/axes";
import type { FrameArrays } from "../trajectory/coordinator";
import type { Scene, Vec3 } from "../types";
import type { ResolvedConfig } from "./config";
import { AXES, insideBox, resolveBox } from "./lattice";
import type { MotionMap } from "./motion";
import { type MoleculeScan, testStart } from "./motion-molecules";
import { parseSiteRef } from "./selection";
import type { Shift, Site } from "./sites";

// The key of a trajectory atom at an image: one string, so it keys a Map or sorts.
export function imageKey(atom: number, image: Shift): string {
  return `${atom}|${image.join(",")}`;
}

export class PointImages {
  // Per scene point: its trajectory atom (-1 for a point that follows no atom, such as a cluster centroid), its image,
  // its site (for the rule matchers; null for a non-atom), its entry in map.points (-1 for a non-atom) and whether it
  // is inside the display box.
  readonly atom: Int32Array;
  readonly image: Shift[];
  readonly sites: (Site | null)[];
  readonly motionOf: Int32Array;
  readonly inBox: boolean[];
  private readonly pointOfImage = new Map<string, number>();
  private readonly pointsOfAtom = new Map<number, number[]>();
  // The fraction a scan tests a point by when its atom is in a molecule (motion-molecules.ts testStart); the others are tested
  // by their own fraction on frame 0.
  private readonly centered = new Map<number, Vec3>();
  private readonly map: MotionMap;
  readonly scan: MoleculeScan;

  // `frames` are the trajectory's frames, each kept less `base` (frame 1's whole cells per atom and axis): the images are
  // taken from frame 1's absolute fractions, so they do not depend on the base.
  constructor(
    scene: Scene,
    map: MotionMap,
    frames: readonly FrameArrays[],
    config: ResolvedConfig,
    base: ArrayLike<number>,
    scan: MoleculeScan,
  ) {
    this.map = map;
    this.scan = scan;
    const centers = scan.centersOnFrameZero(frames[0].fractional, base);
    this.atom = new Int32Array(scene.points.length).fill(-1);
    this.motionOf = new Int32Array(scene.points.length).fill(-1);
    this.image = scene.points.map((): Shift => [0, 0, 0]);
    this.sites = scene.points.map((): Site | null => null);
    map.points.forEach((motionPoint, m) => {
      const k = map.scenePoint[m];
      const { atom } = motionPoint;
      const image = imageOf(motionPoint.fractional, atom, frames[0], base);
      this.atom[k] = atom;
      this.motionOf[k] = m;
      this.image[k] = image;
      this.sites[k] = siteOf(scene, k, image);
      this.pointOfImage.set(imageKey(atom, image), k);
      const group = scan.groupOf(atom);
      if (group >= 0) {
        const center = [0, 1, 2].map((axis) => centers[3 * group + axis]) as Vec3;
        this.centered.set(k, testStart(motionPoint.fractional, center, image, scan.unwrapOf(atom)));
      }
    });
    scene.points.forEach((_point, k) => {
      if (this.atom[k] < 0) return;
      const atom = this.atom[k];
      this.pointsOfAtom.set(atom, [...(this.pointsOfAtom.get(atom) ?? []), k]);
    });
    const box = resolveBox(config.cell.box);
    // A point that follows no atom (a cluster centroid) is never a box atom, so its entry is false.
    this.inBox = scene.points.map((_point, k) => this.atom[k] >= 0 && insideBox(this.startOf(k), box, config.cell.eps));
  }

  // The fraction on frame 0 that the window scans test the point by: its molecule's center (placed by the point's image) when
  // its atom is in a molecule, else its own fraction. A point that follows no atom has none.
  startOf(k: number): Vec3 {
    return this.centered.get(k) ?? this.map.points[this.motionOf[k]].fractional;
  }

  // The molecule of the point's atom (an index the MoleculeScan counts displacements by), or -1.
  groupOf(k: number): number {
    return this.scan.groupOf(this.atom[k]);
  }

  // The scene point at this atom and image, or undefined when the scene does not show it.
  find(atom: number, image: Shift): number | undefined {
    return this.pointOfImage.get(imageKey(atom, image));
  }

  // The scene points of an atom, in scene order (none when no point follows the atom).
  pointsOf(atom: number): number[] {
    return this.pointsOfAtom.get(atom) ?? [];
  }

  // The site of a scene point that follows an atom.
  siteAt(k: number): Site {
    const site = this.sites[k];
    if (site === null) throw new Error(`motion: scene point ${k} follows no atom`);
    return site;
  }

  // The site of an atom, for its label and element. Only a kind-bearing atom (one a scene point follows) has one.
  siteOfAtom(atom: number): Site {
    const [first] = this.pointsOf(atom);
    if (first === undefined) throw new Error(`motion: atom ${atom} has no scene point, so no label`);
    return this.siteAt(first);
  }
}

// The whole cells between a fraction and the atom's absolute fraction on frame 0, per axis. Frame 0's stored fraction is
// kept less `base`, so the base is added back here.
function imageOf(fractional: Vec3, atom: number, frameZero: FrameArrays, base: ArrayLike<number>): Shift {
  const at = atom * COORDS;
  return AXES.map((_name, axis) =>
    Math.round(fractional[axis] - (frameZero.fractional[at + axis] + base[at + axis])),
  ) as Shift;
}

// The site a scene point stands for. The rule matchers read only the label and the element, so the rest is the
// point's own: its index and copy flag come from its reference, its fraction from the map (atom points have one).
function siteOf(scene: Scene, k: number, image: Shift): Site {
  const point = scene.points[k];
  const [index, copyShift] = parseSiteRef(point.ref as string);
  return {
    index,
    element: point.element,
    label: point.label,
    fractional: point.fractional as Vec3,
    position: point.position,
    shift: image,
    copy: copyShift !== null,
  };
}
