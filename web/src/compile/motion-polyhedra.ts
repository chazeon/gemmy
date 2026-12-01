// Polyhedra of the whole-run scene (docs/plans/motion.md §4 and §10.7h). A center's ligands change over the run, so its
// ligand set is swept frame by frame into groups: one group per distinct set of ligand images, holding the runs of the
// frames it lasts. A frame-0 polyhedron keeps its index and takes the runs of its group; every other group the scene can
// show becomes a new polyhedron with a hull built on its first frame.
import { type Color, highlightRefs, type PolyhedronRule, type SceneConfig } from "./config";
import { type BakedPairs, aliveOn, runsOf } from "./baked";
import type { Interval } from "./connectivity";
import { convexHullFaces, isPlanar, type Triangle } from "./hull";
import type { Coloring } from "./style-resolve";
import type { MaterialTable } from "./material-table";
import { type MotionMap, type MotionPoint, pointPositions } from "./motion";
import { type PointImages, imageKey } from "./motion-images";
import { linkWindow } from "./motion-rules";
import { extendRuns } from "./motion-runs";
import { polyhedronName, rulesForCenter, takesLigand, withBackFaces } from "./polyhedra";
import { pointIndexOf } from "./point-index";
import { parseSiteRef } from "./selection";
import { type Shift, addShifts, negateShift, ruleNameMatches } from "./sites";
import { COORDS, vec3At } from "../geom/axes";
import type { PolyhedronPrimitive, Scene, Topology, Vec3 } from "../types";
import type { FrameArrays } from "../trajectory/coordinator";

// The topology mode whose faces are fixed for the whole run (SceneAssembler's TOPOLOGY_LOCKED).
const TOPOLOGY_LOCKED = "topology_locked";
// The per_frame_topology key of the one frame a topology-locked polyhedron has (SceneAssembler's FIRST_FRAME).
const FIRST_FRAME = "0";

// A ligand: the trajectory atom and the image it sits at.
interface Ligand {
  atom: number;
  image: Shift;
}

// One ligand set: its key, its ligands (in key order) and the frames it holds.
interface Group {
  key: string;
  ligands: Ligand[];
  runs: Interval[];
}

// A link partner of an atom: the pair it comes from, the partner's atom, and the partner's image when the atom sits at
// image 0.
interface Partner {
  pair: number;
  atom: number;
  shift: Shift;
}

// A frame-0 polyhedron that has a rule: its index, its rule and its ligand set's key.
interface Owned {
  index: number;
  rule: PolyhedronRule;
  key: string;
}

export interface WholePolyhedra {
  polyhedra: PolyhedronPrimitive[]; // the frame-0 polyhedra, then the new ones
  topologies: Topology[]; // the new topologies only
  runs: (Interval[] | null)[]; // per polyhedron; null for one that is always alive
}

// A polyhedron the frames add: its primitive, its topology, and its alive runs.
interface Added {
  polyhedron: PolyhedronPrimitive;
  topology: Topology;
  runs: Interval[];
}

export function wholeRunPolyhedra(
  scene: Scene,
  map: MotionMap,
  frames: readonly FrameArrays[],
  base: ArrayLike<number>,
  images: PointImages,
  links: BakedPairs,
  config: SceneConfig,
  materials: MaterialTable,
  coloring: Coloring,
): WholePolyhedra {
  const owned = ownedByCenter(scene, config, images);
  const marked = markedCenters(config);
  const partners = partnersByAtom(links);
  const runs: (Interval[] | null)[] = scene.primitives.polyhedra.map(() => null);
  const added: Added[] = [];
  for (const center of centersOf(scene, config, images, owned)) {
    const site = images.siteAt(center);
    for (const rule of rulesForCenter(config.polyhedra, site)) {
      if (site.copy && !rule.image_centers) continue;
      for (const group of groupsOf(center, rule, config.polyhedra, partners, links, { frames, base }, images)) {
        const match = (owned.get(center) ?? []).find((o) => o.rule === rule && o.key === group.key);
        if (match !== undefined) {
          runs[match.index] = group.runs;
          continue;
        }
        const ghost = marked.size > 0 && !marked.has(centerKey(scene.points[center].ref as string));
        const fresh = addedPolyhedron(
          scene,
          added,
          { map, frames, images, materials, coloring },
          { center, rule, ghost },
          group,
        );
        if (fresh !== null) added.push(fresh);
      }
    }
  }
  return {
    polyhedra: [...scene.primitives.polyhedra, ...added.map((item) => item.polyhedron)],
    topologies: added.map((item) => item.topology),
    runs: [...runs, ...added.map((item) => item.runs)],
  };
}

// The polyhedron a group of ligands makes when the scene shows its ligands and the hull is found, or null (the group draws
// nothing). Its primitive numbers are the ones SceneAssembler would give it: the scene's own plus the ones added so far.
function addedPolyhedron(
  scene: Scene,
  added: readonly Added[],
  context: {
    map: MotionMap;
    frames: readonly FrameArrays[];
    images: PointImages;
    materials: MaterialTable;
    coloring: Coloring;
  },
  { center, rule, ghost }: { center: number; rule: PolyhedronRule; ghost: boolean },
  group: Group,
): Added | null {
  const ligandPoints = drawnLigands(group, rule, context.images);
  if (ligandPoints === null) return null;
  const faces = hullAt(ligandPoints, group.runs[0].start, context.map, context.frames, context.images);
  if (faces === null) return null;
  const numbering = {
    polyhedra: scene.primitives.polyhedra.length + added.length,
    topologies: scene.topologies.length + added.length,
  };
  const solid = context.coloring.polyhedron(rule, scene.points[center].label);
  const { polyhedron, topology } = newPolyhedron(
    scene,
    numbering,
    center,
    rule,
    ligandPoints,
    faces,
    context.materials,
    ghost ? context.coloring.ghosted(solid) : solid,
  );
  return { polyhedron, topology, runs: group.runs };
}

// The centers the highlight names, as keys of their atom and image (centerKey): a polyhedron whose center is not one of them
// is a ghost, as the static compile makes it (pipeline.ts addPolyhedra).
function markedCenters(config: SceneConfig): Set<string> {
  return new Set(highlightRefs(config.highlight).map(centerKey));
}

// The key of an atom reference: its atom and its image, so "5" and "5+0_0_0" are one.
function centerKey(ref: number | string): string {
  const [atom, image] = parseSiteRef(ref);
  return `${atom}|${(image ?? [0, 0, 0]).join(",")}`;
}

// The frame-0 polyhedra that have a rule, by center: the rule is the visible one for the center's label whose name the
// compile gives this polyhedron. A polyhedron without one (a cluster, whose center is a centroid) is never listed.
function ownedByCenter(scene: Scene, config: SceneConfig, images: PointImages): Map<number, Owned[]> {
  const indexOf = pointIndexOf(scene);
  const out = new Map<number, Owned[]>();
  scene.primitives.polyhedra.forEach((polyhedron, index) => {
    const center = indexOf.get(polyhedron.center_point_id) as number;
    if (images.atom[center] < 0) return;
    const ligandCount = polyhedron.ligand_point_ids.length;
    const rule = config.polyhedra.find(
      (candidate) =>
        candidate.visible &&
        ruleNameMatches(candidate.match, candidate.center, images.siteAt(center)) &&
        polyhedronName(candidate, ligandCount) === polyhedron.name,
    );
    if (rule === undefined) return;
    const ligands = polyhedron.ligand_point_ids.map((id) => {
      const k = indexOf.get(id) as number;
      return { atom: images.atom[k], image: images.image[k] };
    });
    const key = ligandSetOf(ligands).key;
    out.set(center, [...(out.get(center) ?? []), { index, rule, key }]);
  });
  return out;
}

// The scene points that can be a center: every frame-0 polyhedron's center (an atom), and every atom point in the
// display box whose label has a visible polyhedron rule. In scene order.
function centersOf(scene: Scene, config: SceneConfig, images: PointImages, owned: Map<number, Owned[]>): number[] {
  const centers = new Set<number>(owned.keys());
  scene.points.forEach((_point, k) => {
    if (images.atom[k] < 0 || !images.inBox[k]) return;
    if (rulesForCenter(config.polyhedra, images.siteAt(k)).length > 0) centers.add(k);
  });
  return [...centers].sort((a, b) => a - b);
}

// The link partners of each atom. A link pair (i, j, S) is a partner of i at S and of j at −S; a self pair is both
// partners of its one atom.
function partnersByAtom(links: BakedPairs): Map<number, Partner[]> {
  const out = new Map<number, Partner[]>();
  const add = (atom: number, partner: Partner): void => {
    out.set(atom, [...(out.get(atom) ?? []), partner]);
  };
  for (let p = 0; p < links.i.length; p++) {
    const shift = vec3At(links.shift, p);
    add(links.i[p], { pair: p, atom: links.j[p], shift });
    add(links.j[p], { pair: p, atom: links.i[p], shift: negateShift(shift) });
  }
  return out;
}

// The ligand sets of one center under one rule, in frame order. Only the partners the rule takes (takesLigand) count. The
// frames are cut at every change of a partner's runs, so within one piece the set is the same.
function groupsOf(
  center: number,
  rule: PolyhedronRule,
  rules: PolyhedronRule[],
  partners: Map<number, Partner[]>,
  links: BakedPairs,
  run: { frames: readonly FrameArrays[]; base: ArrayLike<number> },
  images: PointImages,
): Group[] {
  const frameCount = run.frames.length;
  const centerAtom = images.atom[center];
  const centerImage = images.image[center];
  const centerSite = images.siteAt(center);
  const named = (partners.get(centerAtom) ?? []).filter((partner) =>
    takesLigand(rules, rule, centerSite, images.siteOfAtom(partner.atom)),
  );
  // The bake joins a pair by the window of every rule that names it (linkWindow). A rule whose own window is inside that one
  // keeps only the frames the pair is inside its own.
  const runsOfPartner = named.map((partner) => {
    const runs = runsOf(links, partner.pair);
    const joined = linkWindow(rules, centerSite, images.siteOfAtom(partner.atom));
    if (rule.min_distance <= joined.floor && rule.max_distance >= joined.ceiling) return runs;
    return withinOwnWindow(runs, rule, centerAtom, partner, run);
  });
  const cuts = new Set<number>([0, frameCount]);
  for (const runs of runsOfPartner) {
    for (const run of runs) {
      cuts.add(run.start);
      cuts.add(run.end);
    }
  }
  const edges = [...cuts].sort((a, b) => a - b);
  const groups = new Map<string, Group>();
  for (let e = 0; e + 1 < edges.length; e++) {
    const start = edges[e];
    const alive: Ligand[] = named.flatMap((partner, n) =>
      aliveOn(runsOfPartner[n], start) ? [{ atom: partner.atom, image: addShifts(centerImage, partner.shift) }] : [],
    );
    const { key, ligands } = ligandSetOf(alive);
    let group = groups.get(key);
    if (group === undefined) {
      group = { key, ligands, runs: [] };
      groups.set(key, group);
    }
    extendRuns(group.runs, start, edges[e + 1]);
  }
  return [...groups.values()];
}

// The frames of `runs` that the distance from the center to the partner (its image `partner.shift` when the center is at
// image 0) is inside the rule's window, as runs. Read from the frames: a pair's baked runs are for the window of every rule
// that names it. The page's frames are kept less `base` (frame 1's whole cells) and the pair's shift is not, so the base is added back.
function withinOwnWindow(
  runs: Interval[],
  rule: PolyhedronRule,
  centerAtom: number,
  partner: Partner,
  run: { frames: readonly FrameArrays[]; base: ArrayLike<number> },
): Interval[] {
  const { frames, base } = run;
  const at = centerAtom * COORDS;
  const partnerAt = partner.atom * COORDS;
  const inside: Interval[] = [];
  for (const { start, end } of runs) {
    for (let k = start; k < end; k++) {
      const { fractional, lattice } = frames[k];
      let squared = 0;
      for (let column = 0; column < COORDS; column++) {
        let component = 0;
        for (let row = 0; row < COORDS; row++) {
          const step =
            fractional[partnerAt + row] +
            base[partnerAt + row] +
            partner.shift[row] -
            fractional[at + row] -
            base[at + row];
          component += step * lattice[row][column];
        }
        squared += component * component;
      }
      const distance = Math.sqrt(squared);
      if (rule.min_distance <= distance && distance <= rule.max_distance) extendRuns(inside, k, k + 1);
    }
  }
  return inside;
}

// A ligand set: its ligands sorted by their image key, and the key of the set (the same for the same set, in any order).
function ligandSetOf(ligands: Ligand[]): { key: string; ligands: Ligand[] } {
  const keyed = ligands.map((ligand) => ({ text: imageKey(ligand.atom, ligand.image), ligand }));
  keyed.sort((a, b) => compareText(a.text, b.text));
  return { key: keyed.map((item) => item.text).join(";"), ligands: keyed.map((item) => item.ligand) };
}

// Code-unit order of two keys (the sort must not depend on the locale: the key it makes is stored).
function compareText(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

// The scene points of a group's ligands, in scene order, when the scene shows every one of them and the count is in the
// rule's coordination window. Null otherwise: the group draws nothing.
function drawnLigands(group: Group, rule: PolyhedronRule, images: PointImages): number[] | null {
  const points: number[] = [];
  for (const ligand of group.ligands) {
    const k = images.find(ligand.atom, ligand.image);
    if (k === undefined) return null;
    points.push(k);
  }
  const count = points.length;
  if (count < rule.min_coordination) return null;
  if (rule.max_coordination !== null && count > rule.max_coordination) return null;
  return points.sort((a, b) => a - b);
}

// The hull faces of the ligand points at frame `at`, wound outwards (a flat set is drawn from both sides, as
// findPolyhedra does). Null when the points have no hull (on a line).
function hullAt(
  ligandPoints: number[],
  at: number,
  map: MotionMap,
  frames: readonly FrameArrays[],
  images: PointImages,
): Triangle[] | null {
  const motionPoints: MotionPoint[] = ligandPoints.map((k) => map.points[images.motionOf[k]]);
  const out = new Float32Array(motionPoints.length * COORDS);
  pointPositions(motionPoints, frames, at, out);
  const vertices: Vec3[] = motionPoints.map((_point, n) => vec3At(out, n));
  const faces = convexHullFaces(vertices);
  if (faces.length === 0) return null;
  return isPlanar(vertices) ? withBackFaces(faces) : faces;
}

// The numbers a new primitive takes: the polyhedra and topologies the scene has before it (SceneAssembler numbers its
// primitives by how many it has when it adds one).
interface Numbering {
  polyhedra: number;
  topologies: number;
}

// A new polyhedron of a rule, with its own topology: its ligands in scene order, its faces, its material and its name
// for the ligand count.
function newPolyhedron(
  scene: Scene,
  numbering: Numbering,
  center: number,
  rule: PolyhedronRule,
  ligandPoints: number[],
  faces: Triangle[],
  materials: MaterialTable,
  color: Color,
): { polyhedron: PolyhedronPrimitive; topology: Topology } {
  const topologyId = `topo_${numbering.topologies}`;
  const pointIds = ligandPoints.map((k) => scene.points[k].id);
  const name = polyhedronName(rule, ligandPoints.length);
  return {
    polyhedron: {
      id: `poly_${numbering.polyhedra}_${name}`,
      name,
      center_point_id: scene.points[center].id,
      ligand_point_ids: pointIds,
      topology_id: topologyId,
      topology_mode: rule.topology_mode,
      material_id: materials.resolve(rule.material, color),
      per_frame_topology: rule.topology_mode === TOPOLOGY_LOCKED ? { [FIRST_FRAME]: topologyId } : null,
    },
    topology: { id: topologyId, point_ids: pointIds, faces: faces.map((face): Triangle => [...face]) },
  };
}
