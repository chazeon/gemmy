import { type RunAtom } from "@/build/engine/run-types";

// Provenance can change while the same site key stays alive, for example
// when a previously placed image falls outside the box and a hull still uses it.
export interface SiteBringers {
  polyhedra: number[];
  bonds: number[];
  shell: boolean;
}

export type SitePayload = RunAtom["segments"][number]["payload"] & { bringers?: SiteBringers };

export function withoutBringers<T extends { bringers?: SiteBringers }>(point: T): Omit<T, "bringers"> {
  const { bringers: _bringers, ...output } = point;
  return output;
}
