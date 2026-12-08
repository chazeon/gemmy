// Bind the sampled frames and inject texture placement into mesh programs.
import { DataTexture, FloatType, Matrix3, NearestFilter, RGBAFormat, Vector3 } from "three";
import { type SampleFrames } from "@/build/engine/run-types";
import { sampledCell } from "@/build/engine/sample";
import { type AtomImage, type CommittedSample } from "@/build/engine/types";
import { type Frame } from "@/core/model/frames";
import { type SlotLayout } from "@/view/draw-data/slot-types";
import {
  COMMON,
  EDGE,
  EDGE_REPLACEMENTS,
  INSTANCE,
  SOLID,
  TEXTURE_WIDTH,
  TOON_INSTANCE_REPLACEMENTS,
  TOON_SOLID_REPLACEMENTS,
} from "./placement-glsl";

const TEXEL_FLOATS = 4;
const FLOAT_BYTES = 4;
const LATTICE_NUMBERS = 9;

// Upload counts read by the benchmarks.
export const uploads = { bytes: 0, textures: 0 };

export const placementUniforms = {
  gemFrameA: { value: emptyTexture() },
  gemFrameB: { value: emptyTexture() },
  gemAlpha: { value: 0 },
  gemLattice: { value: new Matrix3() },
  gemTranslation: { value: new Vector3() },
  gemAtomCount: { value: 0 },
};

function emptyTexture(): DataTexture {
  return texture(new Float32Array(TEXEL_FLOATS), { width: 1, rows: 1 });
}

function texture(data: Float32Array, { width, rows }: { width: number; rows: number }): DataTexture {
  const made = new DataTexture(data, width, rows, RGBAFormat, FloatType);
  made.minFilter = NearestFilter;
  made.magFilter = NearestFilter;
  made.generateMipmaps = false;
  made.needsUpdate = true;
  return made;
}

// A held frame includes the layout's centroid table: replacement layouts may have the same number of other centroids.
// The table grows in place, so its length is also part of the key.
interface Held {
  texture: DataTexture;
  data: Float32Array;
  frame: Frame | null;
  centroids: SlotLayout["centroids"] | null;
  centroidCount: number;
  used: number;
}

const held: Held[] = [0, 1].map(() => ({
  texture: emptyTexture(),
  data: new Float32Array(TEXEL_FLOATS),
  frame: null,
  centroids: null,
  centroidCount: 0,
  used: 0,
}));
let clock = 0;

// The texture of a frame: the one that holds it, or the least recently used other than `keep`, filled with it.
function textureOf(layout: SlotLayout, frame: Frame, keep: Held | null): Held {
  const centroids = layout.centroids.length === 0 ? null : layout.centroids;
  const holder = held.find(
    (candidate) =>
      candidate.frame === frame &&
      candidate.centroids === centroids &&
      candidate.centroidCount === layout.centroids.length,
  );
  const oldest = held[0].used <= held[1].used ? held[0] : held[1];
  const slot = holder ?? (keep === null ? oldest : held[0] === keep ? held[1] : held[0]);
  slot.used = ++clock;
  if (holder === undefined) fill(layout, frame, slot);
  return slot;
}

function writeTexels(layout: SlotLayout, frame: Frame, data: Float32Array): void {
  const { fractions, imageFlags } = frame.positions;
  const atoms = fractions.length / 3;
  for (let atom = 0; atom < atoms; atom++) {
    const at = TEXEL_FLOATS * atom;
    data[at] = fractions[3 * atom] + imageFlags[3 * atom];
    data[at + 1] = fractions[3 * atom + 1] + imageFlags[3 * atom + 1];
    data[at + 2] = fractions[3 * atom + 2] + imageFlags[3 * atom + 2];
  }
  layout.centroids.forEach((centroid, index) => {
    const at = TEXEL_FLOATS * (atoms + index);
    data.fill(0, at, at + 3);
    for (const member of centroid.members) {
      const { atom, n } = layout.points[member].image as AtomImage;
      for (let axis = 0; axis < 3; axis++) {
        data[at + axis] +=
          (fractions[3 * atom + axis] + imageFlags[3 * atom + axis] + n[axis]) / centroid.members.length;
      }
    }
  });
}

// Fills a held texture with a frame. The texture is made again when the frame has more texels than its rows hold.
function fill(layout: SlotLayout, frame: Frame, slot: Held): void {
  const atoms = frame.positions.fractions.length / 3;
  const rows = Math.ceil((atoms + layout.centroids.length) / TEXTURE_WIDTH);
  if (slot.data.length !== rows * TEXTURE_WIDTH * TEXEL_FLOATS) {
    slot.texture.dispose();
    slot.data = new Float32Array(rows * TEXTURE_WIDTH * TEXEL_FLOATS);
    slot.texture = texture(slot.data, { width: TEXTURE_WIDTH, rows });
  }
  writeTexels(layout, frame, slot.data);
  slot.frame = frame;
  slot.centroids = layout.centroids.length === 0 ? null : layout.centroids;
  slot.centroidCount = layout.centroids.length;
  slot.texture.needsUpdate = true;
  uploads.bytes += slot.data.length * FLOAT_BYTES;
  uploads.textures += 1;
}

// What a frame binds: the layout, the run's frames and the committed sample.
export interface Binding {
  layout: SlotLayout;
  frames: SampleFrames;
  sample: CommittedSample;
}

export function bindFrames({ layout, frames, sample }: Binding): void {
  const { k, alphaEff } = sample;
  const cell = sampledCell(layout.run, sample, frames);
  const from = textureOf(layout, frames.at(k)!, null);
  const to = alphaEff === 0 ? from : textureOf(layout, frames.at(k + 1)!, from);
  placementUniforms.gemFrameA.value = from.texture;
  placementUniforms.gemFrameB.value = to.texture;
  placementUniforms.gemAlpha.value = alphaEff;
  for (let i = 0; i < LATTICE_NUMBERS; i++) placementUniforms.gemLattice.value.elements[i] = cell.lattice[i];
  placementUniforms.gemTranslation.value.set(...cell.translation);
  placementUniforms.gemAtomCount.value = frames.at(k)!.positions.fractions.length / 3;
}

// The part of three's compiled shader the placement edits: its uniforms and its vertex source.
interface Shader {
  uniforms: Record<string, unknown>;
  vertexShader: string;
}

interface Placement {
  declarations: string;
  replacements: [string, string][];
}

function inject(shader: Shader, { declarations, replacements }: Placement): void {
  Object.assign(shader.uniforms, placementUniforms);
  let source = shader.vertexShader;
  for (const [token, code] of replacements) source = source.replace(token, code);
  shader.vertexShader = `${COMMON}${declarations}${source}`;
}

export const INSTANCE_PLACEMENT: Placement = { declarations: INSTANCE, replacements: TOON_INSTANCE_REPLACEMENTS };
export const SOLID_PLACEMENT: Placement = { declarations: SOLID, replacements: TOON_SOLID_REPLACEMENTS };
export const EDGE_PLACEMENT: Placement = { declarations: EDGE, replacements: EDGE_REPLACEMENTS };

// The compile hook of a placed built-in material, and the cache key that keeps its program apart from the plain one.
export function placedBy(name: string, placement: Placement) {
  return {
    onBeforeCompile: (shader: Shader) => inject(shader, placement),
    customProgramCacheKey: () => `gem-${name}`,
  };
}
