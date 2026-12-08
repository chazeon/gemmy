// Startup marks for the test viewer. Each realm reports the first job it does.
const anchors = {
  "src/app/tab/structure-load.ts": [
    ["  reportAtoms(stopped, resolved.structure.atoms.length);", "types-resolved"],
    ["    const maps = { config: dropped?.config.types, page: next.types, format: next.format };", "types-resume"],
    ["    if (resolved.note", "head-scene-compiled"],
  ],
  "src/app/shell/show-tab.ts": [
    ["  showLoadedScene(host, tab, loaded);", "show-loaded"],
    ["  if (loaded.trajectory !== undefined)", "scene-installed"],
  ],
  "src/view/scene/motion-client.ts": [
    ["  started.postMessage(request);", "open-posted"],
    ["    const coordinator = startWorker();", "prepare-worker"],
    ["    const parser = startWorker(WARM_PARSER);", "prepare-parser"],
  ],
  "src/build/motion/entry.ts": [
    ["    initialized ??= initStructureReader();\n    await initialized;", "open-received"],
    ["    await initialized;", "wasm-await"],
    ["    let nextPort", "wasm-ready"],
    ["  scope.onmessage = ({ ports: [port] }) => runParseWorker(port);", "warm-parser-ready"],

    ["    const read = new TrajectoryRead", "source-opened"],
  ],
  "src/build/trajectory/read-job.ts": [
    ["      await this.openHead(await source.open());", "read-start"],
    ["      await this.indexed();", "head-opened"],
    ["        if (next.done) return;", "first-index-result", "this"],
    ["    const job = await this.input.source.batchOf(refs, header);", "cut", "this"],
    ["    const reply = this.input.executor.run", "parser-submit", "this"],
  ],
  "src/build/motion/pool.ts": [["    this.answered = true;", "first-parser-answer", "this"]],
  "src/build/motion/parse-worker.ts": [
    ["      const { context } = message;", "parser-start"],
    ["    const started = parts;", "parser-request", "scope"],
    ["          const rows = await searchSlice", "search-start", "scope"],
    ["          settled = false;", "assembly-start", "scope"],
  ],
  "src/build/motion/parse-batch.ts": [["    if (request.plain === true) {", "parse-work", "parseBatch"]],
};

export function readStartProbe(file) {
  const entries = anchors[file];
  if (file === "src/build/motion/worker-rate.ts") {
    return (insert) => {
      insert(
        "    resize(lanes);",
        `    resize(lanes);
    probe.readStart("worker-rate", { limit, lanes, framesPerSecond: rate * 1000 });`,
      );
    };
  }
  if (file === "src/read/structure/decode/batch-bytes.ts") {
    return (insert) => {
      insert(
        "  return new Uint8Array(await payload.file.slice(start, end).arrayBuffer());",
        `
  probe.firstRead(rangeOf, "first-parse-buffer-read");
  const bytes = new Uint8Array(await payload.file.slice(start, end).arrayBuffer());
  probe.firstRead(rangeOf, "first-parse-buffer-ready");
  return bytes;`,
      );
    };
  }
  if (file === "src/build/motion/entry.ts") {
    return (insert) => {
      marks(entries, insert);
      insert(
        '    if (message.kind === "prepare") {',
        '    if (message.kind === "prepare") {\n      probe.readStart("prepare-received");',
      );
    };
  }
  if (entries !== undefined) return (insert) => marks(entries, insert);
}

function marks(entries, insert) {
  for (const [needle, phase, owner] of entries) {
    const name = JSON.stringify(phase);
    const call = owner === undefined ? `readStart(${name})` : `firstRead(${owner}, ${name})`;
    insert(needle, `probe.${call};\n${needle}`);
  }
}
