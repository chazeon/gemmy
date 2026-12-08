import { scheduleTask } from "@/core/lib/task-queue";

export const INSTALL_BUDGET_MS = 4;
const LAST_STEP_MS = 0.5;

type Task = () => boolean;

// Owns the queued install and graphics tasks for one run.
export class RangeInstaller {
  private tasks: { run: Task; failed?: (error: unknown) => void }[] = [];
  private scheduled = false;
  private prompt = false;
  private stopped = false;

  enqueue(run: Task, prompt = false, failed?: (error: unknown) => void): void {
    this.prompt ||= prompt;
    this.tasks.push({ run, failed });
    if (!this.scheduled) this.schedule();
  }

  stop(): void {
    this.stopped = true;
    this.tasks = [];
  }

  private schedule(): void {
    this.scheduled = true;
    if (this.prompt) scheduleTask(() => this.installSlice());
    else setTimeout(() => this.installSlice(), 0);
  }

  private installSlice(): void {
    this.scheduled = false;
    if (this.stopped) return;
    const deadline = performance.now() + INSTALL_BUDGET_MS - LAST_STEP_MS;
    try {
      while (this.tasks.length > 0 && performance.now() < deadline) {
        const { run, failed } = this.tasks[0];
        try {
          if (run()) this.tasks.shift();
        } catch (error) {
          this.tasks.shift();
          if (failed === undefined) throw error;
          failed(error);
        }
      }
    } finally {
      if (this.tasks.length === 0) this.prompt = false;
      else if (!this.scheduled) this.schedule();
    }
  }
}
