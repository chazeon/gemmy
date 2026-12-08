// The layout's buffers as the geometry's attributes (phase-4 contract R49.2). A buffer is bound over the layout's whole store, so it is
// a new GPU buffer (uploaded whole) only when an append ran out of room and the store was made again, which doubles it. Otherwise
// the buffer is the same, and what a delta appended or the visibility wrote is uploaded as the dirty spans the growable kept: an
// install by differences costs the numbers it adds. The bytes sent are counted in `uploads` (view/render/placement.ts).
import {
  BufferAttribute,
  type BufferGeometry,
  InstancedBufferAttribute,
  InstancedInterleavedBuffer,
  InterleavedBuffer,
  InterleavedBufferAttribute,
} from "three";
import { type Growable } from "@/core/lib/growable";
import { uploads } from "@/view/render/placement";

const FLOAT_BYTES = 4;

// What both kinds of buffer give: the array they hold, and the calls that upload a span of it.
interface Uploadable {
  array: ArrayLike<number>;
  needsUpdate: boolean;
  addUpdateRange(start: number, count: number): void;
}

// The buffer over a growable's store: the one already there when it is over the same store, with the span written since uploaded;
// else a new one made over the store, which is uploaded whole when it is first drawn.
function synced<B extends Uploadable>(
  growable: Growable<Float32Array>,
  current: B | undefined,
  make: (array: Float32Array) => B,
): B {
  const store = growable.storage();
  const dirty = growable.takeDirty();
  if (current === undefined || current.array !== store) {
    uploads.bytes += store.byteLength;
    return make(store);
  }
  for (const span of dirty) {
    current.addUpdateRange(span.from, span.to - span.from);
    current.needsUpdate = true;
    uploads.bytes += (span.to - span.from) * FLOAT_BYTES;
  }
  return current;
}

// One of the interleaved attributes of a buffer: where it starts in each element, and its width.
export interface Interleaved {
  name: string;
  offset: number;
  size: number;
}

// Binds a growable as interleaved attributes of a geometry: one buffer of `stride` numbers an element, the named attributes cut out
// of it. An instanced buffer (one element an instance) steps once an instance.
export function bindInterleaved(
  geometry: BufferGeometry,
  growable: Growable<Float32Array>,
  spec: { stride: number; instanced: boolean; attributes: Interleaved[] },
): void {
  const { stride, instanced, attributes } = spec;
  const first = geometry.getAttribute(attributes[0].name) as InterleavedBufferAttribute | undefined;
  const buffer = synced(growable, first?.data, (array) =>
    instanced ? new InstancedInterleavedBuffer(array, stride, 1) : new InterleavedBuffer(array, stride),
  );
  if (buffer === first?.data) return;
  if (instanced) instanceCapacityChanged(geometry);
  for (const { name, offset, size } of attributes) {
    geometry.setAttribute(name, new InterleavedBufferAttribute(buffer, size, offset));
  }
}

// Binds a growable as one attribute of a geometry, `size` numbers a vertex (or an instance, when instanced).
export function bindAttribute(
  geometry: BufferGeometry,
  growable: Growable<Float32Array>,
  spec: { name: string; size: number; instanced: boolean },
): void {
  const { name, size, instanced } = spec;
  const current = geometry.getAttribute(name) as BufferAttribute | undefined;
  const attribute = synced(growable, current, (array) =>
    instanced ? new InstancedBufferAttribute(array, size) : new BufferAttribute(array, size),
  );
  if (attribute !== current) {
    if (spec.instanced) instanceCapacityChanged(geometry);
    geometry.setAttribute(name, attribute);
  }
}

// Three r160 caches the first instanced attribute's capacity when it binds a VAO. Growing a layout replaces that buffer
// without replacing its geometry, so let the next bind read the new capacity.
function instanceCapacityChanged(geometry: BufferGeometry): void {
  delete (geometry as BufferGeometry & { _maxInstanceCount?: number })._maxInstanceCount;
}
