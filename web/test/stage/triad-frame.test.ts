import { signal } from "@preact/signals-core";
import { expect, it, vi } from "vitest";
import { theme } from "@/view/page/theme";

const reads = vi.hoisted(() => ({ color: vi.fn(() => "#ffffff"), font: vi.fn(() => "sans-serif") }));
vi.mock("@/view/camera/rig", () => ({ stage: { clientWidth: 320, clientHeight: 180 } }));
vi.mock("@/view/page/capture", () => ({ captureMode: false }));
vi.mock("@/view/page/theme", () => ({ theme: signal("light"), systemDark: signal(false) }));
vi.mock("@/view/render/draw", () => ({ colorVar: reads.color, cssVar: reads.font, MAX_PIXEL_RATIO: 2 }));

it("does not resize the live canvas or read CSS on every frame", async () => {
  const ctx = { setTransform: vi.fn(), clearRect: vi.fn(), save() {}, restore() {}, fillText: vi.fn() };
  let width = 0;
  let height = 0;
  const writeWidth = vi.fn((value: number) => {
    width = value;
  });
  const writeHeight = vi.fn((value: number) => {
    height = value;
  });
  const canvas = {
    get width() {
      return width;
    },
    set width(value: number) {
      writeWidth(value);
    },
    get height() {
      return height;
    },
    set height(value: number) {
      writeHeight(value);
    },
    style: { width: "", height: "" },
    getContext: () => ctx,
  };
  vi.stubGlobal("document", {
    getElementById: () => canvas,
    fonts: { add() {}, load: () => Promise.resolve() },
  });
  vi.stubGlobal("FontFace", class {});
  vi.stubGlobal("window", { devicePixelRatio: 2 });
  try {
    const { drawLiveTriad } = await import("@/view/render/triad");
    for (let frame = 0; frame < 120; frame++) drawLiveTriad(0);
    expect(ctx.clearRect).toHaveBeenCalledTimes(120);
    expect(ctx.fillText).toHaveBeenCalledTimes(360);
    expect(writeWidth).toHaveBeenCalledExactlyOnceWith(640);
    expect(writeHeight).toHaveBeenCalledExactlyOnceWith(360);
    expect(reads.color).toHaveBeenCalledOnce();
    expect(reads.font).toHaveBeenCalledOnce();
    theme.value = "dark";
    window.devicePixelRatio = 1;
    drawLiveTriad(0);
    expect(writeWidth.mock.calls).toEqual([[640], [320]]);
    expect(writeHeight.mock.calls).toEqual([[360], [180]]);
    expect(reads.color).toHaveBeenCalledTimes(2);
    expect(reads.font).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
