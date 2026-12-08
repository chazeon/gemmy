// The scene keys and entities (phase-4 contract §6.2): the instance key, the entity and the ordered members of each
// primitive, built from atom images. Pure functions; the grammar they make is scene.ts's.
import { type AtomImage, type ImageKey } from "./types";

// An instance key and its entity (§6.2): the key is unique per collection, the entity is shared by copies and epochs.
export interface Keyed {
  key: string;
  entity: string;
}

// A bond's two endpoints in canonical order, with its keys.
export interface BondKeys extends Keyed {
  ends: [AtomImage, AtomImage];
}

// A cluster's or ring's members in canonical order, with its keys. The topology's points follow these members.
export interface MemberKeys extends Keyed {
  members: AtomImage[];
}

// "<atom>@<n0>,<n1>,<n2>"
export function imageKey(image: AtomImage): ImageKey {
  const [n0, n1, n2] = image.n;
  return `${image.atom}@${n0},${n1},${n2}`;
}

// By atom, then the shift n lexicographically.
export function compareImages(a: AtomImage, b: AtomImage): number {
  if (a.atom !== b.atom) return a.atom - b.atom;
  for (let i = 0; i < 3; i++) {
    if (a.n[i] !== b.n[i]) return a.n[i] - b.n[i];
  }
  return 0;
}

// Two endpoints in the smaller-first order. For a self-image pair, S = n_b - n_a has a positive first nonzero
// component exactly when n_b > n_a lexicographically, so the same comparison gives §6.2's rule for both cases.
// The entity's shift is S = n_B - n_A of the ordered pair.
export function bondKeys(a: AtomImage, b: AtomImage, rule: number): BondKeys {
  const [first, second] = compareImages(a, b) <= 0 ? [a, b] : [b, a];
  const shift = [0, 1, 2].map((i) => second.n[i] - first.n[i]);
  return {
    ends: [first, second],
    key: `${imageKey(first)}|${imageKey(second)}|${rule}`,
    entity: `${first.atom}|${second.atom}|${shift.join(",")}|${rule}`,
  };
}

// The run uses the relative ligand images and oriented triangle set. A structure uses 0 for both.
export function polyhedronKeys(center: AtomImage, rule: number, epoch: string, hull: string): Keyed {
  return {
    key: `${imageKey(center)}|${rule}|${epoch}|${hull}`,
    entity: `${center.atom}|${rule}`,
  };
}

// A cluster's members sorted by image.
export function clusterKeys(rule: number, members: AtomImage[]): MemberKeys {
  return keysOfMembers(rule, orderedCluster(members));
}

// A ring's members in cycle order: `cycle` lists them so that each is next to the next, and the last next to the
// first, in any start and direction. The order starts at the smallest image and goes toward the smaller of its two
// neighbors.
export function ringKeys(rule: number, cycle: AtomImage[]): MemberKeys {
  return keysOfMembers(rule, orderedRing(cycle));
}

export function orderedCluster(members: AtomImage[]): AtomImage[] {
  return [...members].sort(compareImages);
}

export function orderedRing(cycle: AtomImage[]): AtomImage[] {
  const n = cycle.length;
  let start = 0;
  for (let i = 1; i < n; i++) {
    if (compareImages(cycle[i], cycle[start]) < 0) start = i;
  }
  const forward = compareImages(cycle[(start + 1) % n], cycle[(start - 1 + n) % n]) <= 0;
  const members = Array.from({ length: n }, (_, i) => (forward ? cycle[(start + i) % n] : cycle[(start - i + n) % n]));
  return members;
}

// The topology of a polyhedron or cluster: "t:" plus its owner's instance key.
export function topologyKey(ownerKey: string): string {
  return `t:${ownerKey}`;
}

// An arrow's start image and its shell group's index (§4.1).
export function arrowKeys(start: AtomImage, group: number): Keyed {
  return {
    key: `${imageKey(start)}|${group}`,
    entity: `${start.atom}|${group}`,
  };
}

export function keysOfMembers(rule: number, members: AtomImage[]): MemberKeys {
  return {
    members,
    key: [rule, ...members.map(imageKey)].join("|"),
    entity: `${rule}|${shiftedMembers(members).map(imageKey).join("|")}`,
  };
}

// The members shifted so the smallest atom has n = 0. When that atom occurs more than once, each occurrence is tried
// and the smallest list (element by element, by compareImages) is kept.
function shiftedMembers(members: AtomImage[]): AtomImage[] {
  const lowest = Math.min(...members.map((m) => m.atom));
  let best: AtomImage[] | null = null;
  for (const origin of members) {
    if (origin.atom !== lowest) continue;
    const shifted = members.map((m) => ({
      atom: m.atom,
      n: [m.n[0] - origin.n[0], m.n[1] - origin.n[1], m.n[2] - origin.n[2]] as AtomImage["n"],
    }));
    if (best === null || compareLists(shifted, best) < 0) best = shifted;
  }
  return best as AtomImage[];
}

function compareLists(a: AtomImage[], b: AtomImage[]): number {
  for (let i = 0; i < a.length; i++) {
    const c = compareImages(a[i], b[i]);
    if (c !== 0) return c;
  }
  return 0;
}
