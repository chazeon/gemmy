export class ReversalGuard {
  private direction = 0;
  private reversals: number[] = [];

  get locked(): boolean {
    return this.reversals.length === 3;
  }

  accept(now: number, direction: number): boolean {
    if (this.locked) return false;
    if (direction === -this.direction) {
      this.reversals = this.reversals.filter((time) => now - time <= 8000);
      this.reversals.push(now);
    }
    this.direction = direction;
    return true;
  }

  reset(): void {
    this.direction = 0;
    this.reversals.length = 0;
  }
}
