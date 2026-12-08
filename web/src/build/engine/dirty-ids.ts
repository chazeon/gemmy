import { grown } from "./machines/grow";

// A stage's input queue. Several transitions can name one id in a frame.
export class DirtyIds {
  private marked = new Uint8Array(64);
  private readonly ids: number[] = [];
  private count = 0;
  touched = 0;

  release(): void {
    this.marked = new Uint8Array(0);
    this.ids.length = 0;
  }

  add(id: number): void {
    if (id >= this.marked.length) this.marked = grown(this.marked, id + 1);
    if (this.marked[id]) return;
    this.marked[id] = 1;
    this.ids[this.count++] = id;
  }

  drain(read: (id: number) => void): void {
    this.touched += this.count;
    for (let at = 0; at < this.count; at++) {
      const id = this.ids[at];
      this.marked[id] = 0;
      read(id);
    }
    this.count = 0;
  }
}
