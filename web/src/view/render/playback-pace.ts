import { ReversalGuard } from "./reversal-guard";

export class PlaybackPace {
  private readonly guard = new ReversalGuard();
  private stride = 1;
  private streak = 0;
  private lastDraw = -Infinity;
  private late = 0;
  private pending?: { query: WebGLQuery | null; cpu: number };
  private readonly timer: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
  }

  due(now: number, refresh: number, contentHz: number): boolean {
    const limit = Math.max(1, Math.floor(Math.round(1000 / refresh) / contentHz));
    this.stride = Math.min(limit, this.stride);
    const cost = this.completed(now - this.lastDraw, refresh);
    if (cost !== undefined && !this.guard.locked) {
      if (cost > refresh * this.stride && this.stride < limit) this.streak = Math.min(0, this.streak) - 1;
      else if (this.stride > 1 && cost < 0.8 * refresh * (this.stride - 1)) this.streak = Math.max(0, this.streak) + 1;
      else this.streak = 0;
      if (this.streak === -5 || this.streak === 30) {
        const direction = -Math.sign(this.streak);
        if (this.guard.accept(now, direction)) this.stride += direction;
        this.streak = 0;
      }
    }
    const gap = now - this.lastDraw;
    this.late = gap > (this.stride + 0.5) * refresh && gap < 500 ? gap : 0;
    return gap >= (this.stride - 0.25) * refresh;
  }

  draw(now: number, start: number, render: () => void): void {
    this.lastDraw = now;
    const { gl, timer } = this;
    const query = !this.guard.locked && timer && this.pending === undefined ? gl.createQuery() : null;
    if (query !== null) gl.beginQuery(timer!.TIME_ELAPSED_EXT, query);
    try {
      render();
    } finally {
      if (query !== null) gl.endQuery(timer!.TIME_ELAPSED_EXT);
      if (!this.guard.locked) this.pending ??= { query, cpu: Math.max(performance.now() - start, this.late) };
    }
  }

  pause(): void {
    const query = this.pending?.query;
    if (query) this.gl.deleteQuery(query);
    this.pending = undefined;
    this.lastDraw = -Infinity;
    if (!this.guard.locked) this.stride = 1;
    this.streak = 0;
  }

  reset(): void {
    this.guard.reset();
    this.pause();
  }

  private completed(gap: number, refresh: number): number | undefined {
    const { gl, pending, timer } = this;
    if (pending === undefined) return;
    const { query, cpu } = pending;
    if (query === null) {
      this.pending = undefined;
      // Where GPU queries are unavailable, an overdue callback estimates backpressure.
      return Math.max(cpu, gap > 1.25 * refresh && gap < 500 ? gap : 0);
    }
    if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) return;
    const gpu = gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6;
    gl.deleteQuery(query);
    this.pending = undefined;
    if (!gl.getParameter(timer!.GPU_DISJOINT_EXT)) return Math.max(cpu, gpu);
  }
}
