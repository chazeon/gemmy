// Which Tweakpane changes are user commits. Tweakpane reports every change of a binding's value, and a write from the
// adapter (a sync) is one too, with `last` true, as a user's end of a drag would be. So the adapter makes its writes inside
// `run`, and a change that comes while it writes is not a commit. A commit that would set a node's own value is not one
// either. No Tweakpane import here, so the Vitest tests read this file (web/test/react/style-pane.test.ts).

export class WriteGate {
  private writing = false;

  // Runs a programmatic write (the bindings' values, the refresh) with the changes it causes left out of the commits.
  run(write: () => void): void {
    this.writing = true;
    try {
      write();
    } finally {
      this.writing = false;
    }
  }

  // Whether a change Tweakpane reports is a user's.
  accepts(): boolean {
    return !this.writing;
  }
}
