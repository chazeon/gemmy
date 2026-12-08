// Dense identities used by placement and assembly. Shifts are unwrapped and may grow past the packed range.
import { type Vec3 } from "@/core/model/ids";
import { imageKey } from "./keys";
import { type AtomImage } from "./types";

export function shiftIdentity(n: Vec3, atom = 0): number | bigint {
  const [x, y, z] = n;
  if (atom < 2 ** 23 && x >= -512 && x < 512 && y >= -512 && y < 512 && z >= -512 && z < 512)
    return ((atom * 1024 + x + 512) * 1024 + y + 512) * 1024 + z + 512;
  const bits = 54n;
  const bias = 1n << 53n;
  return (((((BigInt(atom) << bits) + BigInt(x) + bias) << bits) + BigInt(y) + bias) << bits) + BigInt(z) + bias;
}

function pairIdentity(a: number, b: number): number | bigint {
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  return high < 2 ** 26 ? (high * (high + 1)) / 2 + low : (BigInt(high) << 32n) | BigInt(low);
}

export class ImageIds {
  private readonly ids = new Map<number | bigint, number>();
  private readonly images: AtomImage[] = [];
  private readonly indices: number[] = [];
  private readonly perAtom: number[] = [];
  private readonly keys: string[] = [];

  intern(atom: number, n: Vec3): number {
    const packed = shiftIdentity(n, atom);
    const found = this.ids.get(packed);
    if (found !== undefined) return found;
    const id = this.images.length;
    this.images.push({ atom, n });
    const index = this.perAtom[atom] ?? 0;
    this.indices[id] = index;
    this.perAtom[atom] = index + 1;
    this.ids.set(packed, id);
    return id;
  }

  finish(): void {
    this.ids.clear();
    this.indices.length = 0;
    this.perAtom.length = 0;
  }

  local(id: number): number {
    return this.indices[id];
  }

  at(id: number): AtomImage {
    return this.images[id];
  }

  key(id: number): string {
    this.keys[id] ??= imageKey(this.images[id]);
    return this.keys[id];
  }
}

export class ImagePairs {
  private readonly ids = new Map<number | bigint, number>();

  finish(): void {
    this.ids.clear();
  }

  intern(a: number, b: number): number {
    const key = pairIdentity(a, b);
    const known = this.ids.get(key);
    if (known !== undefined) return known;
    const id = this.ids.size;
    this.ids.set(key, id);
    return id;
  }
}
