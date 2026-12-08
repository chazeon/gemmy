import { type CompiledRange, type CompileRange } from "@/build/engine/compile-range";
import { runReach } from "@/build/engine/restart-reach";
import { type CompileInput, type CompilePool, type CompileSetup } from "./compile-pool";
import { type RangeDelivery } from "./range-delivery";
import { type RunTags } from "./run-protocol";

const MAX_RANGE_FRAMES = 640;

export interface FragmentSource {
  cancel: AbortController;
  delivery: RangeDelivery;
  input(input: {
    from: number;
    first: number;
    last: number;
    signal: AbortSignal;
    seek: boolean;
    preferred: () => boolean;
    registered: (through: number) => void;
    consumed: (through: number) => void;
  }): Pick<CompileInput, "rows" | "focused">;
  publish: (range: CompiledRange) => void;
  release: (before: number, needed?: readonly CompileRange[]) => void;
  tags: RunTags;
  reach: { lead: number; ahead: number };
  shown?: number;
  restore?: readonly CompileRange[];
  replacementLanes?: number;
  liveLanes?: number;
}

// One wave schedules the exact fragments for a single configuration.
export class RunBatches {
  private readonly pending = new Set<Promise<void>>();
  private readonly queue: CompileRange[] = [];
  // Each lane keeps separate watermarks for cache ownership and rows it has consumed.
  private readonly cursors = new Map<CompileRange, { neededFrom: number; readyThrough: number }>();
  private seekPriority = false;
  private seek?: { frame: number; cancel: AbortController };
  // Decoded input ends at available; next is the unplanned output boundary.
  private available = 0;
  private next = 0;
  private priority = 0;
  // The shown frame gets the first installation credit and runs alone until it installs.
  private opening: number | undefined;
  private focused: boolean;
  private ended = false;
  private failure: unknown;

  constructor(
    private readonly setup: CompileSetup,
    private readonly pool: CompilePool,
    private readonly source: FragmentSource,
  ) {
    this.opening = source.shown;
    this.focused = this.opening !== undefined;
    this.priority = this.opening ?? 0;
  }

  advance(available: number, estimate: number): void {
    this.available = available;
    const { lead, ahead } = this.source.reach;
    const through = this.next > 0 && this.opening === undefined ? available + lead : available - ahead;
    this.plan(through, Math.max(available, estimate));
    this.dispatch();
  }

  prioritize(frame: number, seek: boolean): void {
    this.priority = frame;
    this.source.delivery.prefer(frame);
    this.seekPriority = seek;
    if (seek && this.seek?.frame !== frame) this.seek?.cancel.abort();
    queueMicrotask(() => {
      if (this.priority === frame) this.dispatch();
    });
  }

  stop(): void {
    this.source.cancel.abort();
    this.source.release(Infinity);
  }

  async finish(available: number): Promise<void> {
    this.available = available;
    this.ended = true;
    this.plan(available, available);
    this.dispatch();
    while (this.pending.size > 0) await Promise.race(this.pending);
    this.source.release(Infinity);
    if (this.failure !== undefined) throw this.failure;
  }

  private plan(through: number, total: number): void {
    const { restore, replacementLanes } = this.source;
    if (restore !== undefined) {
      this.planRestore(restore, total);
      return;
    }
    const lanes = replacementLanes ?? this.pool.lanes;
    const width =
      replacementLanes === undefined
        ? Math.min(MAX_RANGE_FRAMES, Math.ceil(total / lanes))
        : Math.ceil(total / Math.max(1, lanes - 1));
    if (this.opening !== undefined && through > 0) {
      if (!this.ended && this.opening >= through) return;
      const from = Math.min(this.opening, through - 1);
      this.source.delivery.prefer(from, "install");
      const to =
        replacementLanes !== undefined && total - from <= this.setup.source.config.motion.window ? total : from + 1;
      this.queue.push({ from, to });
      while (this.next < from) this.append(Math.min(from, this.next + width));
      this.next = to;
      this.opening = undefined;
    }
    if (this.ended) for (const range of this.queue) range.to = Math.min(total, range.to);
    if (lanes === 1 && this.source.shown === undefined && !this.ended) {
      if (this.next === 0 && through > 0) this.append(Infinity);
      return;
    }
    while (this.next < Math.min(through, total)) this.append(Math.min(total, this.next + width));
  }

  private planRestore(ranges: readonly CompileRange[], total: number): void {
    if (!this.ended || this.next !== 0) return;
    const nearest = ranges.reduce((best, range) =>
      distanceTo(this.priority, range) < distanceTo(this.priority, best) ? range : best,
    );
    const { from: first } = nearest;
    const focus = Math.max(first, Math.min(this.priority, nearest.to - 1));
    this.source.delivery.prefer(focus, "install");
    this.queue.push({ from: focus, to: focus + 1 });
    for (const range of ranges) {
      if (range !== nearest) this.queue.push({ ...range });
      else {
        if (first < focus) this.queue.push({ from: first, to: focus });
        if (focus + 1 < range.to) this.queue.push({ from: focus + 1, to: range.to });
      }
    }
    this.next = total;
  }

  private append(to: number): void {
    this.queue.push({ from: this.next, to });
    this.next = to;
  }

  private dispatch(unfocus = false): void {
    if (unfocus) this.focused = false;
    const planned = this.focused
      ? 1
      : (this.source.replacementLanes ??
        (this.source.shown === undefined ? this.pool.lanes : Math.min(this.pool.lanes, 2)));
    const { liveLanes } = this.source;
    const lanes =
      this.ended || liveLanes === undefined
        ? planned
        : Math.min(planned, liveLanes + Number(this.seekPriority || this.seek !== undefined));
    const seekLanes = !this.ended && liveLanes !== undefined ? Math.max(lanes, 2) : lanes;
    if (!this.source.cancel.signal.aborted && this.pending.size < seekLanes) this.startSeek();
    while (!this.source.cancel.signal.aborted && this.pending.size < lanes && this.queue.length > 0) {
      const next = this.queue.reduce(
        (best, range, i) => (distanceTo(this.priority, range) < distanceTo(this.priority, this.queue[best]) ? i : best),
        0,
      );
      const [range] = this.queue.splice(this.pending.size === 0 && this.focused ? 0 : next, 1);
      this.start(range);
    }
    this.release();
  }

  private startSeek(): void {
    const frame = this.priority;
    if (!this.seekPriority || this.seek || frame >= this.available) return;
    const owner = [...this.cursors].find(([range]) => distanceTo(frame, range) === 0);
    if (owner === undefined) return;
    const { lead, ahead } = runReach(this.setup.source, this.setup.options, frame);
    // Both paths need the target and its lookahead. Compare their preceding rows.
    if ((!this.ended && frame + ahead >= this.available) || frame - owner[1].readyThrough <= Math.min(frame, lead))
      return;
    const cancel = new AbortController();
    this.seek = { frame, cancel };
    this.seekPriority = false;
    this.start({ from: frame, to: frame + 1 }, cancel.signal);
  }

  private start(range: CompileRange, seek?: AbortSignal): void {
    const work = this.compile(range, seek).finally(() => {
      this.pending.delete(work);
      this.cursors.delete(range);
      if (seek !== undefined && this.seek?.cancel.signal === seek) this.seek = undefined;
      this.dispatch(!seek);
    });
    this.pending.add(work);
  }

  private release(): void {
    const { lead, ahead } = this.source.reach;
    const needed = this.queue.map(({ from, to }) => ({ from: from - lead, to: to + ahead }));
    for (const [range, cursor] of this.cursors) needed.push({ from: cursor.neededFrom, to: range.to + ahead });
    this.source.release(this.ended ? Infinity : this.next - lead, needed);
  }

  private async compile(range: CompileRange, seek?: AbortSignal): Promise<void> {
    const signal = seek ? AbortSignal.any([this.source.cancel.signal, seek]) : this.source.cancel.signal;
    try {
      const { lead, ahead } =
        !seek && this.source.replacementLanes === undefined
          ? this.source.reach
          : runReach(this.setup.source, this.setup.options, range.from);
      const first = Math.max(0, range.from - lead);
      if (this.ended ? range.from >= this.available : first >= this.available) return;
      const last = this.ended ? Math.min(this.available, range.to + ahead) : range.to + ahead;
      const cursor = { neededFrom: first, readyThrough: first };
      this.cursors.set(range, cursor);
      const feed = this.source.input({
        from: range.from,
        first,
        last,
        signal,
        seek: seek !== undefined || (this.seekPriority && distanceTo(this.priority, range) === 0),
        preferred: () => !signal.aborted && distanceTo(this.priority, range) === 0,
        registered: (through) => {
          cursor.neededFrom = through;
          this.release();
        },
        consumed: (through) => {
          cursor.readyThrough = through;
        },
      });
      const input: CompileInput = {
        ...range,
        ...feed,
        endOfFile: this.ended && last === this.available,
        expectedInput: last,
        publisher: seek ? -range.from - 1 : undefined,
      };
      const compiled = await this.pool.run(this.setup, input, {
        signal,
        tags: this.source.tags,
        extraLane: seek !== undefined && !this.ended && this.pending.size >= this.pool.lanes,
        delivery: this.source.delivery,
        firstInstalled: input.focused ? () => this.dispatch(true) : undefined,
        publish: (piece) => {
          if (!signal.aborted) this.source.publish(piece);
        },
      });
      if (!signal.aborted && compiled !== null) this.source.publish(compiled);
    } catch (error) {
      if (signal.aborted) return;
      this.failure = error;
      this.stop();
    }
  }
}

function distanceTo(frame: number, { from, to }: CompileRange): number {
  return Math.max(from - frame, frame - to + 1, 0);
}
