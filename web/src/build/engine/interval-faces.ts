// Each occurrence contributes one packed face table, shared by all translated copies of its topology.
import { type Face } from "@/core/model/scene";
import { grown } from "./machines/grow";
import { type Occurrence } from "./run-epochs";

interface FaceRange {
  start: number;
  count: number;
}

export class FaceTables {
  private readonly ranges = new WeakMap<Occurrence, FaceRange>();
  private values = new Uint8Array(1024);
  private used = 0;
  private expanded = new Map<FaceRange, Face[]>();

  of(occurrence: Occurrence): FaceRange {
    const known = this.ranges.get(occurrence);
    if (known !== undefined) return known;
    const start = this.used;
    const count = occurrence.faces.length;
    for (const [x, y, z] of occurrence.faces) {
      this.append(x);
      this.append(y);
      this.append(z);
    }
    const range = { start, count };
    this.ranges.set(occurrence, range);
    return range;
  }

  // A corner index below 128 takes one byte. Larger indices use base-128 continuation bytes.
  private append(index: number): void {
    const needed = this.used + 5;
    if (needed > this.values.length) this.values = grown(this.values, needed);
    while (index >= 128) {
      this.values[this.used++] = (index & 127) | 128;
      index >>>= 7;
    }
    this.values[this.used++] = index;
  }

  wire(payload: object): object {
    if (!("faceRange" in payload)) return payload;
    const { faceRange, ...base } = payload;
    const range = faceRange as FaceRange;
    let faces = this.expanded.get(range);
    if (faces === undefined) {
      const { start, count } = range;
      let at = start;
      const read = (): number => {
        let byte = this.values[at++];
        let index = byte & 127;
        for (let shift = 7; byte >= 128; shift += 7) {
          byte = this.values[at++];
          index += (byte & 127) * 2 ** shift;
        }
        return index;
      };
      faces = new Array<Face>(count);
      for (let i = 0; i < count; i++) faces[i] = [read(), read(), read()];
      this.expanded.set(range, faces);
    }
    return { ...base, faces };
  }

  releaseWire(): void {
    this.expanded = new Map();
  }
}
