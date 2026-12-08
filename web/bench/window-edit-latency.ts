// Bundle as for engine-bench.ts. Give the dump, its config, and one or more 1-based shown frame numbers.
import { fastatomsSearch } from "@/build/motion/pair-search";
import { type RunPost, type RunSetup } from "@/build/motion/run-protocol";
import { RunRead } from "@/build/motion/run-read";
import { openWindowRead } from "./window-bench-read";

async function main([trajectory, configPath, ...frames]: string[]) {
  if (!trajectory || !configPath || frames.length === 0)
    throw new Error("usage: window-edit-latency <trajectory> <config> <shown frame> ...");
  const read = await openWindowRead(trajectory, configPath);
  const { config, labels, vectors } = read;
  const { hysteresis, debounce } = config.motion;
  const setup: RunSetup = {
    config,
    labels,
    vectors,
    tuning: { hysteresis, debounce },
    configRevision: 1,
    styleRevision: 1,
  };
  const settled = Promise.withResolvers<number>();
  let onReply: RunPost = () => {};
  const worker = new RunRead({
    read: 1,
    setup,
    search: fastatomsSearch(),
    post: (reply, transfer) => {
      if (reply.kind === "run-frames-decoded")
        worker.receive({ kind: "run-installed", read: 1, frames: reply.tags.frames });
      if (reply.kind === "run-settled") {
        if (reply.error === null) settled.resolve(reply.tags.frames);
        else settled.reject(new Error(reply.error));
      }
      if (reply.kind === "run-failed") settled.reject(new Error(reply.message));
      onReply(reply, transfer);
    },
  });
  await read.run(worker.sink);
  const count = await settled.promise;
  console.log(JSON.stringify({ frames: count }));
  const original = config.polyhedra[0];
  const narrowed = {
    ...config,
    polyhedra: [{ ...original, max_distance: original.max_distance - 0.05 }, ...config.polyhedra.slice(1)],
  };

  for (const [i, frame] of frames.entries()) {
    const shownFrame = Number(frame) - 1;
    if (!Number.isInteger(shownFrame) || shownFrame < 0 || shownFrame >= count)
      throw new Error(`Invalid frame ${frame}`);
    const done = Promise.withResolvers<void>();
    const start = performance.now();
    let targetPublished = false;
    onReply = (reply) => {
      if (reply.kind === "run-edit-rejected") done.reject(new Error(reply.error));
      if (!targetPublished && reply.kind === "run-range" && reply.from <= shownFrame && shownFrame < reply.to) {
        targetPublished = true;
        console.log(
          JSON.stringify({
            frame: shownFrame + 1,
            from: reply.from,
            to: reply.to,
            latencyMs: performance.now() - start,
          }),
        );
      }
      if (reply.kind === "run-edited") done.resolve();
    };
    worker.receive({
      ...setup,
      kind: "run-edit",
      config: i % 2 === 0 ? narrowed : config,
      configRevision: i + 2,
      base: i + 1,
      shownFrame,
    });
    await done.promise;
  }
}

await main(process.argv.slice(2));
