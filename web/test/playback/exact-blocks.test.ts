import { signal } from "@preact/signals-core";
import { describe, expect, it, vi } from "vitest";
import { addExactRange, type ExactRange } from "@/view/playback/exact-blocks";
import { createPlayback, FRAMES_PER_SECOND } from "@/view/playback/model";

const BLOCKS: readonly ExactRange[] = [
  [0, 3],
  [7, 10],
  [14, 16],
];

function run() {
  let now = 0;
  const player = createPlayback(
    () => now,
    undefined,
    () => true,
  );
  const ranges = signal(BLOCKS);
  const request = vi.fn<(frame: number, seek: boolean) => void>();
  const source = { blocks: () => ranges.value, request };
  player.frames.begin("text");
  player.frames.setExactFrames(16);
  player.frames.setReading(true);
  player.frames.setLoaded(16);
  player.setExactSource(() => source);
  player.setEndMode("loop");
  return {
    player,
    ranges,
    request,
    time: (ms: number) => {
      now = ms;
    },
  };
}

describe("exact playback blocks", () => {
  it("unites touching publications and keeps the coverage object on a replacement", () => {
    expect(addExactRange(BLOCKS, [12, 14])).toEqual([
      [0, 3],
      [7, 10],
      [12, 16],
    ]);
    expect(addExactRange(BLOCKS, [3, 7])).toEqual([
      [0, 10],
      [14, 16],
    ]);
    expect(addExactRange(BLOCKS, [7, 9])).toBe(BLOCKS);
  });

  it("starts playing read frames before any exact block arrives", () => {
    const { player, ranges, request } = run();
    ranges.value = [];
    player.play();
    player.advance(2 / FRAMES_PER_SECOND);
    expect(player.playing.value).toBe(true);
    expect(player.t.value).toBe(2);
    expect(request).toHaveBeenLastCalledWith(2, false);
  });

  it("seeks and steps directly through read gaps without jumping when exact blocks arrive", () => {
    const { player, ranges, request } = run();
    player.seek(5);
    expect(player.t.value).toBe(5);
    expect(request).toHaveBeenLastCalledWith(5, true);
    player.step(1);
    expect(player.t.value).toBe(6);
    ranges.value = [
      [0, 10],
      [14, 16],
    ];
    expect(player.t.value).toBe(6);
    player.step(-1);
    expect(player.t.value).toBe(5);
    player.frames.setLoaded(12);
    player.seek(15);
    expect(player.t.value).toBe(11);
  });

  it("replaces a pending gap request when seeking back into exact coverage", () => {
    const { player, ranges, request } = run();
    ranges.value = [[0, 3]];
    player.seek(8);
    player.seek(1);
    expect(request.mock.calls).toEqual([
      [8, true],
      [1, true],
    ]);
    expect(player.t.value).toBe(1);
  });

  it("holds at the last frame until the read ends before looping", () => {
    const { player, ranges } = run();
    ranges.value = [];
    player.seek(15);
    player.play();
    player.advance(1);
    expect(player.t.value).toBe(15);

    player.frames.setReading(false);
    player.advance(1 / FRAMES_PER_SECOND);
    expect(player.t.value).toBe(0);
  });
});
