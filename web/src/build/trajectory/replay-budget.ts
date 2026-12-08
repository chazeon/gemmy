// Accepted native frames and in-flight replay work share one byte limit.
import { type Frame } from "@/core/model/frames";
import { type ReplayRange } from "./frame-replay";
import { GzipResident } from "./gzip-resident";
export const REPLAY_BYTES = 1792 * 1024 * 1024;
const REPLAY_LANES = 2;
// Decoder scratch, the current live batch, and the fixed restart input and output.
const WORKSPACE_BYTES = 64 * 1024 * 1024;
const RESTART_BYTES = 3 * 1024 * 1024;
// Wrapped fractions and flags, plus room for packing or copying them for delivery.
const DECODED_BYTES_PER_ATOM = 64;
const NATIVE_BYTES_PER_ATOM = 24;
const DRAWING_BYTES_PER_ATOM = 6;
const IMAGE_EVENT_BYTES = 16;

type Release = () => void;
type Plan = { bytes: number; cold: boolean; start?(): void };
interface Request {
  plan(): Plan;
  admit(release: Release): void;
  fail(error: Error): void;
}

export class ReplayBudget {
  readonly resident = new GzipResident();
  private readonly queue: Request[] = [];
  private coldLanes = 0;
  private bytes = 0;
  readonly workLimit: number;

  constructor(headBytes: number) {
    // A cursor can use the rest of the budget even when the play head has a resident frame.
    this.workLimit = REPLAY_BYTES - headBytes;
  }

  keep(frames: readonly Frame[]): void {
    this.resident.keep(frames, REPLAY_BYTES - this.bytes);
  }

  takeResident({ from, to }: ReplayRange, bytes: number): { frames: Frame[]; release: Release } | undefined {
    if (this.bytes + bytes > this.workLimit || !this.resident.has(from, to)) return;
    const frames = this.resident.read(from, to);
    return { frames, release: this.claim({ bytes, cold: false }) };
  }

  async reserve(work: number | (() => Plan), signal?: AbortSignal): Promise<Release> {
    signal?.throwIfAborted();
    const plan = typeof work === "number" ? () => ({ bytes: work, cold: true }) : work;
    return new Promise((resolve, reject) => {
      const request: Request = {
        plan,
        admit: (release) => {
          signal?.removeEventListener("abort", cancel);
          resolve(release);
        },
        fail: (error) => {
          signal?.removeEventListener("abort", cancel);
          reject(error);
        },
      };
      const cancel = () => {
        this.queue.splice(this.queue.indexOf(request), 1);
        reject(signal!.reason);
        this.admit();
      };
      signal?.addEventListener("abort", cancel, { once: true });
      this.queue.push(request);
      this.admit();
    });
  }

  private admit(): void {
    let coldWaiting = false;
    for (let at = 0; at < this.queue.length; ) {
      const request = this.queue[at];
      const work = request.plan();
      if (work.bytes > this.workLimit) {
        this.queue.splice(at, 1);
        request.fail(new RangeError("The requested gzip replay exceeds the replay byte budget."));
        continue;
      }
      if (this.bytes + work.bytes > this.workLimit || (work.cold && (coldWaiting || this.coldLanes === REPLAY_LANES))) {
        coldWaiting ||= work.cold;
        at++;
        continue;
      }
      this.queue.splice(at, 1);
      request.admit(this.claim(work));
    }
  }

  private claim(work: Plan): Release {
    const lanes = Number(work.cold);
    this.coldLanes += lanes;
    this.bytes += work.bytes;
    // Borrowed frames can outlive their cache entries. The request's bytes cover those references.
    work.start?.();
    this.resident.trim(REPLAY_BYTES - this.bytes);
    return () => {
      this.coldLanes -= lanes;
      this.bytes -= work.bytes;
      this.admit();
    };
  }
}

export function replayWorkspace(atoms: number, frames: number, textBytes: number): number {
  // The inflate result, parser scratch and the WASM input can coexist. Scratch survives into the next batch.
  return RESTART_BYTES + 3 * textBytes + atoms * frames * DECODED_BYTES_PER_ATOM;
}

export function replayBytes(atoms: number, frames: number, workspace: number): number {
  return Math.max(WORKSPACE_BYTES, workspace) + replayOutputBytes(atoms, frames);
}

export function replayOutputBytes(atoms: number, frames: number): number {
  // Histories double in capacity. Include their growth copies, finalized events, and the native transfer copy.
  const historyCapacity = 2 ** Math.ceil(Math.log2(Math.max(1, frames)));
  const imageBytes = IMAGE_EVENT_BYTES * (2 * historyCapacity + frames) + 32;
  const packed = atoms * (frames * (2 * NATIVE_BYTES_PER_ATOM + DRAWING_BYTES_PER_ATOM) + imageBytes);
  return packed + 512 * frames;
}
