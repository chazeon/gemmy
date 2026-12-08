// Yield to other worker messages between batches without the nested timer clamp.
const tasks: (() => void)[] = [];
let channel: MessageChannel | null = null;

export function scheduleTask(task: () => void): void {
  tasks.push(task);
  if (channel !== null) return;
  const current = new MessageChannel();
  channel = current;
  current.port1.onmessage = () => {
    try {
      tasks.shift()!();
    } finally {
      if (tasks.length > 0) current.port2.postMessage(null);
      else {
        current.port1.close();
        current.port2.close();
        channel = null;
      }
    }
  };
  current.port2.postMessage(null);
}

export function nextTask(): Promise<void> {
  return new Promise(scheduleTask);
}
