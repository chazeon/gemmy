import { expect, it } from "vitest";
import { RangeDelivery } from "@/build/motion/range-delivery";

it("keeps completed pieces in their lanes while the page installs the head first", () => {
  const delivery = new RangeDelivery({ pieces: 2, bytes: 10 });
  const signal = new AbortController().signal;
  const buffered = new Map<number, { bytes: number; done: () => void }>();
  const held = [
    [0, 64],
    [128, 192],
  ];
  const installed: number[] = [];
  let peakBytes = 0;
  let peakPieces = 0;
  function ready(lane: number, from: number, bytes: number) {
    delivery.offer({ from, to: from + 64, bytes }, signal, (done) => {
      held[lane].splice(held[lane].indexOf(from), 1);
      buffered.set(from, { bytes, done: done! });
      peakPieces = Math.max(peakPieces, buffered.size);
      peakBytes = Math.max(
        peakBytes,
        [...buffered.values()].reduce((sum, piece) => sum + piece.bytes, 0),
      );
    });
  }
  function install(from: number) {
    const { done } = buffered.get(from)!;
    buffered.delete(from);
    installed.push(from);
    done();
  }
  delivery.prefer(130, "install");
  ready(0, 0, 5);
  ready(0, 64, 5);
  expect(buffered.size).toBe(0);
  ready(1, 128, 8);
  ready(1, 192, 6);
  expect([...buffered.keys()]).toEqual([128]);
  expect(held).toEqual([[0, 64], [192]]);

  install(128);
  expect([...buffered.keys()]).toEqual([192]);
  install(192);
  expect([...buffered.keys()]).toEqual([0, 64]);
  install(0);
  install(64);
  expect(installed).toEqual([128, 192, 0, 64]);
  expect(held).toEqual([[], []]);
  expect(peakBytes).toBe(10);
  expect(peakPieces).toBe(2);
});
