// The one cancellation token of a read (design §4). cancel records only the first error and runs the callbacks registered
// with onCancel (the slice reader, the executor). check throws the recorded error once canceled, so each stage calls it
// between its awaits.
export interface Stop {
  readonly error: Error | null;
  cancel(error: Error): void;
  onCancel(callback: (error: Error) => void): void;
  check(): void;
}

// Creates a Stop token that is not yet canceled.
export function createStop(): Stop {
  let error: Error | null = null;
  const callbacks: ((error: Error) => void)[] = [];
  return {
    get error() {
      return error;
    },
    cancel(reason: Error): void {
      if (error !== null) return;
      error = reason;
      for (const callback of callbacks) callback(reason);
    },
    onCancel(callback: (error: Error) => void): void {
      callbacks.push(callback);
    },
    check(): void {
      if (error !== null) throw error;
    },
  };
}
