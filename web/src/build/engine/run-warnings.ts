// Earliest claims are independent of the order chunks arrive. A far atom on frame 1
// has a silent claim, preserving the file-boundary exemption.
interface Warning {
  frame: number;
  text: string | null;
}

export class RunWarnings {
  private readonly byKey = new Map<string | number, Warning>();

  add(frame: number, far: Uint8Array, warnings: readonly string[] = []): string[] {
    const fresh: string[] = [];
    for (const text of warnings) {
      if (this.earlier(text, frame)) {
        this.byKey.set(text, { frame, text });
        fresh.push(text);
      }
    }
    for (let atom = 0; atom < far.length; atom++) {
      if (far[atom] === 0 || !this.earlier(atom, frame)) continue;
      const text = frame === 0 ? null : `Atom ${atom} is far outside the cell from frame ${frame + 1}.`;
      this.byKey.set(atom, { frame, text });
      if (text !== null) fresh.push(text);
    }
    return fresh;
  }

  messages({ from, to } = { from: 0, to: Infinity }): string[] {
    const out: string[] = [];
    for (const { frame, text } of this.byKey.values()) if (text !== null && from <= frame && frame < to) out.push(text);
    return out;
  }

  private earlier(key: string | number, frame: number): boolean {
    const previous = this.byKey.get(key);
    return previous === undefined || frame < previous.frame;
  }
}

export function warningKey(message: string): string {
  // The frame number is the first far event of this atom. It does not identify the warning.
  const far = /^Atom (\d+) is far outside the cell from frame /.exec(message);
  return far === null ? message : far[1];
}
