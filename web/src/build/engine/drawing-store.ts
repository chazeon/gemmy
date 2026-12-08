import { type Frame } from "@/core/model/frames";

// The presenter samples static and streamed coordinates through the same frame interface.
export interface DrawingStore {
  readonly length: number;
  readonly firstAvailable: number;
  at(k: number): Frame;
  has(k: number): boolean;
  nearest(k: number): number;
  follow(k: number, playing: boolean): void;
  failed(center: number): void;
}

// Static layouts have one coordinate frame. A layout used only for records can omit it.
export function drawingFrame(frame?: Frame): DrawingStore {
  return {
    length: frame === undefined ? 0 : 1,
    firstAvailable: 0,
    at(k) {
      if (k === 0 && frame !== undefined) return frame;
      throw new Error(`Drawing frame ${k + 1} is outside the loaded window.`);
    },
    has: (k) => k === 0 && frame !== undefined,
    nearest: (k) => k,
    follow() {},
    failed() {},
  };
}
