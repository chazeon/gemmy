// Place the probes next to their measured work without adding runtime hooks to production bundles.
import { readFile } from "node:fs/promises";
import { relative, sep } from "node:path";
import { readStartProbe } from "./read-start-trace.mjs";

const probes = {
  "src/build/motion/entry.ts": (insert) => {
    insert(
      "async function open(request: OpenRequest): Promise<void> {",
      "async function open(request: OpenRequest): Promise<void> {\n  probe.armWorkerHold(request.hold);",
    );
    insert(
      '    else if (message.kind === "first") void firstFrame(message);',
      '    else if (message.kind === "release") probe.releaseWorkerHold();\n    else if (message.kind === "first") void firstFrame(message);',
    );
    insert(
      "    const started = new RunRead({",
      "    const started = new RunRead({\n      installGate: probe.workerInstallGate,",
    );
    insert(
      '    else if (message.kind === "window-request") toRun(message);',
      '    else if (message.kind === "window-request" || message.kind === "run-installed") toRun(message);',
    );
    insert(
      "      native: started.sink,",
      "      native: started.sink,\n      checkpoint: probe.workerCheckpoint(request.hold, started.sink),",
    );
  },
  "src/read/gzip/source.ts": (insert) => {
    insert(
      "    readObserver?.(file, read, file.size);",
      `
    readObserver?.(file, read, file.size);
    const held = probe.pauseFileRead(read);
    if (held !== undefined) await held;`,
    );
  },
  "src/app/tab/trajectory-run.ts": (insert) => {
    insert(
      "    const before = this.requested;",
      "    const maskStart = performance.now();\n    const before = this.requested;",
    );
    insert(
      "    return this.displayed !== null && visibilityChanged(this.displayed.layout);",
      `    const publication = this.displayed;
    const masked = publication !== null && visibilityChanged(publication.layout);
    const frame = masked ? this.parts.shownFrame?.() : undefined;
    if (publication !== null && frame !== undefined)
      probe.maskedFrame(publication.store, this.parts.read, publication.configRevision, frame, maskStart);
    return masked;`,
    );
    insert(
      "    const stages = changedStages(keys(before), keys(next));",
      `
    const diffStart = performance.now();
    const stages = changedStages(keys(before), keys(next));
    const diffEnd = performance.now();`,
    );
    insert(
      "    return this.reconfigure(next, revision);",
      `    return {
      ...this.reconfigure(next, revision),
      focusDiff: { start: diffStart, end: diffEnd, read: this.parts.read },
    };`,
    );
    insert(
      "    const store = new ExactStore(header, frames);",
      `
    const store = new ExactStore(header, frames);
    if (reply.focusTrace !== undefined) probe.installingFrame(store, reply.focusTrace, 1, true);`,
    );
    insert(
      "    const tables = store.adopt(reply);",
      `    const adopting = performance.now();
    const tables = store.adopt(reply);
    probe.pagePhase(store, "adopt", adopting);`,
    );
    insert(
      "        buildLayoutNow(layout, store, tables);",
      `        const building = performance.now();
        buildLayoutNow(layout, store, tables);
        probe.pagePhase(store, layout === active ? "layout-reuse" : "layout-build", building);
        probe.installedFrame(store, from);`,
    );
  },
  "src/view/scene/motion-client.ts": (insert) => {
    insert('    hold: "none",', "    hold: probe.readHold,");
    insert(
      "  started.postMessage(request);",
      '  probe.readReleases.set(handle, () => worker?.postMessage({ kind: "release" }));\n  handle.installed = (read, frames) => worker?.postMessage({ kind: "run-installed", read, frames });\n  started.postMessage(request);',
    );
    insert(
      '      worker?.postMessage({ kind: "run-edit", ...edit, preview: port2 } satisfies RunEdit, [port2]);',
      `
      const trace = edit.shownFrame === undefined || edit.focusDiff === undefined
        ? undefined : probe.focus(edit.focusDiff.read, edit.configRevision, edit.shownFrame);
      const sent = performance.now();
      worker?.postMessage({ kind: "run-edit", ...edit, preview: port2, focusTrace: trace }, [port2]);
      if (trace !== undefined) {
        probe.line(trace, "page", "config-slices-diffed", edit.focusDiff.start, edit.focusDiff.end, 1);
        probe.line(trace, "page", "edit-sent", sent, sent, 1);
      }`,
    );
    insert(
      "      port1.onmessage = ({ data }) => onRun(data);",
      `      port1.onmessage = ({ data }) => {
        if (data.focusTrace !== undefined) {
          const now = performance.now();
          probe.line(data.focusTrace, "page", "provisional-receipt", now, now, 1, {
            atomRecords: data.delta.atoms.owners.length,
            polyhedronRecords: data.delta.polyhedra.owners.length,
          });
        }
        onRun(data);
      };`,
    );
    insert(
      "        onRun(data, (error) =>",
      `
        if (data.focusTrace !== undefined) {
          const now = performance.now();
          probe.line(data.focusTrace, "page", "page-receipt", now, now, data.to - data.from);
        }
        onRun(data, (error) =>`,
    );
    insert(
      "    } else if (isRunReply(message)) {",
      `
    } else if (isRunReply(message)) {
      if (message.kind === "run-provisional" && message.focusTrace !== undefined) {
        const now = performance.now();
        probe.line(message.focusTrace, "page", "provisional-receipt", now, now, 1, {
          atomRecords: message.delta.atoms.owners.length,
          polyhedronRecords: message.delta.polyhedra.owners.length,
        });
      }`,
    );
  },
  "src/build/motion/run-driver.ts": (insert) => {
    insert(
      "    const source = { ...editable, config: drawingConfig(editable.config) };",
      `
    const preparing = performance.now();
    const source = { ...editable, config: drawingConfig(editable.config) };`,
    );
    insert(
      "    return { source, head, indexedReader, options: { ...options, frameOne }, first };",
      `
    if (setup.focusTrace !== undefined)
      probe.line(setup.focusTrace, "coordinator", "config-prepared", preparing, performance.now(), 1);
    return { source, head, indexedReader, options: { ...options, frameOne }, first };`,
    );
    insert(
      "    preview?.({ source: editable, head, indexedReader, options });",
      "    preview?.({ source: editable, head, indexedReader, options, focusTrace: setup.focusTrace });",
    );
    insert(
      "    const { signal, tags } = dispatch;",
      `
    const { signal, tags } = dispatch;
    const trace = setup.focusTrace;
    const start = performance.now();`,
    );
    insert(
      '      if (range !== undefined && !signal.aborted)\n        this.parts.post({ ...tagRange(range, tags), kind: "run-provisional" }, rangeTransfers(range.delta));',
      `
      if (range !== undefined && !signal.aborted) {
        if (trace !== undefined) probe.line(trace, "coordinator", "provisional-compile-and-relay", start, performance.now(), 1);
        this.parts.post({ ...tagRange(range, tags), kind: "run-provisional", focusTrace: trace }, rangeTransfers(range.delta));
      }`,
    );
    insert(
      "        const focused = replaying && input.from === shown;",
      `
        const focused = replaying && input.from === shown;
        const focusTrace = focused && setup.focusTrace !== undefined
          ? { ...setup.focusTrace, first: input.first, last: input.last } : undefined;`,
    );
    insert(
      "                  first: () => focused || input.preferred(),",
      "                  first: () => focused || input.preferred(),\n                  focusTrace,",
    );
    insert(
      "        return this.rowsFor(input, take, { focused, replaying });",
      "        return { ...this.rowsFor(input, take, { focused, replaying }), focusTrace };",
    );
  },
  "src/build/motion/parse-lane.ts": (insert) => {
    insert(
      "      const tags = connect === undefined && preview === undefined ? undefined : dispatch.tags;",
      `
      const tags = connect === undefined && preview === undefined ? undefined : dispatch.tags;
      const focusTrace = "input" in request ? request.input.focusTrace : dispatch.focusTrace;`,
    );
    insert(
      "sendRows(request.input.rows, signal, request.input.focused)",
      "sendRows(request.input.rows, signal, request.input.focused, focusTrace)",
    );
    insert("          dispatch,\n        };", "          dispatch,\n          pipe,\n        };");
    insert(
      '        worker.postMessage({ kind: "compile", ...work, tags, preview }, transfers);',
      `
        const sent = performance.now();
        worker.postMessage({ kind: "compile", ...work, tags, preview, focusTrace }, transfers);
        if (focusTrace !== undefined && "input" in request) {
          probe.line(focusTrace, "coordinator", "focus-fragment-dispatched", sent, sent,
            focusTrace.last - focusTrace.first, { outputFrames: request.input.to - request.input.from });
        }`,
    );
    insert(
      '  function grant(notice: Extract<CompileNotice, { kind: "compile-ready" }>): void {',
      `  function grant(notice: Extract<CompileNotice, { kind: "compile-ready" }>): void {
    compiled!.pipe?.reportPosted();`,
    );
  },
  "src/build/motion/row-port.ts": (insert) => {
    insert("focused = false)", "focused = false, focusTrace?)");
    insert(
      "  const input = batches[Symbol.asyncIterator]();",
      `
  const input = batches[Symbol.asyncIterator]();
  let posted = focusTrace === undefined ? undefined : probe.collect(focusTrace, "coordinator");`,
    );
    insert(
      "      port1.postMessage({ rows: next.value } satisfies Packet, candidateTransfers(next.value));",
      `
      const start = performance.now();
      port1.postMessage({ rows: next.value } satisfies Packet, candidateTransfers(next.value));
      posted?.record("frames-posted", start, performance.now(), next.value.length);`,
    );
    insert("    port: port2,", "    port: port2,\n    reportPosted: () => { posted?.flush(); posted = undefined; },");
  },
  "src/build/motion/parse-worker.ts": (insert) => {
    insert(
      '              message.preview.postMessage({ ...tagRange(range, message.tags!), kind: "run-provisional" }, transfers);',
      `              const wireBytes = setup.focusTrace === undefined ? 0 :
                transfers.reduce((total, buffer) => total + buffer.byteLength, 0);
              const sending = performance.now();
              message.preview.postMessage({ ...tagRange(range, message.tags!), kind: "run-provisional", focusTrace: setup.focusTrace }, transfers);
              if (setup.focusTrace !== undefined)
                probe.line(setup.focusTrace, "search", "provisional-direct-post", sending, performance.now(), 1, { wireBytes });`,
    );
    insert(
      "          await initStructureReader();",
      "          const start = performance.now();\n          await initStructureReader();",
    );
    insert(
      "            const range = await compileProvisional(setup, message.slice);",
      `
            const compiling = performance.now();
            const range = await compileProvisional(setup, message.slice);
            if (setup.focusTrace !== undefined) {
              probe.line(setup.focusTrace, "search", "provisional-worker-ready", start, compiling, 1);
              probe.line(setup.focusTrace, "search", "provisional-worker-compile", compiling, performance.now(), 1);
            }`,
    );
    insert(
      "          const rows = await searchSlice(setup, message.slice);",
      `
          const rows = await searchSlice(setup, message.slice);
          if (message.focusTrace !== undefined)
            probe.line(message.focusTrace, "search", "candidate-search", start, performance.now(), rows.length,
              { from: rows[0].index });`,
    );
    insert("          settled = false;", "          settled = false;\n          probe.beginHistory(range.focusTrace);");
    insert(
      "              deliver(tagRange(raw, revision), id);",
      `
              const piece = tagRange(raw, revision);
              const posting = performance.now();
              const focusTrace = raw.from === range.focusTrace?.frame ? range.focusTrace : undefined;
              deliver(focusTrace === undefined ? piece : { ...piece, focusTrace }, id);
              if (focusTrace !== undefined) {
                probe.history?.record("post", posting, performance.now(), raw.to - raw.from);
                probe.endHistory();
              }`,
    );
  },
  "src/build/motion/compile-pool.ts": (insert) => {
    insert(
      "{ source, head, indexedReader, held }: CompileSetup,",
      "{ source, head, indexedReader, held, focusTrace }: CompileSetup,",
    );
    insert(
      "  for await (const [frame] of batches) {",
      `
  const readStart = performance.now();
  for await (const [frame] of batches) {
    const readEnd = performance.now();
    probe.beginHistory(focusTrace, true);`,
    );
    insert(
      `    return { ...stream.range(from, to), from, to, publisher: from, header };`,
      `
    const assembling = performance.now();
    const range = { ...stream.range(from, to), from, to, publisher: from, header };
    const packed = performance.now();
    probe.endHistory();
    if (focusTrace !== undefined) {
      probe.line(focusTrace, "search", "provisional-frame-input", readStart, readEnd, 1);
      probe.line(focusTrace, "search", "provisional-assembly", readEnd, assembling, 1);
      probe.line(focusTrace, "search", "provisional-pack", assembling, packed, 1);
    }
    return range;`,
    );
  },
  "src/build/motion/held-restore.ts": (insert) => {
    insert(
      "  const placed = before.placement === after.placement;",
      `  const placed = before.placement === after.placement;
  console.info("GEMMY_CHECKPOINT " + JSON.stringify({
    bytes: checkpoint?.block.byteLength ?? 0, placement: placed,
    bonds: bonds.filter(Boolean).length, clusters: clusters.filter(Boolean).length, hulls: hulls.filter(Boolean).length,
  }));`,
    );
  },
  "src/build/engine/stream-seed.ts": (insert) => {
    insert(
      "  const normal = machineOptionsOf(source.config, options);",
      "  const seedStart = performance.now();\n  const normal = machineOptionsOf(source.config, options);",
    );
    insert(
      "  const { first, candidates, ...seeded } = firstRow(",
      `  probe.history?.record("seed-setup", seedStart, performance.now(), 1);
  const { first, candidates, ...seeded } = firstRow(`,
    );
    insert(
      "  const policy = candidatePolicyOf(source.config, sites, periodic, tuning.hysteresis);",
      `  const searchStart = performance.now();
  const policy = candidatePolicyOf(source.config, sites, periodic, tuning.hysteresis);`,
    );
    insert(
      "  const machines = new StreamMachines(source.config, sites, tuning);",
      `  const machineStart = performance.now();
  probe.history?.record("seed-search", searchStart, machineStart, 1);
  const machines = new StreamMachines(source.config, sites, tuning);`,
    );
    insert(
      "  machines.step(0, candidates, searched ? undefined : skin);",
      `  machines.step(0, candidates, searched ? undefined : skin);
  probe.history?.record("seed-machines", machineStart, performance.now(), 1);`,
    );
    insert(
      "  const placement = reuse",
      `  const partitionStart = performance.now();
  const placement = reuse`,
    );
    insert(
      "  const context = placementContext({",
      `  const contextStart = performance.now();
  probe.history?.record("seed-partition", partitionStart, contextStart, 1);
  const context = placementContext({`,
    );
    insert(
      "  const seed: StreamSeed = {",
      '  probe.history?.record("seed-context", contextStart, performance.now(), 1);\n  const seed: StreamSeed = {',
    );
  },
  "src/build/engine/compile-range.ts": (insert) => {
    insert(
      "    let first = (await input.next()).value;",
      `
    const next = async () => {
      if (probe.history === undefined) return input.next();
      const start = performance.now();
      const batch = await input.next();
      probe.history?.record("lane-input-wait", start, performance.now(), batch.done ? 0 : batch.value.length);
      return batch;
    };
    let first = (await next()).value;
    const opening = performance.now();`,
    );
    insert(
      "    stream.push(first!.slice(1));",
      `
    probe.history?.record("history-open", opening, performance.now(), 1);
    stream.push(first!.slice(1));`,
    );
    insert(
      "      const batch = await input.next();\n      if (batch.done) break;",
      `
      const batch = await next();
      if (batch.done) break;`,
    );
    insert(
      `        const output = stream.range(start, end, facts);`,
      `
        const packing = performance.now();
        const output = stream.range(start, end, facts);
        probe.history?.record("pack", packing, performance.now(), end - start);`,
    );
  },
  "src/build/engine/stream-stages.ts": (insert) => {
    insert(
      "    for (const { source, candidates } of pending) {",
      `
    const machineStart = performance.now();
    let machineWork = 0;
    for (const { source, candidates } of pending) {`,
    );
    insert(
      "      const k = this.frames.count;",
      `      const frameStart = performance.now();
      const k = this.frames.count;`,
    );
    insert(
      "      this.machines.step(k, found, candidates === undefined ? this.skin : undefined);",
      `      this.machines.step(k, found, candidates === undefined ? this.skin : undefined);
      machineWork += performance.now() - frameStart;`,
    );
    insert(
      "    this.advance();",
      `
    probe.history?.record("machines", machineStart, performance.now(), pending.length, machineWork);
    this.advance();`,
    );
    insert(
      "    this.machines.finish(this.frames.count);",
      `    const machineStart = performance.now();
    this.machines.finish(this.frames.count);
    probe.history?.record("machines", machineStart, performance.now(), 0);`,
    );
    const stages = [
      [
        "partition",
        "Math.min(through, this.partition.through)",
        "this.partition.advance(through, { frames: this.frames, machines: this.machines, finishing });",
      ],
      ["translation", "this.translation.translated", "this.translation.advance(settled, this.frames, this.partition);"],
      [
        "images",
        "(this.images?.units.rawDone ?? 0)",
        "this.images?.units.advance(settled, this.frames, this.partition);\n    if (finishing) this.images?.runs.finish(count);",
      ],
      ["placement", "(this.images?.placement.done ?? 0)", "this.images?.placement.advance(placed, this.frames);"],
    ];
    for (const [phase, watermark, statement] of stages) {
      insert(
        `    ${statement}`,
        `    const ${phase}Before = ${watermark};
    const ${phase}Start = performance.now();
    ${statement}
    probe.history?.record("${phase}", ${phase}Start, performance.now(), ${watermark} - ${phase}Before);`,
      );
    }
    insert(
      "    this.epochs.advance(through, this.frames, { machines: this.machines, finishing });",
      `    const epochsBefore = this.epochs.through;
    const epochsStart = performance.now();
    this.epochs.advance(through, this.frames, { machines: this.machines, finishing });`,
    );
    insert(
      "    this.limit = Math.min(placed, this.epochs.through, through);",
      `    probe.history?.record("epochs", epochsStart, performance.now(), this.epochs.through - epochsBefore);
    this.limit = Math.min(placed, this.epochs.through, through);`,
    );
  },
  "src/build/engine/interval-run.ts": (insert) => {
    insert(
      "    this.core = new IntervalCore(assembly, images, {",
      "    const opening = performance.now();\n    this.core = new IntervalCore(assembly, images, {",
    );
    insert(
      "    this.stages = new StageStream(seed, images, { ...options, warmFrom: this.warmFrom });",
      `    const stageStart = performance.now();
    this.stages = new StageStream(seed, images, { ...options, warmFrom: this.warmFrom });
    if (probe.history?.prefix) {
      probe.history.record("open-core", opening, stageStart, 1);
      probe.history.record("open-stages", stageStart, performance.now(), 1);
    }`,
    );
    insert(
      "  private step(stages: StageStream): void {\n    const limit = this.clip === undefined ? Infinity : this.clip.to - this.origin;",
      `
  private step(stages: StageStream): void {
    const limit = this.clip === undefined ? Infinity : this.clip.to - this.origin;
    const trace = probe.history;
    const start = performance.now();
    const before = this.count;`,
    );
    insert(
      "      this.translations.push(...frame.translation);\n    }",
      `
      this.translations.push(...frame.translation);
    }
    trace?.record(trace.prefix ? "assembler-step" : "assembly", start, performance.now(),
      Math.max(0, this.count - Math.max(before, this.warmFrom - this.origin))); `,
    );
  },
  "src/build/engine/interval-step.ts": (insert) => {
    insert(
      "    const flips = model.mirror.apply(input.changes);",
      "    const mirroring = performance.now();\n    const flips = model.mirror.apply(input.changes);",
    );
    insert(
      "    const warnings = this.cascade(flips, input.warm === true);",
      `    const cascading = performance.now();
    probe.history?.record("mirror", mirroring, cascading, 1);
    const warnings = this.cascade(flips, input.warm === true);
    const committing = performance.now();
    probe.history?.record("cascade", cascading, committing, 1);`,
    );
    insert(
      "    if (!input.warm) this.commit(input.k);",
      '    if (!input.warm) this.commit(input.k);\n    probe.history?.record("segment-write", committing, performance.now(), 1);',
    );
    insert(
      "    const warnings: string[] = [];\n    const first = !this.started;",
      `    const warnings: string[] = [];
    const first = !this.started;
    const detail = probe.history?.prefix ? probe.history : undefined;
    let last = detail === undefined ? 0 : performance.now();
    const lap = (name) => {
      if (detail === undefined) return;
      const now = performance.now();
      detail.record("cascade-" + name, last, now, 1);
      last = now;
    };`,
    );
    for (const [anchor, phase] of [
      ["    const shown = atoms.update(this.shownSites, atomSites);", "shown"],
      ["    this.hullOwners.drain((owner) => hulls.evaluate(owner));", "mark"],
      ["    bonds.pulls.drain((id) => bonds.evaluatePull(id));", "hulls"],
      ["    this.settleDrawnSites();", "pulls"],
      ["    atomSites.drain((site) => atoms.evaluate(site));", "mark-drawn"],
      ["    bonds.bonds.drain((id) => bonds.evaluateBond(id, warm));", "atoms"],
      ["    arrows.flush();", "bonds"],
    ])
      insert(anchor, `    lap(${JSON.stringify(phase)});\n${anchor}`);
  },
  "src/app/tab/exact-run.ts": (insert) => {
    insert(
      "    const block = heldBlocks.get(exact);",
      `    const block = heldBlocks.get(exact);
    console.info("GEMMY_CHECKPOINT " + JSON.stringify({ pageBytes: heldBlocks.bytes, blockBytes: block?.byteLength ?? 0 }));`,
    );
    insert(
      "    const { store } = revision.picture;",
      `
    const { store } = revision.picture;
    if (reply.focusTrace !== undefined) probe.installingFrame(store, reply.focusTrace, to - from);
    const adopting = performance.now();`,
    );
    insert(
      "    const { config, styleRevision } = look();",
      `
    probe.pagePhase(store, "adopt", adopting);
    const { config, styleRevision } = look();`,
    );
    insert(
      "    const steps = this.layoutSteps(window, block);",
      `
    const layoutStart = performance.now();
    let layoutWork = 0;
    const steps = this.layoutSteps(window, block);`,
    );
    insert(
      "        if (!steps.next().done) return false;",
      `
        const stepStart = performance.now();
        const step = steps.next();
        layoutWork += performance.now() - stepStart;
        if (!step.done) return false;
        probe.layoutFrame(window.picture.store, block, { start: layoutStart, workMs: layoutWork });`,
    );
    insert(
      "      pending.show(block.revision.picture.publication);",
      `
      probe.installedFrame(block.revision.picture.store, pending.frame);
      pending.show(block.revision.picture.publication);`,
    );
  },
  "src/app/stage/stage.ts": (insert) => {
    insert(
      "  else load(publication, { center, extent });",
      "  else load(publication, { center, extent });\n  probe.lastSwap.after = stageReading();",
    );
    insert(
      "  if (publication.exactSample === undefined) install(publication, { center, extent });",
      "  probe.lastSwap.before = stageReading();\n  if (publication.exactSample === undefined) install(publication, { center, extent });",
    );
  },
  "src/app/stage/run-install.ts": (insert) => {
    insert(
      "    swapScene(publication);",
      `
    const start = performance.now();
    swapScene(publication);
    probe.pagePhase(publication.store, "stage-swap", start);`,
    );
  },
  "src/view/scene/slot-meshes.ts": (insert) => {
    insert(
      "  updateVisibility(source);\n  bindFrames(source);\n  writeOutlines(source);\n  refreshSlots(meshes, layout);",
      `
  const start = performance.now();
  updateVisibility(source);
  const visible = performance.now();
  bindFrames(source);
  writeOutlines(source);
  refreshSlots(meshes, layout);
  probe.pagePhase(layout.source, "draw-visibility", start, visible);
  probe.pagePhase(layout.source, "draw-upload", visible);`,
    );
  },
  "src/view/scene/load.ts": (insert) => {
    insert(
      "  const previous = loaded.peek().publication;",
      "  const disposal = performance.now();\n  const previous = loaded.peek().publication;",
    );
    insert(
      "  loaded.value = build(publication, bounds);",
      `
  const buildStart = performance.now();
  loaded.value = build(publication, bounds);
  probe.pagePhase(publication.store, "scene-dispose", disposal, buildStart);
  probe.pagePhase(publication.store, "mesh-build", buildStart);`,
    );
  },
  "src/app/stage/trajectory-motion.ts": (insert) => {
    insert(
      "  drawSlots(loaded.peek().drawn as SlotMeshes, publication.layout, { frames: publication.store.frames, sample });",
      `
  const start = performance.now();
  drawSlots(loaded.peek().drawn as SlotMeshes, publication.layout, { frames: publication.store.frames, sample });
  probe.pagePhase(publication.store, "draw-slots", start);`,
    );
  },
  "src/view/render/loop.ts": (insert) => {
    insert(
      "  renderer.render(scene, camera.value);",
      `
  const start = performance.now();
  renderer.render(scene, camera.value);
  probe.canvasFrame(start, performance.now());`,
    );
  },
  "src/app/stage/committed.ts": (insert) => {
    insert(
      "  drawn.value = { ...frame, sample: { ...frame.sample } };",
      `
    const drawnAt = performance.now();
    drawn.value = { ...frame, sample: { ...frame.sample } };
    probe.drawnFrame(frame.publication.store, frame.sample.k, drawnAt, frame.publication.layout);`,
    );
  },
};

export function focusedEditTrace(root) {
  return {
    name: "focused-edit-trace",
    setup(build) {
      build.onLoad({ filter: /[\\/]src[\\/].*\.ts$/ }, async ({ path }) => {
        const file = relative(root, path).split(sep).join("/");
        const readProbe = readStartProbe(file);
        const editProbe = probes[file];
        if (readProbe === undefined && editProbe === undefined) return;
        let contents = await readFile(path, "utf8");
        const insert = (anchor, replacement) => {
          if (contents.split(anchor).length !== 2)
            throw new Error(`Test viewer trace lost its anchor in ${file}: ${anchor}`);
          contents = contents.replace(anchor, () => replacement);
        };
        readProbe?.(insert);
        editProbe?.(insert);
        const helper = JSON.stringify(`${root}/e2e/support/edit-trace.ts`);
        return { contents: `import * as probe from ${helper};\n${contents}`, loader: "ts" };
      });
    },
  };
}
