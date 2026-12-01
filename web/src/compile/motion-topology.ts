// The whole-run scene (docs/plans/motion.md §4, §8 step 6 and §10.7h): the frame-0 scene plus the bonds and polyhedra that
// form later between points it already shows, with the frames each primitive is alive on. Pure: the input scene is not
// changed. The points are kept as they are: the whole-run scene adds primitives only.
import type { AliveTable, BakedPairs } from "./baked";
import type { ResolvedConfig, SceneConfig } from "./config";
import type { Interval } from "./connectivity";
import { COORDS } from "../geom/axes";
import { elementTableOf } from "./color-schemes";
import { Coloring } from "./style-resolve";
import { MaterialTable } from "./material-table";
import { isAtomPoint } from "./pipeline";
import type { MotionMap } from "./motion";
import { wholeRunBonds } from "./motion-bonds";
import { motionMap } from "./motion-points";
import { PointImages } from "./motion-images";
import { MoleculeScan } from "./motion-molecules";
import type { Molecules } from "./molecules";
import { wholeRunPolyhedra } from "./motion-polyhedra";
import { intersectRuns, normalizeRuns } from "./motion-runs";
import { type BoxAtom, insideBoxRunsSteps } from "./motion-box-runs";
import { type WanderHit, type WanderImages, addWanderImages, scanWanderSteps } from "./motion-wander";
import { pointIndexOf } from "./point-index";
import { runNow, type Steps } from "./slice";
import type { FrameArrays } from "../trajectory/coordinator";
import type { BondPrimitive, PolyhedronPrimitive, Scene } from "../types";

// `bonds` and `links` are the baked pairs of the bond rules and of the polyhedron rules (baked.ts). `frames` is the
// trajectory's frames, and `map` the motion map of the scene that `config` compiled. `base` is frame 1's whole cells per
// atom and axis, which `frames` are kept less (pageBase); the reference frames are not kept less, so their base is zero.
export function* wholeRunSteps(
  scene: Scene,
  map: MotionMap,
  frames: readonly FrameArrays[],
  bonds: BakedPairs,
  links: BakedPairs,
  config: ResolvedConfig,
  base: ArrayLike<number>,
  hits: readonly WanderHit[],
  molecules: Molecules | null,
): Steps<{ scene: Scene; alive: AliveTable }> {
  const atomCount = frames[0].fractional.length / COORDS;
  const scan = new MoleculeScan(molecules, atomCount);
  const wander = addWanderImages(scene, new PointImages(scene, map, frames, config, base, scan), hits, frames);
  const grown = wander.scene;
  const grownMap = motionMap(grown, atomCount);
  const images = new PointImages(grown, grownMap, frames, config, base, scan);
  const materials = new MaterialTable(config.materials);
  const coloring = new Coloring(config, elementTableOf(config.scheme.atoms), labelElementsOf(grown));
  const wholeBonds = wholeRunBonds(grown, grownMap, frames, images, bonds, config, materials, coloring);
  const wholePolyhedra = wholeRunPolyhedra(grown, grownMap, frames, base, images, links, config, materials, coloring);
  const held = yield* heldBoxAtoms(grown, images, frames, config, wander);
  const alive = atomsAndBondsAlive(
    grown,
    wander,
    held,
    wholeBonds.bonds,
    wholeBonds.runs,
    wholePolyhedra.polyhedra,
    wholePolyhedra.runs,
    frames.length,
  );
  const out: Scene = {
    ...grown,
    materials: withMaterials(grown, materials),
    topologies: [...grown.topologies, ...wholePolyhedra.topologies],
    primitives: {
      atoms: grown.primitives.atoms,
      bonds: wholeBonds.bonds,
      polyhedra: wholePolyhedra.polyhedra,
      displacements: grown.primitives.displacements,
    },
  };
  return {
    scene: out,
    alive: { atoms: alive.atoms, bonds: alive.bonds, polyhedra: wholePolyhedra.runs },
  };
}

// The steps of a whole-run scene, run to their end at once: the compile's and the tests' way (the page runs the steps in slices,
// ui/trajectory-bake.ts).
export function wholeRunScene(...args: Parameters<typeof wholeRunSteps>): { scene: Scene; alive: AliveTable } {
  return runNow(wholeRunSteps(...args));
}

// The scan, run to its end at once (the tests'). The page's slices are scanWanderHitsSteps.
export function scanWanderHits(...args: Parameters<typeof scanWanderHitsSteps>): WanderHit[] {
  return runNow(scanWanderHitsSteps(...args));
}

// The wandering images' scan of a scene (motion-wander.ts scanWanderSteps). wholeRunSteps take
// it: a style edit reuses the scan it was made for (ui/trajectory-bake.ts).
export function* scanWanderHitsSteps(
  scene: Scene,
  map: MotionMap,
  frames: readonly FrameArrays[],
  config: ResolvedConfig,
  base: ArrayLike<number>,
  molecules: Molecules | null,
): Steps<WanderHit[]> {
  const scan = new MoleculeScan(molecules, frames[0].fractional.length / COORDS);
  return yield* scanWanderSteps(scene, new PointImages(scene, map, frames, config, base, scan), frames, config);
}

// The element of each label the scene's atom points have.
function labelElementsOf(scene: Scene): Map<string, string> {
  return new Map(scene.points.filter(isAtomPoint).map((point) => [point.label, point.element] as const));
}

// The frame-0 materials, plus the ones the new primitives resolved that the scene does not hold yet. The table starts
// from the config's materials, which the scene holds already, so only color variants can be missing.
function withMaterials(scene: Scene, materials: MaterialTable): Scene["materials"] {
  const out: Scene["materials"] = { ...scene.materials };
  for (const [id, style] of materials.materials) {
    if (!Object.hasOwn(out, id)) out[id] = style;
  }
  return out;
}

// The own runs of the box atoms: the frames they are inside the box (motion-box-runs.ts insideBoxRunsSteps). A wandering image is not a box atom: its runs are the wander's.
function* heldBoxAtoms(
  scene: Scene,
  images: PointImages,
  frames: readonly FrameArrays[],
  config: SceneConfig,
  wander: WanderImages,
): Steps<Map<number, Interval[]>> {
  const indexOf = pointIndexOf(scene);
  const points: number[] = [];
  const boxAtoms: BoxAtom[] = [];
  for (const atom of scene.primitives.atoms) {
    const k = indexOf.get(atom.point_id) as number;
    if (!images.inBox[k] || wander.added.has(k)) continue;
    points.push(k);
    boxAtoms.push({ atom: images.atom[k], start: images.startOf(k), group: images.groupOf(k) });
  }
  const runs = yield* insideBoxRunsSteps(boxAtoms, frames, config, images.scan);
  const held = new Map<number, Interval[]>(points.map((k, i) => [k, runs[i]]));
  return held;
}

// What is drawn in the window on each frame (docs/ui.md, "the window model"): an atom is alive on the frames it is inside the
// box (its own runs: a box atom's held runs, a wandering image's), and on the frames an alive bond or polyhedron pulls it
// in. A bond pulls in one end on the frames its other end is inside the box (one hop: the bonds of a molecule at the
// window's face show their neighbors just outside), and it is alive only while both of its ends are, so a molecule that
// has left the window is hidden with its bonds. A polyhedron pulls in its center and ligands on all its runs. An atom that
// nothing touches, one that an always-alive polyhedron touches, and one that an always-alive bond to an atom outside this
// accounting (a hidden atom, which has no primitive) touches, is always alive.
function atomsAndBondsAlive(
  scene: Scene,
  wander: WanderImages,
  held: Map<number, Interval[]>,
  bonds: BondPrimitive[],
  bondRuns: (Interval[] | null)[],
  polyhedra: PolyhedronPrimitive[],
  polyhedronRuns: (Interval[] | null)[],
  frameCount: number,
): { atoms: (Interval[] | null)[]; bonds: (Interval[] | null)[] } {
  const indexOf = pointIndexOf(scene);
  const everyFrame: Interval[] = [{ start: 0, end: frameCount }];
  const shown = new Set(scene.primitives.atoms.map((atom) => indexOf.get(atom.point_id) as number));
  // The frames a point is inside the box: its own runs. A point that has no atom primitive is not accounted: it is always inside.
  const own = new Map<number, Interval[]>();
  for (const [point, runs] of [...wander.runs, ...held])
    own.set(point, normalizeRuns([...(own.get(point) ?? []), ...runs]));
  const insideOn = (point: number): Interval[] => (shown.has(point) ? (own.get(point) ?? []) : everyFrame);
  // A point's runs so far; null once an always-alive primitive touches it.
  const touching = new Map<number, Interval[] | null>(own);
  const touch = (point: number, runs: Interval[] | null): void => {
    if (touching.get(point) === null) return;
    if (runs === null) touching.set(point, null);
    else touching.set(point, [...(touching.get(point) ?? []), ...runs]);
  };
  const ends = bonds.map((bond) => [indexOf.get(bond.a_point_id) as number, indexOf.get(bond.b_point_id) as number]);
  bonds.forEach((_bond, n) => {
    const [a, b] = ends[n];
    const runs = bondRuns[n];
    touch(a, runs === null && !shown.has(b) ? null : intersectRuns(runs ?? everyFrame, insideOn(b)));
    touch(b, runs === null && !shown.has(a) ? null : intersectRuns(runs ?? everyFrame, insideOn(a)));
  });
  polyhedra.forEach((polyhedron, n) => {
    touch(indexOf.get(polyhedron.center_point_id) as number, polyhedronRuns[n]);
    for (const id of polyhedron.ligand_point_ids) touch(indexOf.get(id) as number, polyhedronRuns[n]);
  });
  const aliveOf = (point: number): Interval[] | null => {
    const runs = touching.get(point);
    return runs ? normalizeRuns(runs) : null;
  };
  return {
    atoms: scene.primitives.atoms.map((atom) => aliveOf(indexOf.get(atom.point_id) as number)),
    bonds: bonds.map((_bond, n) => {
      const [a, b] = ends[n];
      const [alive, other] = [aliveOf(a), aliveOf(b)];
      if (bondRuns[n] === null && alive === null && other === null) return null;
      const runs = intersectRuns(intersectRuns(bondRuns[n] ?? everyFrame, alive ?? everyFrame), other ?? everyFrame);
      return bondRuns[n] === null && covers(runs, frameCount) ? null : runs;
    }),
  };
}

// Whether the runs are every frame of a run of `frameCount`.
function covers(runs: readonly Interval[], frameCount: number): boolean {
  return runs.length === 1 && runs[0].start === 0 && runs[0].end === frameCount;
}
