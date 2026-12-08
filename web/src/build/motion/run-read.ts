import { drawingViews, WINDOW_RADIUS } from "@/build/trajectory/drawing-frames";
import { type NativeSink } from "@/build/trajectory/read-job";
import { errorText } from "@/core/errors";
import { scheduleTask } from "@/core/lib/task-queue";
import { type Frame } from "@/core/model/frames";
import { RunDriver, type RunDriverParts } from "./run-driver";
import { type RunFrameRequest, type RunPost, type RunRequest, type RunSetup } from "./run-protocol";
import { frameViews, transferList } from "./transfer";
import { type WindowRequest } from "./window-protocol";

export class RunRead {
  readonly driver: RunDriver;
  readonly sink: NativeSink;
  private opened = false;
  private setup: RunSetup;
  private windowing?: AbortController;
  private windowRequest: WindowRequest | undefined;
  private windowThrough = 0;
  private priority?: Extract<RunRequest, { kind: "run-priority" }>;
  private readonly confirmInstalled?: (frames: number) => void;

  private nextRequest = 0;
  private readonly requests = new Map<number, (frames: Frame[]) => void>();

  constructor({
    setup,
    requestFrames,
    installGate,
    ...parts
  }: Omit<RunDriverParts, "post" | "cached"> & {
    setup: RunSetup;
    post: RunPost;
    requestFrames?: (request: RunFrameRequest) => void;
    installGate?: { advance: (frames: number) => void; wait: NativeSink["installed"] };
  }) {
    this.setup = setup;
    this.confirmInstalled = installGate?.advance;
    this.parts = parts;
    const driver = new RunDriver({
      ...parts,
      cached:
        requestFrames === undefined
          ? undefined
          : (first, last, signal) =>
              new Promise<Frame[]>((resolve) => {
                const id = this.nextRequest++;
                const canceled = () => this.framesArrived(id, []);
                this.requests.set(id, (frames) => {
                  signal.removeEventListener("abort", canceled);
                  resolve(frames);
                });
                signal.addEventListener("abort", canceled, { once: true });
                requestFrames({ kind: "run-frame-request", id, first, last });
              }),
    });
    this.driver = driver;
    this.sink = {
      opened: (first, structure, replay) => {
        driver.open({ kind: "run-open", setup: this.setup, structure, first, replay });
        this.opened = true;
        if (this.priority !== undefined) driver.prioritize(this.priority.frame, this.priority.seek);
        void this.answerWindow();
      },
      frames: ({ frames, ...progress }) => {
        driver.frames(frames, progress);
        if (this.windowRequest !== undefined) scheduleTask(() => void this.answerWindow());
      },
      installed: installGate?.wait ?? (() => Promise.resolve()),
      ended: (failure) => driver.end(failure),
    };
  }

  private readonly parts: { read: number; post: RunPost };

  receive(request: RunRequest | WindowRequest): void {
    switch (request.kind) {
      case "run-cached-frames":
        this.framesArrived(request.id, request.frames);
        break;
      case "run-edit":
        if (this.opened) {
          void this.driver.edit(request);
          if (this.windowRequest?.run !== this.driver.generation) this.windowing?.abort();
          void this.answerWindow();
        } else this.setup = request;
        break;
      case "run-installed":
        if (request.read === this.parts.read) this.confirmInstalled?.(request.frames);
        break;
      case "run-priority":
        this.priority = request;
        if (this.opened) this.driver.prioritize(request.frame, request.seek);
        break;
      case "window-request":
        this.windowing?.abort();
        this.windowRequest = request;
        this.windowThrough = 0;
        void this.answerWindow();
        break;
    }
  }

  private framesArrived(id: number, frames: Frame[]): void {
    const resolve = this.requests.get(id);
    this.requests.delete(id);
    resolve?.(frames);
  }

  private async answerWindow(): Promise<void> {
    const { post } = this.parts;
    const request = this.windowRequest;
    if (!this.opened || this.windowing || request === undefined || request.run !== this.driver.generation) return;
    const last = Math.min(request.center + WINDOW_RADIUS + 1, this.driver.finalFrames);
    const first = Math.max(this.windowThrough, request.center - WINDOW_RADIUS, 0);
    if (last <= first) return;
    const cancel = new AbortController();
    this.windowing = cancel;
    const current = () => request === this.windowRequest && request.run === this.driver.generation;
    try {
      await this.driver.window(request, {
        range: { from: first, to: last },
        signal: cancel.signal,
        post: (reply) => {
          if (!current()) return;
          this.windowThrough = reply.last;
          post(reply, transferList([...drawingViews(reply), ...frameViews(reply.native ?? [])]));
        },
      });
    } catch (error) {
      if (!current()) return;
      this.windowRequest = undefined;
      post({ ...request, kind: "window-error", message: errorText(error) }, []);
    } finally {
      this.windowing = undefined;
      void this.answerWindow();
    }
  }
}
