// The player bar: a trajectory's play and pause, the slider over the whole run, the frame readout and the speed menu, in one
// island at the bottom center (docs/ui.md, "Player bar"). The state is the signals of view/playback/model.ts; the bar hides itself
// with no trajectory, and its placement and width are in style.css (#player-bar, the phone rules included).
import { Loader2, Pause, Play, RedoDot, UndoDot } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, type PointerEvent, useEffect, useLayoutEffect, useRef } from "react";
import { Button } from "@/app/react/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/app/react/ui/dropdown-menu";
import { SHORTCUT } from "@/app/shell/keyboard";
import { framePending, readoutFrame } from "@/app/stage/presenter";
import { clamp } from "@/core/geom/numbers";
import { type ExactRange } from "@/view/playback/exact-blocks";
import { lastFrame } from "@/view/playback/head";
import { type Direction, frameWindow, playback, SPEEDS, type Supply } from "@/view/playback/model";
import { mutedDigits, padFrame, replacedDigits } from "@/view/playback/readout-gate";
import { stageQuality } from "@/view/render/stage-quality";
import { usePlacement } from "./bar-placement";
import { Divider } from "./group";
import { ICON } from "./icons";
import { GAP } from "./placement";
import { TipButton } from "./tip";
import { usePopup } from "./use-popup";
import { useSignal } from "./use-signal";

// A press or drag puts the head on the nearest whole frame, so the bar never shows a time between frames.
const nearestFrame = (time: number) => Math.round(time);
// The frames a Page Up or Page Down on the slider moves the head.
const PAGE_FRAMES = 10;
// A held step button repeats after REPEAT_DELAY_MS, then every REPEAT_MS, as a held key does.
const REPEAT_DELAY_MS = 400;
const REPEAT_MS = 80;
// The arrows on the focused thumb step a frame: Left and Down back, Right and Up forward.
const STEP_KEYS: Record<string, Direction> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 };

// The slider's top: the last frame. A one-frame file has no span to share, so its top is 1 and the head sits at 0.
function sliderTop(frameCount: number): number {
  return Math.max(lastFrame(frameCount), 1);
}

// The part of the run that has arrived, as a percentage: the last loaded frame over the slider's top.
function loadedPercent(supply: Supply): number {
  return clamp((supply.loaded - 1) / sliderTop(supply.count), 0, 1) * 100;
}

// The play button. While the first frames are read it is disabled and shows a spinner in the play icon's place (the spinner
// turns, except under reduced motion, where it stays still).
function PlayButton() {
  const playing = useSignal(playback.playing);
  const loading = useSignal(playback.loading);
  const label = loading ? "Loading frames…" : playing ? "Pause" : "Play";
  return (
    <TipButton
      data-player="play"
      variant="ghost"
      size="icon"
      aria-label={label}
      aria-busy={loading}
      tip={label}
      shortcut={loading ? undefined : SHORTCUT.play}
      disabled={loading}
      onClick={() => playback.toggle()}
    >
      {/* The heavy control by weight: a filled glyph, a little larger than the steps' outline glyphs. */}
      {loading ? (
        <Loader2 {...ICON} size={18} className="animate-spin motion-reduce:animate-none" />
      ) : playing ? (
        <Pause {...ICON} size={18} fill="currentColor" />
      ) : (
        <Play {...ICON} size={18} fill="currentColor" />
      )}
    </TipButton>
  );
}

// A step button: a click steps one frame. Held, it repeats after a short delay, as a held key does, and a press that
// has repeated does not also step on its release. It is disabled at the ends: before the first frame, and past the last
// frame that has arrived (the last frame once the file is read), and while the first frames load. The ends are the store's
// signals (atEnd).
function StepButton({ direction }: { direction: Direction }) {
  const atEnd = useSignal(playback.atEnd(direction));
  const loading = useSignal(playback.loading);
  const timer = useRef<number | undefined>(undefined);
  const repeated = useRef(false);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const stop = () => window.clearTimeout(timer.current);
  // Each repeat reads the store, not the render, so a repeat never steps past the end the store knows.
  const repeat = () => {
    if (playback.atEnd(direction).peek()) return;
    repeated.current = true;
    playback.step(direction);
    timer.current = window.setTimeout(repeat, REPEAT_MS);
  };
  const label = direction < 0 ? "Previous frame" : "Next frame";
  const Icon = direction < 0 ? UndoDot : RedoDot;
  return (
    <TipButton
      data-player={direction < 0 ? "step-back" : "step-forward"}
      variant="ghost"
      size="icon"
      aria-label={label}
      tip={label}
      className="size-6 pointer-coarse:size-9 text-muted-foreground hover:text-foreground focus-visible:text-foreground"
      shortcut={direction < 0 ? SHORTCUT.stepBack : SHORTCUT.stepForward}
      disabled={atEnd || loading}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        repeated.current = false;
        timer.current = window.setTimeout(repeat, REPEAT_DELAY_MS);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onClick={() => {
        if (repeated.current) {
          repeated.current = false;
          return;
        }
        playback.step(direction);
      }}
    >
      <Icon size={13} strokeWidth={1.75} />
    </TipButton>
  );
}

function thumbKey(event: KeyboardEvent<HTMLElement>, top: number): void {
  if (Object.hasOwn(STEP_KEYS, event.key)) playback.step(STEP_KEYS[event.key], true);
  else if (event.key === "PageUp" || event.key === "PageDown")
    playback.seek(nearestFrame(playback.t.peek()) + (event.key === "PageUp" ? PAGE_FRAMES : -PAGE_FRAMES), true);
  else if (event.key === "Home" || event.key === "End") playback.seek(event.key === "Home" ? 0 : top, true);
  else return;
  event.preventDefault();
}

// The line is visible on hover, during a grab, on keyboard focus, and on touch.
const PLAYHEAD_SHAPE = "absolute h-4 w-[3px] rounded-[1.5px] border-0 bg-foreground";
// The grab area: the thumb's ::before, 19 px wide and 36 px tall (37 px wide on a coarse pointer), so the thumb's own box,
// which Radix measures for its ends, stays 3 px wide. The grabbing hand while the pointer is down.
const PLAYHEAD_GRAB =
  "cursor-grab active:cursor-grabbing before:absolute before:-inset-x-2 before:-inset-y-[10px] before:content-[''] pointer-coarse:before:-inset-x-[17px]";
// While the pointer is down on the slider the line is a little wider and taller, with the halo at a higher strength.
const PLAYHEAD_PRESSED =
  "group-active/slider:w-1 group-active/slider:h-5 group-active/slider:shadow-[0_0_0_1px_var(--bar),0_0_6px_var(--playhead-halo-strong)]";
const PLAYHEAD_MOTION = "transition-[width,height,box-shadow] duration-100 motion-reduce:transition-none";
// At rest: the ring of the bar's surface and the soft shadow (style.css, --playhead-shadow).
const PLAYHEAD_REST = "shadow-[0_0_0_1px_var(--bar),0_0_4px_var(--playhead-shadow)] hover:ring-0";
// Shown on hover, on the slider's pointer, on its keyboard focus and always on a touch screen (no hover there).
const PLAYHEAD_SHOWN =
  "opacity-0 transition-opacity duration-150 motion-reduce:transition-none group-hover/bar:opacity-100 group-hover/slider:opacity-100 group-active/slider:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100";
const PLAYHEAD = [PLAYHEAD_SHAPE, PLAYHEAD_GRAB, PLAYHEAD_PRESSED, PLAYHEAD_MOTION, PLAYHEAD_REST, PLAYHEAD_SHOWN].join(
  " ",
);

interface Grab {
  pointer: number;
  x: number;
  t: number;
  framesPerPixel: number;
  playing: boolean;
}

// A frame occupies half a step on either side, including a singleton exact block.
function exactTrack(ranges: readonly ExactRange[], loaded: number, top: number): string {
  const percent = (time: number) => `${clamp(time / top, 0, 1) * 100}%`;
  const muted = "var(--color-muted)";
  const buffered = "var(--buffered)";
  const exact = "var(--buffered-exact)";
  const end = percent(loaded - 0.5);
  const stops = [`${buffered} 0%`];
  for (const [from, to] of ranges) {
    if (from >= loaded) break;
    const left = percent(from - 0.5);
    const right = percent(Math.min(to, loaded) - 0.5);
    stops.push(`${buffered} ${left}`, `${exact} ${left} ${right}`, `${buffered} ${right}`);
  }
  return `linear-gradient(to right, ${stops.join(", ")}, ${buffered} ${end}, ${muted} ${end} 100%)`;
}

function RunSlider() {
  const supply = useSignal(playback.supply);
  const loading = useSignal(playback.loading);
  const exact = useSignal(playback.exactRanges);
  const range = useSignal(frameWindow);
  const top = sliderTop(supply.count);
  const rail = useRef<HTMLSpanElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  const grab = useRef<Grab | null>(null);

  // Only the thumb and played fill follow the fractional clock.
  useLayoutEffect(
    () =>
      playback.t.subscribe((t) => {
        rail.current?.style.setProperty("--head", `${100 * clamp(t / top, 0, 1)}%`);
        thumb.current?.setAttribute("aria-valuenow", String(nearestFrame(clamp(t, 0, top))));
      }),
    [top],
  );

  const buffered = {
    "--track-background": exact === null ? undefined : exactTrack(exact, supply.loaded, top),
    "--window-start": `${range === null ? 0 : (100 * range.first) / top}%`,
    "--window-end": `${range === null ? loadedPercent(supply) : (100 * (range.last - 1)) / top}%`,
  } as CSSProperties;
  const release = (event: PointerEvent<HTMLSpanElement>) => {
    const held = grab.current;
    if (held?.pointer !== event.pointerId) return;
    grab.current = null;
    stageQuality.release(performance.now());
    playback.release();
    if (held.playing) playback.resume();
  };
  return (
    <span
      ref={rail}
      data-player="slider"
      data-disabled={loading || undefined}
      className="group/slider relative flex min-w-0 flex-1 mx-1 h-9 items-center touch-none select-none cursor-pointer data-[disabled]:opacity-50"
      style={buffered}
      onPointerDown={(event) => {
        if (loading || event.button !== 0 || grab.current !== null) return;
        const { left, width } = event.currentTarget.getBoundingClientRect();
        const fromThumb = thumb.current?.contains(event.target as Node);
        const t = fromThumb ? playback.t.peek() : ((event.clientX - left) * top) / width;
        grab.current = {
          pointer: event.pointerId,
          x: event.clientX,
          t,
          framesPerPixel: top / width,
          playing: playback.playing.peek(),
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        thumb.current?.focus({ preventScroll: true });
        playback.pause();
        playback.press();
        stageQuality.press(performance.now());
        if (!fromThumb) playback.seek(nearestFrame(t), true);
      }}
      onPointerMove={(event) => {
        const held = grab.current;
        if (held?.pointer === event.pointerId)
          playback.seek(nearestFrame(held.t + (event.clientX - held.x) * held.framesPerPixel), true);
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
    >
      <span
        data-slot="slider-track"
        className={`relative grow h-1.5 overflow-hidden rounded-full ${
          exact === null
            ? "bg-[linear-gradient(to_right,var(--color-muted)_var(--window-start),var(--buffered)_var(--window-start),var(--buffered)_var(--window-end),var(--color-muted)_var(--window-end))]"
            : "[background-image:var(--track-background)]"
        }`}
      >
        <span data-slot="slider-range" className="absolute inset-y-0 left-0 w-[var(--head)] bg-primary" />
      </span>
      <span
        ref={thumb}
        data-slot="slider-thumb"
        role="slider"
        aria-label="Frame"
        aria-valuemin={0}
        aria-valuemax={top}
        aria-valuenow={nearestFrame(clamp(playback.t.peek(), 0, top))}
        aria-disabled={loading}
        tabIndex={loading ? -1 : 0}
        className={`${PLAYHEAD} left-[clamp(1.5px,var(--head),calc(100%_-_1.5px))] top-1/2 -translate-1/2 focus-visible:outline-hidden focus-visible:ring-4 focus-visible:ring-ring/50`}
        onKeyDown={(event) => {
          if (!loading) thumbKey(event, top);
        }}
      />
    </span>
  );
}

// The frame readout's label, which a screen reader reads and the title shows on hover: "Frame k of N" (about N while the file
// is still read), plus the file's timestep when it has one. While the first frames load there is no N yet.
function frameLabel(supply: Supply, frame: number, timestep: number | null, loading: boolean): string {
  if (loading) return `Frame ${frame}, loading frames`;
  const estimate = supply.reading && !supply.exact ? "about " : "";
  const time = timestep === null ? "" : `, timestep ${timestep}`;
  return `Frame ${frame} of ${estimate}${supply.count}${time}`;
}

// The digits that changed while playing keep their old glyph in their slot, fading out (the CRT's afterglow). The replaced
// glyphs are those of the last render where the frame changed; `changes` counts such renders, so the fade restarts with
// each new digit (it is the slot's key).
function useAfterglow(text: string, playing: boolean): { replaced: (string | null)[]; changes: number } {
  const previous = useRef(text);
  const changes = useRef(0);
  const replaced = replacedDigits(previous.current, text, playing);
  if (replaced.some((glyph) => glyph !== null)) changes.current += 1;
  previous.current = text;
  return { replaced, changes: changes.current };
}

// The frame readout: "k / N", the frame in the page's text color and the count muted, in tabular figures so it does not
// jitter. While the file is still being read, N is an estimate and shows as any other number ("1 / 4001"). It is not a live
// region: the head moves thirty times a second while it plays, and a screen reader would read each change. Its width is its
// text: the step buttons hug the number, and tabular figures keep the width steady while the digit count stays the same; the
// width changes only when the frame gains a digit (9 to 10, 99 to 100), a few times a run.
function Readout() {
  const shown = useSignal(readoutFrame);
  const pending = useSignal(framePending);
  const headFrame = useSignal(playback.headFrame);
  const supply = useSignal(playback.supply);
  const speed = useSignal(playback.speed);
  const playing = useSignal(playback.playing);
  const loading = useSignal(playback.loading);
  const frame = shown ?? headFrame;
  const timestep = playback.timestepAt(frame - 1);
  // While the first frames load the count is not known to show: the readout reads "1 / …".
  const total = loading ? "…" : `${supply.count}`;
  const name = frameLabel(supply, frame, timestep, loading) + (pending ? ", waiting for frame" : "");
  const pendingTip = pending && timestep !== null ? name : undefined;
  // The frame zero-padded to the digits of the run's count, so the stepper stays still while the frame changes.
  const { text, zeros } = padFrame(frame, loading ? 0 : supply.count);
  const { replaced, changes } = useAfterglow(text, playing && !pending);
  // While playing, the fast digits are muted: the last one (two at 2× and faster), counted among the significant digits.
  const significant = text.length - zeros;
  const fast = Math.min(mutedDigits(supply.count, speed, playing), significant);
  return (
    <output
      data-player="readout"
      aria-busy={pending}
      aria-live="off"
      aria-label={name}
      title={pendingTip === undefined ? name : undefined}
      data-pending-tip={pendingTip}
      className="relative shrink-0 text-center text-xs whitespace-nowrap tabular-nums select-none"
    >
      {[...text].map((digit, i) => {
        const old = replaced[i];
        const muted = pending || i < zeros || i >= text.length - fast;
        return (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: a digit's slot is its position, and the change restarts its afterglow
            key={`${i}-${changes}`}
            data-old={old ?? undefined}
            className={`inline-block${old !== null ? " readout-afterglow" : ""}${muted ? " text-muted-foreground" : ""}`}
          >
            {digit}
          </span>
        );
      })}
      <span className="text-muted-foreground"> / {total}</span>
    </output>
  );
}

// The speed, as the button's label; the menu holds the speeds the bar offers, the current one checked.
function speedLabel(speed: number): string {
  return `${speed}×`;
}

function SpeedMenu() {
  const speed = useSignal(playback.speed);
  const popup = usePopup("player-speed");
  return (
    <DropdownMenu open={popup.open} onOpenChange={popup.onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          data-player="speed"
          variant="ghost"
          aria-label={`Speed ${speedLabel(speed)}`}
          className="w-9 px-0 text-xs tabular-nums"
        >
          {speedLabel(speed)}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="end" sideOffset={GAP}>
        <DropdownMenuRadioGroup value={String(speed)} onValueChange={(value) => playback.setSpeed(Number(value))}>
          {SPEEDS.map((option) => (
            <DropdownMenuRadioItem key={option} value={String(option)} className="tabular-nums">
              {speedLabel(option)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function PlayerBar() {
  const { room, above } = usePlacement();
  // Bottom center, in the grid's bottom row (style.css, #ui): the island layer's middle is the middle of the space the dock
  // leaves. Above the bottom row it is fixed there instead (data-stack, style.css), and so is it on a phone.
  return (
    <div
      id="player-bar"
      data-stack={above ? "above" : "level"}
      style={{ "--bar-room": `${room}px` } as CSSProperties}
      className="group/bar island z-(--z-island) min-w-0 max-w-full [grid-area:bottom]"
    >
      <PlayButton />
      {/* The same divider as the lens row's: play is the main action, apart from the settings and the run. */}
      <Divider className="mx-0.5 my-1.5" />
      <SpeedMenu />
      <RunSlider />
      <div data-player="stepper" className="flex shrink-0 items-center">
        <StepButton direction={-1} />
        <Readout />
        <StepButton direction={1} />
      </div>
    </div>
  );
}
